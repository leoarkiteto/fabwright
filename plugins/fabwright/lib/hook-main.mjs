// Dispatcher for plugin hooks. `handle` maps (event, stdin payload) to the
// hook's output and never throws: an internal error fails open with a
// visible systemMessage, because a broken guard must not wedge every
// session that has the plugin enabled.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findFabwrightRoot, guardCommand, guardFile, guardReviewerWrite, guardBrowser, browserTool, guardVerifierBrief, isAgentTool, preToolDeny, preToolAsk, approvalRequest, enablesAutonomy, isApprovalsFile, sessionNotice, compactNotice, relPath, isManifest, isFabwrightConfig, toolPath, formatCommandFor, runFormat, extractReport, reportBlock, contractContext } from "./hooks.mjs";
import { mayFallBackTo } from "./worktree.mjs";

const SILENT = { exitCode: 0, stdout: "" };
const json = (obj) => ({ exitCode: 0, stdout: `${JSON.stringify(obj)}\n` });

async function context(input, env) {
  const start = input.cwd || env.CLAUDE_PROJECT_DIR || process.cwd();
  // In a worktree session $CLAUDE_PROJECT_DIR is still the main checkout:
  // falling back to it would use that checkout's workflows.
  const projectDir = env.CLAUDE_PROJECT_DIR;
  const root = findFabwrightRoot(start)
    ?? (projectDir && mayFallBackTo(projectDir, start) ? findFabwrightRoot(projectDir) : null);
  if (!root) return null;
  // Loaded lazily so sessions without .fabwright/ pay only for the directory probe.
  const [contracts, store, S] = await Promise.all([
    import("./contracts.mjs"), import("./store.mjs"), import("./state.mjs"),
  ]);
  const { config, errors: configErrors } = contracts.loadConfig(root);
  const { workflows, broken } = store.loadAll(root);
  const active = workflows.filter((m) => !S.TERMINAL.has(m.status)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { root, config, configErrors, active, broken, S, contracts, store };
}

// A repository still on the pre-0.8 layout (.factory/) gets one hint per
// session, so the user knows why workflows are not found (ADR-0021).
function legacyNotice(input, env) {
  const dir = input.cwd || env.CLAUDE_PROJECT_DIR || process.cwd();
  if (!existsSync(join(dir, ".factory"))) return SILENT;
  return { exitCode: 0, stdout: "Fabwright: this repository still uses the pre-0.8 .factory/ directory. Workflows there are not visible until the user runs /fabwright:init, which offers to migrate it to .fabwright/. Mention this once; do not migrate on your own.\n" };
}

export async function handle(event, input = {}, env = process.env) {
  try {
    const ctx = await context(input, env);
    if (!ctx) return event === "session-start" && !input.agent_id ? legacyNotice(input, env) : SILENT;
    const { root, config, active, broken, S } = ctx;
    const toggles = config.hooks ?? {};
    const workflowActive = active.length > 0;

    switch (event) {
      case "session-start": {
        // Subagents (workers, reviewers) also get SessionStart after their own
        // compaction; the orchestrator's notice is not theirs to act on.
        if (!toggles.sessionResume || input.agent_id) return SILENT;
        const next = (m) => S.nextAction(m, config);
        const text = input.source === "compact"
          ? compactNotice(active, broken, next, S.summary)
          : sessionNotice(active, broken, next, S.summary);
        return text ? { exitCode: 0, stdout: `${text}\n` } : SILENT;
      }

      case "pre-tool-use": {
        const tool = input.tool_name;
        // These hold outside a workflow too, and no toggle turns them off (ADR-0034).
        if (tool !== "Read" && tool !== "Grep" && isApprovalsFile(toolPath(input.tool_input))) {
          return json(preToolDeny("the record of what the user approved in this checkout is written only by fabwright-state", { always: true }));
        }
        if (tool === "Bash" && enablesAutonomy(input.tool_input?.command)) {
          return json(preToolDeny("only the user, or the service they run, turns autonomy on (ADR-0042)", { always: true }));
        }
        const { snapshotCommands } = tool === "Bash" ? await import("./validation-run.mjs") : {};
        const { describeCommands } = tool === "Bash" ? await import("./approvals.mjs") : {};
        const approval = tool === "Bash" ? approvalRequest(input.tool_input?.command, () => describeCommands(snapshotCommands(config), config.validation?.env)) : null;
        // A manifest that cannot be read may be an active workflow: the guards stay on.
        if (!workflowActive && !broken.length) return approval ? json(preToolAsk(approval)) : SILENT;
        let verdict = null;
        if (tool === "Bash") {
          if (toggles.commandGuard) verdict = guardCommand(input.tool_input?.command, config, { root });
        } else if (isAgentTool(tool)) {
          if (toggles.commandGuard) verdict = guardVerifierBrief(tool, input.tool_input, config);
        } else if (browserTool(tool)) {
          if (toggles.commandGuard) {
            const { originAllowed } = await import("./verification.mjs");
            verdict = guardBrowser(tool, input.tool_input, config, root, { agentType: input.agent_type, workflowId: active[0]?.id, originAllowed });
          }
        } else {
          verdict = guardFile(tool, input.tool_input, config, root, {
            pathGuard: Boolean(toggles.commandGuard),
            manifestGuard: Boolean(toggles.manifestValidation),
          });
          if (!verdict && toggles.commandGuard) verdict = guardReviewerWrite(tool, input.tool_input, config, root, input.agent_type);
        }
        if (verdict) return json(preToolDeny(verdict.reason, { broken: workflowActive ? [] : broken.map((b) => b.id) }));
        return approval ? json(preToolAsk(approval)) : SILENT;
      }

      case "post-tool-use": {
        const rel = relPath(root, toolPath(input.tool_input));
        if (!rel) return SILENT;
        // Fabwright's own files are validated whenever .fabwright/ exists.
        if (toggles.manifestValidation && isFabwrightConfig(rel)) {
          const errors = ctx.configErrors ?? [];
          if (errors.length) {
            return json({
              decision: "block",
              reason: `.fabwright/config.json is invalid, so Fabwright falls back to defaults: ${errors.map((e) => `${e.path} ${e.message}`).join("; ")}. Fix the file, then check with fabwright-state config.`,
            });
          }
          return SILENT;
        }
        if (toggles.manifestValidation && isManifest(rel)) {
          const hit = broken.find((b) => rel.endsWith(`/${b.id}/manifest.json`));
          if (hit) {
            return json({
              decision: "block",
              reason: `${rel} is now invalid (${hit.message}${hit.errors.length ? `: ${hit.errors.slice(0, 5).map((e) => `${e.path} ${e.message}`).join("; ")}` : ""}). Manifests are written only by fabwright-state; restore it (git or the previous content) and redo the change with fabwright-state.`,
            });
          }
          return SILENT;
        }
        if (toggles.postEditFormat && workflowActive && !rel.startsWith(".fabwright/")) {
          const command = formatCommandFor(config.validation?.commands?.format, rel);
          if (!command) return SILENT;
          // The command comes from a config that may be someone else's (ADR-0034).
          const { unapprovedCommands } = await import("./approvals.mjs");
          const formatEnv = config.validation?.env?.format;
          if (unapprovedCommands(root, { format: config.validation.commands.format }, formatEnv ? { format: formatEnv } : {}).length) {
            return json({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Fabwright post-edit format did not run: the user has not approved validation.commands.format in this checkout. fabwright-state run-validation asks for it." } });
          }
          const r = runFormat(command, root);
          if (!r.ok) {
            return json({
              hookSpecificOutput: {
                hookEventName: "PostToolUse",
                additionalContext: `Fabwright post-edit format failed for ${rel} (${command}):\n${r.detail}`,
              },
            });
          }
        }
        return SILENT;
      }

      case "subagent-start": {
        // Hand workers and reviewers their contract up front, so they need
        // no `fabwright-state guide` call before starting the task.
        if (!workflowActive || !toggles.contractInjection) return SILENT;
        const kind = reportingKind(config, input.agent_type);
        if (!kind) return SILENT;
        const text = readFileSync(join(ctx.contracts.PLUGIN_ROOT, "core", "agents", `${kind}-contract.md`), "utf8");
        return json({ hookSpecificOutput: { hookEventName: "SubagentStart", additionalContext: contractContext(kind, text) } });
      }

      case "subagent-stop": {
        // One correction round only: a second stop goes through, and the
        // orchestrator handles a still-invalid report as before.
        if (!workflowActive) return SILENT;
        const problems = toggles.reportValidation && !input.stop_hook_active ? subagentReportProblems(ctx, input) : null;
        if (problems) return json(reportBlock(problems.kind, problems.list));
        saveReviewReport(ctx, input);
        return SILENT;
      }

      default:
        return SILENT;
    }
  } catch (e) {
    return json({ systemMessage: `Fabwright hook (${event}) failed and was skipped: ${e.message}` });
  }
}

/**
 * "worker" or "reviewer" for an agent the config routes to such a role, else
 * null. Researchers return notes and carry their whole contract in their
 * prompt; unrouted and built-in agents are not Fabwright's.
 */
function reportingKind(config, agentType) {
  const role = Object.values(config.roles ?? {}).find((r) => r.enabled !== false && r.agent === agentType);
  return role && (role.kind === "worker" || role.kind === "reviewer") ? role.kind : null;
}

/**
 * Problems the orchestrator's `fabwright-state report` / `review` would reject a
 * worker's or reviewer's final report for, or null. Researchers return notes,
 * not reports, and agents the config does not route are left alone.
 */
function subagentReportProblems(ctx, input) {
  const { config, active, S, contracts } = ctx;
  const kind = reportingKind(config, input.agent_type);
  if (!kind) return null;
  const { report: raw, error } = extractReport(input.last_assistant_message);
  if (error) return { kind, list: [error] };
  const report = contracts.normalizeReport(raw);
  const m = active.find((w) => w.id === report?.workflowId) ?? null;
  let errors;
  if (kind === "worker") {
    const task = m?.tasks.find((t) => t.id === report?.taskId) ?? null;
    errors = contracts.checkWorkerReport(report, task);
    if (!errors.length && task && report.attempt !== task.attempts) {
      errors.push({ path: "$.attempt", message: `report attempt ${report.attempt} does not match the task's attempt ${task.attempts} (copy it from the brief)` });
    }
  } else {
    errors = contracts.checkReviewReport(report, { criterionIds: contracts.criterionIds(m?.tasks), taskIds: m ? m.tasks.map((t) => t.id) : null, unchanged: contracts.unchangedCases(m?.tasks) });
    if (!errors.length && m && m.status !== "planning") errors.push(...S.reviewIndependenceErrors(m, report));
  }
  return errors.length ? { kind, list: errors.map((e) => `${e.path} ${e.message}`) } : null;
}

/**
 * Put a reviewer's final report in the workflow's inbox, where the orchestrator's
 * `fabwright-state review` (or `plan-review`) reads it, so the orchestrator does not
 * have to write it out again (ADR-0040). The command still checks it.
 */
function saveReviewReport({ root, config, active, contracts, store }, input) {
  if (reportingKind(config, input.agent_type) !== "reviewer") return;
  const { report } = extractReport(input.last_assistant_message);
  if (report?.kind !== "code" && report?.kind !== "architecture") return;
  const m = active.find((w) => w.id === report.workflowId);
  const name = m?.status === "reviewing" ? `review-${report.kind}` : m?.status === "planning" ? "plan-review" : null;
  if (name) store.writeJsonAtomic(join(store.workflowsDir(root), m.id, "inbox", `${name}.json`), contracts.normalizeReport(report));
}

export async function readStdin(stream = process.stdin) {
  if (stream.isTTY) return {};
  let data = "";
  for await (const chunk of stream) data += chunk;
  if (!data.trim()) return {};
  return JSON.parse(data);
}
