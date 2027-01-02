// fabwright-state: the only writer of .fabwright/workflows/<id>/manifest.json.
// Exit codes: 0 ok, 1 rejected (validation/transition), 2 usage error.

import { readFileSync, rmSync, existsSync, readdirSync, rmdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as S from "../state.mjs";
import * as store from "../store.mjs";
import { loadConfig, checkReviewReport, checkWorkerReport, normalizeReport, criterionIds, unchangedCases, resolveModel, resolveEffort, schemas, schemaId } from "../contracts.mjs";
import { execFileSync } from "node:child_process";
import { classify, needsConfirmation, ClassificationError } from "../classify.mjs";
import { detectGrillWithDocs, detectSpecKit, selectSpecProvider, discoveryEvidence } from "../providers.mjs";
import { checkLocalSpec, checkSpecKitSpec, checkDiscoverySummary } from "../spec.mjs";
import { formatErrors } from "../schema.mjs";
import { checkDesignId, nodeSlug, fetchDesignImage, readSavedDesignImage, writeBytesAtomic } from "../design.mjs";
import { isProtected, guardCommand } from "../hooks.mjs";
import * as V from "../validation-run.mjs";
import { redCheck, probe, failedBefore, STATIC_KINDS, DEPENDENCY_DIRS } from "../red-check.mjs";
import { onlyAddsTests, recordTests } from "../polish.mjs";
import { existingTestChanges, testChangesLine } from "../test-changes.mjs";
import { approveCommands, approvalsPath, autonomyEnabled, autonomyPath, describeCommands, setAutonomy, unapprovedCommands } from "../approvals.mjs";
import { deliveryPolicyErrors } from "../autonomy.mjs";
import { scopeWarnings } from "../glob.mjs";
import { gitStatus } from "../git.mjs";
import * as D from "../delivery.mjs";

const USAGE = `fabwright-state <command> [args] [--root DIR] [--json]

Guides
  guide [NAME...]                        print runtime procedures/templates (e.g. workflows/quick); several
                                         names print them in order; no NAME lists them

Workflows
  new --title T (--request TEXT | --request-file F) [--base-ref REF] [--follows WF:I1,I2]... [--ref R]
                                         --follows: the earlier workflow's issues this one fixes; they are
                                         resolved there when this one completes (ADR-0030)
                                         --ref: ticket reference in plain text (SPK-994, #123), used by delivery
  ref ID [R | --clear]                   show, set or clear the ticket reference (ADR-0033)

Delivery (ADR-0033)
  deliver ID [--file F] [--include P]... [--reset]
                                         plan the branch, commit, push and pull request of a completed workflow;
                                         prints the plan and its hash, changes nothing. F: {subject?, body?,
                                         title?, prBody?}; --include adds an undeclared changed file. Both are
                                         kept for later calls; --reset forgets them first
  deliver ID --approve HASH              run the plan the user approved; refused if the plan changed since
  deliver ID --by-policy HASH            run the plan without the user, in a workflow started with autonomy
                                         enabled; refused when the policy does not cover it (ADR-0042)
  list [--archived]                      all workflows with status (--archived: the archived ones)
  show [ID]                              summary + next action (default: most recent active)
  validate [ID]                          validate manifest(s) and config
  config [--full]                        effective configuration, one line per setting (--full: the JSON), and
                                         config errors
  resume-summary                         one line per active workflow (used by hooks)
  issues [--all]                         unresolved issues of every workflow, archived ones included, with
                                         the workflow fixing each (--all: resolved and accepted ones too)

Archive (ADR-0030)
  archive (ID... | --all) [--dry-run] [--user-approved]
                                         move completed or cancelled workflows to .fabwright/workflows/.archive/;
                                         refused with unresolved issues unless --user-approved; --all skips those
  restore ID                             move an archived workflow back
  delete ID... --user-approved           delete completed, cancelled or archived workflows for good
  follows ID --drop WF:I1,I2             take back origin issues this workflow did not fix after all

State
  transition ID STATUS --reason R [--mode M] [--user-approved]
  block ID --kind K --detail D           kinds: user_input user_approval discovery_session external_dependency escalation
  unblock ID
  classify ID --file F                   F: {scores, confidence, rationale, evidence?, discoveryJustified?, securityAreas?, forceMode?, forceReason?}

Autonomy (ADR-0042)
  autonomy [on | off]                    show or set whether a policy may approve plans and draft deliveries in
                                         this checkout. "on" is for the user's own terminal or service, never
                                         for Claude; it covers workflows started afterwards
  policy-approve ID plan                 approve the plan by policy; refused when the user must decide

Tasks
  tasks ID --file F                      replace task list (planning / replanning / classifying)
  start ID TASK [--orchestrator]         route the task's role and mark it running; prints the Agent call's
                                         subagent_type, model and effort (--orchestrator: you do it yourself)
  task ID TASK [--status S] [--result R] [--agent A] [--model M] [--effort E] [--blocked-reason R]
  next ID                                deterministic next action and schedulable tasks
  route ROLE [ID] [--task T]             agent, model alias and, with the workflow ID, the effort for its
                                         mode (omit model or effort when none); with --task, one level
                                         higher when the task has run before
  report ID TASK --file F                validate + store a worker report (reports/TASK-ATTEMPT.json)

Review, validation, records
  review-start ID                        begin a review round: prints the round, the required review kinds with
                                         each reviewer's agent, model and effort, and the implementers for the
                                         brief; lists existing tests the change rewrote (ADR-0038); records the
                                         working tree so review can check it is unchanged. After a polish that
                                         only added tests, it checks them itself and may need no round (ADR-0040)
  review ID --file F                     validate + store a review report, print the decision; refused when the working tree
                                         changed since review-start. The reviewer's report is already in
                                         inbox/review-<kind>.json (plan-review: inbox/plan-review.json)
  probe ID --tests F,F                   for reviewers: run tests that try to break the change, in a scratch
                                         copy. Write each as .fabwright/workflows/ID/probes/F.probe, where F is
                                         its path in the repository. A probe that does not pass also runs at
                                         baseRef, to tell whether the change broke it (ADR-0039)
  plan-review ID --file F                validate + store the FULL-SPEC architecture review of the plan
  verification ID --file F               record a verifier run (evidence/V<n>.md and evidence/V<n>/ must exist);
                                         each not_observed outcome opens an issue

Discovery and specification
  providers                              discovery provider (detects /grill-with-docs if configured) and spec provider
  discovery-evidence ID                  GLOSSARY / ADR changes since the workflow base
  discovery-check ID                     discovery-summary.md completeness (also enforced on discovering -> specifying)
  spec-check ID                          spec completeness (also enforced on specifying -> planning)
  run-validation ID (--set preReview|final | --kinds K,K) [--artifact PATH]... [--user-approved]
                                         run the workflow's validation commands and record each result; a kind
                                         that passed on the same working tree is reused, not run again; full
                                         output goes to validation/<kind>-<n>.log (ADR-0026). A lint or
                                         typecheck failure that baseRef has too opens an issue and does not
                                         block completion (ADR-0040)
  approve-commands [--user-approved]     list the configured validation commands this checkout has not approved;
                                         with --user-approved, record the user's approval (ADR-0034)
  red-check ID --tests F,F [--task T]    does a regression test fail without the fix? Runs the recorded
                                         test command on the files F in a scratch copy: with the change
                                         (must pass), then with the other changed files at baseRef (must
                                         fail). Records a "regression" result (ADR-0027)
  validation ID --kind K --status S [--command C] [--exit N] [--summary T] [--artifact PATH]...
                                         (omit --command only for skipped; --artifact, repeatable, records
                                         evidence files the command wrote, e.g. playwright-report)
  provider ID discovery|specification [--requested X] [--used X] [--status S] [--version V] [--evidence E] [--note N]
  artifact ID KIND PATH
  fetch-design-image ID DESIGN --node N --url U   download a Figma render (Figma hosts only, PNG/JPEG,
                                         ≤ 10 MB) to design/DESIGN-N.png and record it as a design artifact
  fetch-design-image ID DESIGN --node N --image P  same, from a render a Figma tool returned inline and
                                         Claude Code saved in a session's tool-results/ folder
  issue ID --severity S --description D --source SRC [--task T]
  issue-status ID ISSUE --status open|resolved|accepted_risk|escalated [--resolution R]

Files given as F may be '-' for stdin (plain text only in heredocs: Claude Code's
permission checker refuses JSON in heredocs). For JSON, write the file to
.fabwright/workflows/<id>/inbox/<name>.json; it is deleted once accepted.`;

class UsageError extends Error {}

// Flags that may be given more than once; they always parse to an array.
const REPEATABLE = new Set(["artifact", "follows", "include"]);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[key] = REPEATABLE.has(key) ? [...(flags[key] ?? []), true] : true;
      else {
        flags[key] = REPEATABLE.has(key) ? [...(flags[key] ?? []), next] : next;
        i++;
      }
    } else positional.push(a);
  }
  return { positional, flags };
}

/** The usage text of one command, also for its plural ("probes"); null when there is no such command. */
function commandUsage(name) {
  const lines = USAGE.split("\n");
  const at = lines.findIndex((l) => /^ {2}[a-z]/.test(l) && [name, name.replace(/s$/, "")].includes(l.trim().split(" ")[0]));
  if (at < 0) return null;
  let end = at + 1;
  while (/^ {10}/.test(lines[end] ?? "")) end++;
  return lines.slice(at, end).join("\n");
}

/** The paths of --tests. A path after a space would be dropped without a word, so it is refused. */
function testPaths(flags, extra) {
  if (extra.length) throw new UsageError(`unexpected ${extra.join(" ")}: separate the --tests paths with commas, without spaces`);
  return String(need(flags, "tests")).split(",").map((p) => p.trim()).filter(Boolean);
}

function need(flags, name) {
  if (flags[name] === undefined || flags[name] === true) throw new UsageError(`missing --${name}`);
  return flags[name];
}

// Input files read during this invocation; inbox files are deleted on success.
let inputsRead = [];

function readInput(path) {
  if (path !== "-") inputsRead.push(resolve(path));
  let text;
  try {
    text = path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
  } catch (e) {
    throw new S.StateError(`cannot read input ${path}: ${e.code === "ENOENT" ? "file not found" : e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new S.StateError(`input is not valid JSON: ${e.message}`);
  }
}

/**
 * Inbox convention: callers write JSON to .fabwright/workflows/<id>/inbox/<name>.json
 * (JSON in heredocs is refused by Claude Code's permission checker) and pass it
 * with --file. Accepted inbox files are deleted; rejected ones stay to be fixed.
 */
export function run(argv, io = {}) {
  inputsRead = [];
  const result = lockedRun(argv, io);
  // Only fetch-design-image --url is asynchronous; fetch-design-image reads no input files.
  if (result && typeof result.then === "function") return result;
  const code = result;
  if (code === 0) {
    const { flags } = parseArgs(argv);
    const workflows = resolve(store.workflowsDir(store.findRepoRoot(flags.root)));
    for (const p of inputsRead) {
      const parts = p.startsWith(workflows + sep) ? p.slice(workflows.length + 1).split(sep) : [];
      if (parts.length === 3 && parts[1] === "inbox" && existsSync(p)) {
        rmSync(p);
        const dir = dirname(p);
        if (readdirSync(dir).length === 0) rmdirSync(dir);
      }
    }
  }
  return code;
}

// Commands that change no workflow state, and the long ones (they run tests,
// git or a download), which take the lock only around each manifest write
// (store.updateManifest), so a parallel call does not wait for minutes.
const UNLOCKED = new Set(["help", "guide", "list", "show", "validate", "config", "resume-summary", "issues", "next", "route",
  "providers", "discovery-evidence", "spec-check", "discovery-check", "run-validation", "red-check", "review-start", "probe", "deliver", "fetch-design-image"]);

/** runCommand under the checkout's state lock, unless the command is in UNLOCKED (ADR-0035). */
function lockedRun(argv, io = {}) {
  const { positional, flags } = parseArgs(argv);
  const command = positional[0];
  if (!command || flags.help || UNLOCKED.has(command)) return runCommand(argv, io);
  const root = store.findRepoRoot(flags.root);
  try {
    return store.withStateLock(root, command, () => runCommand(argv, io));
  } catch (e) {
    if (!(e instanceof S.StateError)) throw e;
    (io.stderr ?? process.stderr).write(`rejected: ${e.message}\n`);
    return 1;
  }
}

function runCommand(argv, { stdout = process.stdout, stderr = process.stderr, env: procEnv = process.env } = {}) {
  const { positional, flags } = parseArgs(argv);
  const [command, ...args] = positional;
  const out = (human, data) => stdout.write(`${flags.json ? JSON.stringify(data ?? human, null, 2) : human}\n`);

  try {
    if (!command || command === "help" || flags.help) {
      stdout.write(`${USAGE}\n`);
      return command ? 0 : 2;
    }
    const root = store.findRepoRoot(flags.root);
    const { config, errors: configErrors } = loadConfig(root);
    const load = (id) => store.loadManifest(root, id ?? mostRecentActive(root));
    const save = (m) => store.saveManifest(root, m);
    // For the unlocked long commands: apply a change to the manifest as it is now, under the lock.
    const update = (wid, change) => store.updateManifest(root, wid, change, command);
    const id = args[0];
    const requireId = () => {
      if (!id) throw new UsageError("missing workflow ID");
      return id;
    };

    // The commands run without a Bash prompt, so the user approves them once per checkout (ADR-0034).
    const requireApprovedCommands = (commands, env, userApproved) => {
      const pending = unapprovedCommands(root, commands, env);
      if (!pending.length) return;
      if (!userApproved) {
        const list = describeCommands(Object.fromEntries(pending.map((p) => [p.kind, p.command])), env);
        throw new S.StateError(`the user has not approved these validation commands in this checkout:\n${list}\nShow them to the user. If they agree, repeat with --user-approved; Claude Code then asks them to confirm. Do not run the commands another way`);
      }
      approveCommands(root, commands, env);
    };

    const runRedCheck = (m0, tests, testCommand, taskId = null) => {
      const r = redCheck({ root, baseRef: m0.baseRef, tests, command: testCommand, timeoutSeconds: config.validation.timeoutSeconds ?? 600, isProtected: (p) => isProtected(p, config) });
      const log = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/validation/regression-${m0.validation.length + 1}.log`;
      store.writeTextAtomic(join(root, log), `$ ${r.command}\n\n## With the change (must pass): exit ${r.control.exitCode}${r.control.timedOut ? " (timed out)" : ""}\n${r.control.output}\n\n## Without the fix (must fail): exit ${r.red.exitCode}${r.red.timedOut ? " (timed out)" : ""}\nRestored to baseRef: ${r.restored.join(", ") || "none"}\n${r.red.output}\n`);
      const result = { kind: "regression", command: `red-check${taskId ? ` ${taskId}` : ""}: ${r.command}`, status: r.verdict.status, exitCode: r.red.exitCode, summary: r.verdict.summary, durationMs: r.control.durationMs + r.red.durationMs, log };
      return { r, log, result };
    };

    // A polish that only added tests needs no review when the configured checks pass on this
    // tree and the tests fail without the change (ADR-0040). { m, tests } or { reason }.
    const checkPolish = (m0, current) => {
      const path = join(root, store.FABWRIGHT_DIR, "workflows", m0.id, "reviews", `snapshot-${m0.review.polishedRound}.json`);
      const added = onlyAddsTests(root, existsSync(path) ? store.readJson(path) : null, current);
      if (added.reason) return added;
      if (added.tests.some((p) => isProtected(p, config))) return { reason: "a changed test is a protected file" };
      const commands = m0.validationCommands ?? {};
      if (!commands.test || !m0.baseRef) return { reason: "there is no test command or baseRef to check the tests with" };
      const tree = V.treeFingerprint(root);
      const latest = V.latestByKind(m0.validation);
      for (const kind of new Set([...(config.validation.preReview ?? []), "test"])) {
        if (!commands[kind]) continue;
        const v = latest[kind];
        const here = v && v.command === commands[kind] && v.treeHash && v.treeHash === V.kindHash(tree, m0.validationEnv?.[kind]);
        if (!here || (v.status !== "passed" && !v.predates)) return { reason: `${kind} has not passed on this working tree` };
      }
      if (unapprovedCommands(root, commands, m0.validationEnv).length || guardCommand(commands.test, config, { root })) return { reason: "the test command is not approved in this checkout" };
      const { log, result } = runRedCheck(m0, added.tests, commands.test);
      // Not recorded as a failure: a test of behaviour that was already right passes without the change, and is no defect.
      if (result.status !== "passed") return { reason: `the added tests are not proven (${result.summary}; log ${log})` };
      return { tests: added.tests, m: update(m0.id, (f) => S.setPolishChecked(S.addValidation(f, result), added.tests)) };
    };

    switch (command) {
      case "approve-commands": {
        const commands = V.snapshotCommands(config);
        const env = config.validation.env ?? {};
        const pending = unapprovedCommands(root, commands, env);
        if (!pending.length) out("every configured validation command is approved in this checkout", { pending: [] });
        else if (flags["user-approved"] === true) {
          approveCommands(root, commands, env);
          out(`approved in this checkout:\n${describeCommands(commands, env)}\nrecorded in ${approvalsPath(root)}`, { approved: commands });
        } else out(`not approved in this checkout:\n${describeCommands(Object.fromEntries(pending.map((p) => [p.kind, p.command])), env)}\nto approve: fabwright-state approve-commands --user-approved`, { pending });
        return 0;
      }
      case "autonomy": {
        const to = args[0];
        if (to !== undefined && to !== "on" && to !== "off") throw new UsageError("usage: autonomy [on | off]");
        if (to === "on") {
          if (!autonomyPath(root)) throw new S.StateError("autonomy needs a git repository");
          // Claude Code sets this in the shells it opens; the hook denies the command too.
          if (procEnv.CLAUDECODE) throw new S.StateError("autonomy is turned on outside Claude Code: run this in your own terminal, or from the service that starts the sessions");
        }
        if (to) setAutonomy(root, to === "on");
        const enabled = autonomyEnabled(root);
        out(`autonomy is ${enabled ? "on: a policy can approve the plans and draft deliveries of workflows started from now on" : "off"} in this checkout`, { enabled });
        return 0;
      }
      case "policy-approve": {
        if (args[1] !== "plan") throw new UsageError("usage: policy-approve ID plan");
        const m0 = load(requireId());
        if (!autonomyEnabled(root)) throw new S.StateError("autonomy is not enabled in this checkout; ask the user to approve the plan");
        const m = save(S.policyApprovePlan(m0));
        const n = S.nextAction(m, config);
        out(`${m.id}: plan approved by policy\nnext: ${n.action} — ${n.detail}`, { planApproval: m.planApproval, next: n });
        return 0;
      }
      case "new": {
        const title = need(flags, "title");
        const rf = flags["request-file"];
        const request = rf ? readFileSync(rf === "-" ? 0 : rf, "utf8").trim() : need(flags, "request");
        if (!request) throw new UsageError("empty request");
        const baseRef = typeof flags["base-ref"] === "string" ? flags["base-ref"] : gitHead(root);
        const followsUp = S.mergeFollowRefs((flags.follows ?? []).map((f) => {
          if (f === true) throw new UsageError("--follows needs WF:I1,I2");
          return S.parseFollowRef(f);
        }));
        // Archived IDs count too, so a new workflow never takes an archived one's folder name.
        const existingIds = [...store.listWorkflowIds(root), ...store.listArchivedIds(root)];
        if (flags.ref === true) throw new UsageError("--ref needs a ticket reference, for example SPK-994");
        const status = gitStatus(root);
        // Delivery leaves these out of its commit (ADR-0033). Too many to keep in a manifest every hook reads: none recorded.
        const preexisting = status && status.all.length <= PREEXISTING_MAX ? status.all : undefined;
        const m = S.createWorkflow({ title, request, config, existingIds, baseRef, branch: gitBranch(root), followsUp, ref: flags.ref, preexisting, autonomy: autonomyEnabled(root) });
        // Link the origin issues first: every check runs before anything is written.
        const activeIds = store.activeWorkflows(root).map((w) => w.id);
        const origins = followsUp.map((f) => {
          const before = store.loadManifest(root, f.workflow);
          return { before, after: S.linkFollowUp(before, f.issues, m.id, { activeIds }) };
        });
        const uncommitted = status?.tracked ?? [];
        const saved = [];
        try {
          for (const o of origins) {
            save(o.after);
            saved.push(o);
          }
          save(m);
        } catch (e) {
          for (const o of saved) save(o.before);
          throw e;
        }
        // Briefs point to this file instead of repeating the request (written once, never edited: hooks guard it like the manifest).
        store.writeTextAtomic(join(root, m.artifacts.request), `${request}\n`);
        // On stderr: stdout stays the workflow ID alone.
        if (uncommitted.length) {
          const shown = uncommitted.slice(0, 5).join(", ");
          stderr.write(`warning: ${uncommitted.length} tracked file(s) with uncommitted changes from before this workflow (${shown}${uncommitted.length > 5 ? ", …" : ""}); reviews read the diff against baseRef and will see them as part of it\n`);
        }
        if (status && !preexisting) stderr.write(`warning: ${status.all.length} changed or untracked paths before this workflow, more than ${PREEXISTING_MAX}; none recorded, so delivery will ask about every file outside the tasks' scopes\n`);
        if (m.autonomy) stderr.write("autonomy is enabled: the policy can approve this workflow's plan and draft delivery (ADR-0042); follow what fabwright-state next says\n");
        for (const f of followsUp) stderr.write(`follows up ${f.workflow} ${f.issues.join(", ")}\n`);
        out(m.id, { id: m.id, dir: store.workflowDir(root, m.id), branch: m.branch ?? null, ref: m.ref ?? null, uncommitted, followsUp });
        return 0;
      }
      case "list": {
        const { workflows, broken } = flags.archived ? store.loadAll(root, store.listArchivedIds(root)) : store.loadAll(root);
        const lines = workflows.map((m) => S.summary(m));
        for (const b of broken) lines.push(`${b.id} BROKEN: ${b.message}`);
        out(lines.join("\n") || "no workflows", { workflows: workflows.map((m) => ({ id: m.id, mode: m.mode, status: m.status, blockedOn: m.blockedOn, updatedAt: m.updatedAt })), broken });
        return broken.length ? 1 : 0;
      }
      case "show": {
        const m = load(id);
        const next = S.nextAction(m, config);
        const archived = store.isArchived(root, m.id);
        const ref = m.ref ? `\nref: ${m.ref}` : "";
        const follows = (m.followsUp ?? []).map((f) => `\nfollows up: ${f.workflow} ${f.issues.join(", ")}`).join("");
        const taken = m.issues.filter((i) => i.followUp).map((i) => `\n${i.id} ${i.status} → ${i.status === "resolved" ? i.resolution : `being fixed in ${i.followUp}`}`).join("");
        out(`${S.summary(m)}${archived ? " | archived" : ""}${ref}${follows}${taken}\nnext: ${next.action} — ${next.detail}`, { manifest: m, next, archived });
        return 0;
      }
      case "validate": {
        const results = [];
        if (configErrors.length) results.push({ target: ".fabwright/config.json", errors: configErrors });
        const ids = id ? [id] : store.listWorkflowIds(root);
        for (const wid of ids) {
          try {
            store.loadManifest(root, wid);
          } catch (e) {
            results.push({ target: wid, errors: e.errors?.length ? e.errors : [{ path: "$", message: e.message }] });
          }
        }
        const human = results.length
          ? results.map((r) => `${r.target}:\n${formatErrors(r.errors)}`).join("\n")
          : `ok (${ids.length} workflow(s), config ${configErrors.length ? "invalid" : "valid"})`;
        out(human, { ok: results.length === 0, results });
        return results.length ? 1 : 0;
      }
      case "config": {
        out((flags.full ? JSON.stringify(config, null, 2) : compactConfig(config)) + (configErrors.length ? `\nCONFIG ERRORS (defaults in use):\n${formatErrors(configErrors)}` : ""), { config, errors: configErrors });
        return configErrors.length ? 1 : 0;
      }
      case "resume-summary": {
        const active = store.activeWorkflows(root);
        const lines = active.map((m) => {
          const n = S.nextAction(m, config);
          return `${S.summary(m)} | next: ${n.action}`;
        });
        out(lines.join("\n"), { active: active.map((m) => ({ id: m.id, summary: S.summary(m), next: S.nextAction(m, config) })) });
        return 0;
      }
      case "guide": {
        // Serves the plugin's runtime procedures and templates, so reading them
        // needs no permission beyond Bash(fabwright-state *) in any turn.
        const coreDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "core");
        const name = args[0];
        if (!name) {
          const list = [];
          const walk = (d, prefix = "") => {
            for (const e of readdirSync(d, { withFileTypes: true })) {
              if (e.isDirectory()) { if (e.name !== "schemas") walk(join(d, e.name), `${prefix}${e.name}/`); }
              else if (e.name.endsWith(".md")) list.push(`${prefix}${e.name.slice(0, -3)}`);
            }
          };
          walk(coreDir);
          out(list.sort().join("\n"), list.sort());
          return 0;
        }
        const targets = args.map((n) => {
          const target = resolve(coreDir, `${n.replace(/\.md$/, "")}.md`);
          if (!target.startsWith(coreDir + sep) || !existsSync(target)) {
            const usage = commandUsage(n.split("/").pop());
            throw new S.StateError(`no guide "${n}"; ${usage ? `it is a command:\n${usage}` : "run fabwright-state guide to list them"}`);
          }
          return [n, target];
        });
        // One guide prints as is; several are separated by a header naming each.
        if (targets.length === 1) stdout.write(readFileSync(targets[0][1], "utf8"));
        else for (const [n, target] of targets) stdout.write(`\n===== guide ${n} =====\n\n${readFileSync(target, "utf8")}`);
        return 0;
      }
      case "route": {
        const role = args[0];
        if (!role) throw new UsageError("usage: route ROLE");
        const wf = args[1];
        const taskId = flags.task;
        if (taskId === true) throw new UsageError("usage: route ROLE ID --task TASK");
        if (taskId && !wf) throw new UsageError("route --task needs the workflow ID: route ROLE ID --task TASK");
        const m0 = wf ? load(wf) : null;
        let priorAttempts = 0;
        let t = null;
        if (taskId) {
          t = m0.tasks.find((x) => x.id === taskId);
          if (!t) throw new S.StateError(`unknown task ${taskId}`);
          priorAttempts = t.attempts ?? 0;
        }
        const { priorAttempts: _, ...r } = routeFor(config, role, m0?.mode ?? null, priorAttempts, t);
        out(routeLine({ ...r, priorAttempts }), r);
        return 0;
      }
      case "start": {
        const taskId = args[1];
        if (!taskId) throw new UsageError("usage: start ID TASK [--orchestrator]");
        const m0 = load(requireId());
        const t0 = m0.tasks.find((x) => x.id === taskId);
        if (!t0) throw new S.StateError(`unknown task ${taskId}`);
        const self = flags.orchestrator === true;
        const r = self ? null : routeFor(config, t0.role, m0.mode, t0.attempts ?? 0, t0);
        const patch = self ? { status: "running", agent: "orchestrator", model: null, effort: null } : { status: "running", agent: r.agent, model: r.model ?? null, effort: r.effort ?? null };
        const m = save(S.updateTask(m0, taskId, patch, config));
        const t = m.tasks.find((x) => x.id === taskId);
        const how = self ? "you implement it (agent orchestrator)" : `Agent call: ${routeLine(r)}`;
        out(`${taskId} running (attempt ${t.attempts}): ${how}`, { task: t, route: r });
        return 0;
      }
      case "plan-review": {
        const m0 = load(requireId());
        if (m0.status !== "planning") throw new S.StateError(`plan reviews happen while planning (current: ${m0.status})`);
        const report = normalizeReport(readInput(need(flags, "file")));
        const errors = checkReviewReport(report, { criterionIds: criterionIds(m0.tasks), taskIds: m0.tasks.map((t) => t.id) });
        if (report.kind !== "architecture") errors.push({ path: "$.kind", message: "plan review must be kind architecture" });
        if (errors.length) throw new S.StateError("plan review rejected", errors);
        const rel = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/plan-review.json`;
        store.writeJsonAtomic(join(root, rel), report);
        save(S.setArtifact(m0, "planReview", rel));
        const required = report.findings.filter((f) => f.required).map((f) => f.id);
        out(`plan review: ${report.outcome}${required.length ? ` — resolve required findings ${required.join(", ")} before approval` : ""}`, { path: rel, outcome: report.outcome, requiredFindings: required });
        return 0;
      }
      case "providers": {
        // Looking for the skill can start the claude CLI, so only when it is the configured provider.
        const discovery = config.discovery.provider === "native" ? null : detectGrillWithDocs(root);
        const specKit = detectSpecKit(root);
        const spec = selectSpecProvider(config.specification.provider, specKit);
        const human = [
          ...(discovery
            ? [
              `discovery (configured: ${config.discovery.provider}, when unavailable: ${config.discovery.whenUnavailable})`,
              `  grill-with-docs: ${discovery.available ? `available via ${discovery.invocation}` : "UNAVAILABLE"} (${discovery.note})`,
              ...(discovery.install ? [`  install: ${discovery.install.join("  |  ")}`] : []),
            ]
            : ["discovery (configured: native): Fabwright runs the interview itself"]),
          `specification (configured: ${config.specification.provider}) -> ${spec.provider} (${spec.note})`,
        ].join("\n");
        out(human, { discovery: { configured: config.discovery.provider, whenUnavailable: config.discovery.whenUnavailable, grillWithDocs: discovery }, specification: { configured: config.specification.provider, specKit, selected: spec } });
        return 0;
      }
      case "discovery-evidence": {
        const m = load(requireId());
        const ev = discoveryEvidence(root, m.baseRef);
        out(`${ev.note}${ev.changed.map((c) => `\n  ${c.status} ${c.path}`).join("")}`, ev);
        return 0;
      }
      case "spec-check": {
        const m = load(requireId());
        const r = specCheck(root, m);
        out(r.ok ? `spec complete: ${r.ids.FR.length} FR, ${r.ids.NFR.length} NFR, ${r.ids.AC.length} AC, ${r.ids.SC.length} SC` : `spec INCOMPLETE:\n${r.errors.map((e) => `  - ${e}`).join("\n")}`, r);
        return r.ok ? 0 : 1;
      }
      case "discovery-check": {
        const r = summaryCheck(root, load(requireId()));
        out(r.ok ? "discovery summary complete" : `discovery summary INCOMPLETE:\n${r.errors.map((e) => `  - ${e}`).join("\n")}`, r);
        return r.ok ? 0 : 1;
      }
      case "transition": {
        const to = args[1];
        if (!to) throw new UsageError("missing target status");
        const m0 = load(requireId());
        if (m0.status === "discovering" && to === "specifying") {
          const r = summaryCheck(root, m0);
          if (!r.ok) throw new S.StateError("discovery summary incomplete", r.errors.map((message) => ({ path: "discoverySummary", message })));
        }
        if (m0.status === "specifying" && to === "planning") {
          const r = specCheck(root, m0);
          if (!r.ok) throw new S.StateError("spec completeness check failed", r.errors.map((message) => ({ path: "spec", message })));
        }
        // The report's content is checked on completion (it must name every unresolved issue).
        const reportPath = to === "completed" && m0.artifacts.finalReport ? join(root, m0.artifacts.finalReport) : null;
        const reportText = reportPath ? (existsSync(reportPath) ? readFileSync(reportPath, "utf8") : null) : undefined;
        const m = S.transition(m0, to, { reason: need(flags, "reason"), mode: flags.mode, userApproved: flags["user-approved"] === true, reportText, testChanges: reportText ? existingTestChanges(root, m0.baseRef) ?? [] : [] }, config);
        save(m);
        // The workflow's own state is saved; updating the origins of its follow-ups never undoes that.
        const followNotes = to === "completed" || to === "cancelled" ? settleFollowUps(root, m, to, stderr) : [];
        const branch = to === "completed" ? gitBranch(root) : undefined;
        const moved = m.branch && branch && branch !== m.branch;
        const nextX = S.nextAction(m, config);
        out(`${S.summary(m)}${followNotes.map((n) => `\n${n}`).join("")}${moved ? `\nnote: the checkout is on ${branch}; the workflow started on ${m.branch}. Tell the user` : ""}\nnext: ${nextX.action} — ${nextX.detail}`, { manifest: m, next: nextX, followUps: followNotes });
        return 0;
      }
      case "block": {
        const m = save(S.block(load(requireId()), need(flags, "kind"), need(flags, "detail")));
        out(S.summary(m), m);
        return 0;
      }
      case "unblock": {
        const m = save(S.unblock(load(requireId())));
        out(S.summary(m), m);
        return 0;
      }
      case "classify": {
        const m0 = load(requireId());
        const c = classify(readInput(need(flags, "file")), config);
        const m = save(S.setClassification(m0, c));
        const confirm = needsConfirmation(c, config);
        out(`mode ${c.mode} (suggested ${c.suggestedMode}, total ${c.total}, confidence ${c.confidence})${confirm ? "\nconfirm the mode with the user before proceeding" : ""}`, { classification: c, needsConfirmation: confirm });
        return 0;
      }
      case "tasks": {
        const m0 = load(requireId());
        const input = readInput(need(flags, "file"));
        const tasks = Array.isArray(input) ? input : input.tasks;
        const m = S.setTasks(m0, tasks);
        const requirementIds = m.mode === "full_spec" && m.artifacts.spec ? specCheck(root, m).ids.FR : [];
        const planErrors = S.validatePlan(m, config, { requirementIds });
        if (planErrors.length) throw new S.StateError("plan invalid", planErrors);
        save(m);
        const dirExists = (dir) => existsSync(join(root, dir)) || gitHasTree(root, m.baseRef, dir);
        const warnings = m.tasks.flatMap((t) => scopeWarnings(t.scope.files, dirExists).map((w) => ({ task: t.id, ...w })));
        // On stderr, so stdout stays the plain confirmation.
        for (const w of warnings) stderr.write(`warning: ${w.task} scope "${w.pattern}": ${w.message}\n`);
        out(`${m.tasks.length} task(s) recorded`, { tasks: m.tasks, warnings });
        return 0;
      }
      case "task": {
        const taskId = args[1];
        if (!taskId) throw new UsageError("missing task ID");
        const patch = { status: flags.status, result: flags.result, agent: flags.agent, model: flags.model, effort: flags.effort, blockedReason: flags["blocked-reason"] };
        for (const k of Object.keys(patch)) if (patch[k] === undefined || patch[k] === true) delete patch[k];
        if (patch.model === "null") patch.model = null;
        if (patch.effort === "null") patch.effort = null;
        const m0 = load(requireId());
        const m = save(S.updateTask(m0, taskId, patch, config));
        const t = m.tasks.find((x) => x.id === taskId);
        const reopened = m.tasks.filter((x) => x.reopenedBy === taskId && m0.tasks.find((y) => y.id === x.id).status === "completed").map((x) => x.id);
        const note = reopened.length ? `\nreopened dependants: ${reopened.join(", ")} (they depend on ${taskId}; run them again after it)` : "";
        const nextT = S.nextAction(m, config);
        out(`${taskId} ${t.status} (attempt ${t.attempts ?? 0})${note}\nnext: ${nextT.action} — ${nextT.detail}`, { task: t, reopened, next: nextT });
        return 0;
      }
      case "next": {
        const m = load(requireId());
        const n = S.nextAction(m, config);
        out(`${n.action}: ${n.detail}${n.deferred?.length ? `\ndeferred: ${n.deferred.map((d) => `${d.id} (${d.reason})`).join("; ")}` : ""}`, n);
        return 0;
      }
      case "report": {
        const taskId = args[1];
        if (!taskId) throw new UsageError("missing task ID");
        const m0 = load(requireId());
        const task = m0.tasks.find((t) => t.id === taskId);
        if (!task) throw new S.StateError(`unknown task ${taskId}`);
        const report = readInput(need(flags, "file"));
        const errors = checkWorkerReport(report, task);
        if (errors.length) throw new S.StateError("worker report rejected", errors);
        if (report.attempt !== task.attempts) throw new S.StateError(`report attempt ${report.attempt} does not match task attempt ${task.attempts}`);
        const rel = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/reports/${taskId}-${report.attempt}.json`;
        store.writeJsonAtomic(join(root, rel), report);
        const m = save(S.updateTask(m0, taskId, { report: rel }, config));
        const nextR = S.nextAction(m, config);
        out(`stored ${rel}\nnext: ${nextR.action} — ${nextR.detail}`, { path: rel, next: nextR });
        return 0;
      }
      case "review-start": {
        const m0 = load(requireId());
        if (m0.status !== "reviewing") throw new S.StateError(`review-start needs status reviewing (now ${m0.status})`);
        const round = m0.review.attempts + 1;
        const kinds = S.requiredReviewKinds(m0, config, round);
        const snapshot = V.treeSnapshot(root);
        const polish = S.polishUnreviewed(m0) ? checkPolish(m0, snapshot) : null;
        if (polish?.m) {
          const decision = S.reviewDecision(polish.m, config);
          out(`no review round needed: the polish only added tests (${polish.tests.join(", ")}); they pass, and fail without the change\ndecision: ${decision.action} — ${decision.detail}`, { round: null, kinds: [], tests: polish.tests, decision });
          return 0;
        }
        // A report left from a discarded review must not pass for this round's.
        for (const kind of ["code", "architecture"]) rmSync(join(root, store.FABWRIGHT_DIR, "workflows", m0.id, "inbox", `review-${kind}.json`), { force: true });
        const rel = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/reviews/snapshot-${round}.json`;
        if (snapshot) store.writeJsonAtomic(join(root, rel), { round, takenAt: new Date().toISOString(), ...snapshot, tests: recordTests(root, snapshot) });
        const taskIds = m0.tasks.map((t) => t.id);
        const implementedBy = [...new Set(m0.tasks.flatMap(S.taskImplementers))];
        const routes = kinds.map((k) => ({ role: `${k}-reviewer`, ...routeFor(config, `${k}-reviewer`, m0.mode), kind: k }));
        const testChanges = existingTestChanges(root, m0.baseRef) ?? [];
        const testLine = testChangesLine(testChanges);
        const probes = Boolean(m0.baseRef && (m0.validationCommands ?? V.snapshotCommands(config)).test);
        const lines = [
          `review round ${round} of ${m0.review.maxIterations}; required: ${kinds.join(", ") || "none"}`,
          ...(polish ? [`the polish needs this review: ${polish.reason}`] : []),
          `implementedBy for the brief: ${JSON.stringify(implementedBy)}; taskIds: ${JSON.stringify(taskIds)}`,
          ...(snapshot ? [`untracked files for the brief: ${Object.entries(snapshot.files).filter(([, v]) => v.startsWith("??")).map(([p]) => p).join(", ") || "none"}`] : []),
          ...(testLine ? [`${testLine}; list them in the brief`] : []),
          ...(kinds.includes("code") ? [probes ? `probes: the code reviewer can test the change with fabwright-state probe ${m0.id}` : "probes: not available (no test command, or no baseRef); say so in the brief"] : []),
          ...routes.map((r) => `${r.kind} review: ${routeLine({ ...r, priorAttempts: 0 })}`),
          snapshot ? `working tree recorded (${Object.keys(snapshot.files).length} changed files); fabwright-state review checks that the reviewers changed none of it` : "not a git repository: the read-only check cannot run; say so in the final report",
        ];
        out(lines.join("\n"), { round, kinds, implementedBy, taskIds, routes, testChanges, probes, snapshot: snapshot ? rel : null });
        return 0;
      }
      case "review": {
        const m0 = load(requireId());
        const report = normalizeReport(readInput(need(flags, "file")));
        // The reviewers must leave the working tree as review-start recorded it (ADR-0036).
        const snapPath = join(root, store.FABWRIGHT_DIR, "workflows", m0.id, "reviews", `snapshot-${report?.attempt}.json`);
        if (Number.isInteger(report?.attempt) && existsSync(snapPath)) {
          const changed = V.snapshotChanges(store.readJson(snapPath), V.treeSnapshot(root));
          if (changed.length) {
            throw new S.StateError(`the working tree changed after review-start, so this review is discarded: ${changed.slice(0, 20).join(", ")}${changed.length > 20 ? ` and ${changed.length - 20} more` : ""}. Record a high issue (source "orchestrator: reviewer modified files"), tell the user what changed without reverting it, then run review-start again and re-run that reviewer once with a reminder that it is read-only`);
          }
        }
        const errors = checkReviewReport(report, { criterionIds: criterionIds(m0.tasks), taskIds: m0.tasks.map((t) => t.id), unchanged: unchangedCases(m0.tasks) });
        if (!errors.length) errors.push(...S.reviewIndependenceErrors(m0, report));
        if (errors.length) throw new S.StateError("review report rejected", errors);
        const rel = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/reviews/${report.attempt}-${report.kind}.json`;
        const entry = { attempt: report.attempt, kind: report.kind, reviewer: report.reviewer, outcome: report.outcome, independent: report.independence.independent, report: rel };
        const polish = S.polishableFindings(m0, report, config);
        if (polish.length) entry.polish = polish;
        const m = S.addReview(m0, entry);
        store.writeJsonAtomic(join(root, rel), report);
        save(m);
        const decision = S.reviewDecision(m, config);
        out(`${report.kind} review attempt ${report.attempt}: ${report.outcome}\ndecision: ${decision.action} — ${decision.detail}`, { path: rel, decision });
        return 0;
      }
      case "verification": {
        const m0 = load(requireId());
        const run = readInput(need(flags, "file"));
        const errors = schemas().validate(schemaId("verification-run"), run);
        if (errors.length) throw new S.StateError("verifier run rejected", errors);
        const missing = [run.note, ...run.outcomes.flatMap((o) => o.evidence ?? [])].filter((p) => !existsSync(join(root, p)));
        if (missing.length) throw new S.StateError("verifier run rejected", missing.map((p) => ({ path: "$", message: `${p}: no such file` })));
        const m = save(S.addVerification(m0, run));
        const rec = m.verification.at(-1);
        const early = S.outputKindsSinceIntegrating(m0);
        if (early.length) stderr.write(`warning: ${early.join(" and ")} ran before ${rec.id} in integrating; if the app at verification.baseUrl is served from this checkout, that replaced the dev server's output (404 for scripts, a page that never hydrates). Run them after the verifier.\n`);
        const counts = ["observed", "not_observed", "not_verifiable"].map((s) => `${rec.outcomes.filter((o) => o.status === s).length} ${s}`).join(", ");
        const issues = rec.outcomes.filter((o) => o.issue).map((o) => o.issue);
        const next = S.nextAction(m, config);
        out(`recorded ${rec.id}: ${rec.status} (${counts})${issues.length ? `; opened ${issues.join(", ")}` : ""}\nnext: ${next.action} — ${next.detail}`, { run: rec, next });
        return 0;
      }
      case "run-validation": {
        let m = load(requireId());
        const userApproved = flags["user-approved"] === true;
        // A workflow created before ADR-0026 has no recorded commands: record the current ones now, as the orchestrator used them before.
        if (!m.validationCommands) {
          m = update(m.id, (f) => S.setValidationCommands(f, V.snapshotCommands(config), config.validation.env ?? {}));
          stderr.write("note: this workflow started before run-validation; it now records the current validation.commands and runs only those\n");
        }
        const drift = V.commandDrift(m.validationCommands, config, m.validationEnv);
        if (drift.length) {
          if (!userApproved) throw new S.StateError(`validation.commands or validation.env changed since the workflow started (${drift.join(", ")}); run-validation runs only what was recorded then. If the user made this change, repeat with --user-approved to adopt the current configuration`);
          m = update(m.id, (f) => S.setValidationCommands(f, V.snapshotCommands(config), config.validation.env ?? {}));
        }
        const commands = m.validationCommands;
        // Which kinds: an explicit list, or a set from the config, in the verifier's order (ADR-0023 amendment).
        let kinds;
        let waiting = [];
        if (typeof flags.kinds === "string") kinds = flags.kinds.split(",").map((k) => k.trim()).filter(Boolean);
        else if (flags.set === "preReview") kinds = [...(config.validation.preReview ?? [])];
        else if (flags.set === "final") {
          const vs = S.verificationStatus(m, config);
          const order = S.finalValidationOrder(config, vs.required);
          kinds = vs.required && !vs.current ? order.beforeVerifier : [...order.beforeVerifier, ...order.afterVerifier];
          if (vs.required && !vs.current) waiting = order.afterVerifier;
        } else throw new UsageError("run-validation needs --set preReview|final or --kinds K,K");
        const known = new Set(["format", "lint", "typecheck", "test", "build", "e2e", "security"]);
        const unknown = kinds.filter((k) => !known.has(k));
        if (unknown.length) throw new UsageError(`unknown validation kind(s) ${unknown.join(", ")}`);
        // The andon rules apply here too: these commands do not pass through the Bash hook.
        for (const k of kinds) {
          const verdict = commands[k] ? guardCommand(commands[k], config, { root }) : null;
          if (verdict) throw new S.StateError(`validation.commands.${k} is denied by the Fabwright andon (${verdict.reason}); run-validation will not run it`);
        }
        requireApprovedCommands(m.validationCommands, m.validationEnv, userApproved);
        if (flags.artifact && !kinds.includes("e2e")) throw new UsageError("--artifact records e2e evidence; this run has no e2e kind");
        const envOf = (kind) => m.validationEnv?.[kind] ?? {};
        const tree0 = V.treeFingerprint(root);
        const plan = V.planValidationRun({ kinds, commands, latest: V.latestByKind(m.validation), treeHash: (kind) => V.kindHash(tree0, envOf(kind)) });
        const lines = [];
        const results = [];
        for (const step of plan) {
          if (step.action === "not_configured") {
            const last = V.latestByKind(m.validation)[step.kind];
            if (!(last && last.status === "skipped" && last.command === `${step.kind}: not configured`)) {
              m = update(m.id, (f) => S.addValidation(f, { kind: step.kind, command: `${step.kind}: not configured`, status: "skipped" }));
            }
            lines.push(`${step.kind}: skipped (not configured)`);
            results.push({ kind: step.kind, status: "skipped" });
            continue;
          }
          if (step.action === "reuse") {
            lines.push(`${step.kind}: passed on this same working tree at ${step.at}; not run again`);
            results.push({ kind: step.kind, status: "passed", reused: true });
            continue;
          }
          const before = V.treeFingerprint(root);
          const startedAt = Date.now() - 1000;
          // Placeholder variables the user declared for this kind (validation.env), never read from .env files.
          const env = envOf(step.kind);
          const r = V.runShell(step.command, { root, timeoutSeconds: config.validation.timeoutSeconds ?? 600, env });
          const after = V.treeFingerprint(root);
          const status = r.exitCode === 0 && !r.timedOut ? "passed" : "failed";
          const log = `${store.FABWRIGHT_DIR}/workflows/${m.id}/validation/${step.kind}-${m.validation.length + 1}.log`;
          store.writeTextAtomic(join(root, log), `$ ${step.command}\n${r.output}\n`);
          const secs = Math.round(r.durationMs / 1000);
          const withEnv = Object.keys(env).length ? ` with validation.env (${Object.keys(env).join(", ")})` : "";
          const summary = `${r.timedOut ? `timed out after ${config.validation.timeoutSeconds ?? 600}s` : `exit ${r.exitCode} in ${secs}s`}${withEnv}`;
          const result = { kind: step.kind, command: step.command, status, exitCode: r.exitCode, summary, durationMs: r.durationMs, log };
          // A command that changed the working tree did not run on the tree that is there now: never reuse it.
          if (before && before === after) result.treeHash = V.kindHash(after, env);
          // Evidence exists only once the suite ran: the paths given, and the usual report folders it wrote.
          if (step.kind === "e2e") {
            const found = V.freshEvidence(root, startedAt).filter((p) => !isProtected(p, config));
            const given = flags.artifact ? evidencePaths(root, flags.artifact, config) : [];
            const all = [...new Set([...given, ...found])];
            if (all.length) result.artifacts = all;
          }
          // Does it only repeat what baseRef already had? Then it is an open issue, not a question to the user (ADR-0040).
          const old = status === "failed" && STATIC_KINDS.has(step.kind) && m.baseRef && before === after
            && failedBefore({ root, baseRef: m.baseRef, command: step.command, current: r, timeoutSeconds: config.validation.timeoutSeconds ?? 600, env });
          m = update(m.id, (f) => (old ? S.addOldFailure(f, result) : S.addValidation(f, result)));
          const issue = old ? m.issues.find((i) => i.source === `run-validation ${step.kind}` && i.status !== "resolved") : null;
          const changed = before !== after ? "; it changed files in the working tree" : "";
          const evidence = result.artifacts ? `; evidence to cite: ${result.artifacts.join(", ")}` : "";
          lines.push(`${step.kind}: ${status} (${summary})${old ? `; it failed the same way before this workflow, so it does not block completion: ${issue.id}, name it in the final report` : ""}${changed}${evidence}; log ${log}${status === "failed" ? `\n  last lines:\n${V.tail(r.output).replace(/^/gm, "    ")}` : ""}`);
          results.push({ kind: step.kind, status, exitCode: r.exitCode, log, changedTree: before !== after, ...(old ? { predates: true, issue: issue.id } : {}) });
        }
        if (waiting.length) lines.push(`${waiting.join(", ")}: not run yet; they run after the verifier`);
        const testChanges = flags.set === "final" ? existingTestChanges(root, m.baseRef) ?? [] : [];
        const testLine = testChangesLine(testChanges);
        if (testLine) lines.push(`${testLine}; the final report must explain each one`);
        const nextV = S.nextAction(m, config);
        out(`${lines.join("\n")}\nnext: ${nextV.action} — ${nextV.detail}`, { results, waiting, testChanges, next: nextV });
        return 0;
      }
      case "red-check": {
        const m0 = load(requireId());
        if (!m0.baseRef) throw new S.StateError("the workflow has no baseRef to compare with");
        const command = (m0.validationCommands ?? V.snapshotCommands(config)).test;
        if (!command) throw new S.StateError("no test command recorded for this workflow (validation.commands.test); red-check needs one");
        const verdict0 = guardCommand(command, config, { root });
        if (verdict0) throw new S.StateError(`validation.commands.test is denied by the Fabwright andon (${verdict0.reason})`);
        requireApprovedCommands(m0.validationCommands ?? V.snapshotCommands(config), m0.validationEnv, flags["user-approved"] === true);
        const tests = testPaths(flags, args.slice(1)).map((p) => store.repoRelative(root, p));
        for (const p of tests) {
          if (isProtected(p, config)) throw new UsageError(`--tests ${p}: matches security.protectedPaths`);
          if (!existsSync(join(root, p))) throw new UsageError(`--tests ${p}: no such file`);
        }
        const taskId = typeof flags.task === "string" ? flags.task : null;
        if (taskId && !m0.tasks.some((t) => t.id === taskId)) throw new S.StateError(`unknown task ${taskId}`);
        const { r, log, result } = runRedCheck(m0, tests, command, taskId);
        const m = update(m0.id, (f) => S.addValidation(f, result));
        const shown = r.verdict.status === "passed" ? r.red.output : r.verdict.status === "failed" && r.red.exitCode === 0 ? "" : r.verdict.status === "not_run" ? r.control.output : r.red.output;
        const nextC = S.nextAction(m, config);
        out(`regression: ${r.verdict.status}: ${r.verdict.summary}; log ${log}${shown ? `\n  last lines:\n${V.tail(shown).replace(/^/gm, "    ")}` : ""}\nnext: ${nextC.action} — ${nextC.detail}`, { result, restored: r.restored, linked: r.linked, next: nextC });
        return 0;
      }
      case "probe": {
        const m0 = load(requireId());
        if (m0.status !== "reviewing") throw new S.StateError(`probe is for reviewers, while the workflow is reviewing (now ${m0.status})`);
        if (!m0.baseRef) throw new S.StateError("the workflow has no baseRef to copy");
        const commands = m0.validationCommands ?? V.snapshotCommands(config);
        if (!commands.test) throw new S.StateError("no test command recorded for this workflow (validation.commands.test); review by reading");
        const denied = guardCommand(commands.test, config, { root });
        if (denied) throw new S.StateError(`validation.commands.test is denied by the Fabwright andon (${denied.reason})`);
        // A reviewer never speaks for the user: --user-approved is not read here.
        requireApprovedCommands(commands, m0.validationEnv, false);
        const probesDir = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/probes`;
        const files = {};
        for (const raw of testPaths(flags, args.slice(1))) {
          const p = store.repoRelative(root, raw);
          const parts = p.split("/");
          if (p.startsWith(`${store.FABWRIGHT_DIR}/`)) throw new UsageError(`--tests ${p}: give the test's path in the repository, without ${probesDir}/ and .probe`);
          if (parts.some((x) => DEPENDENCY_DIRS.includes(x) || x === ".git")) throw new UsageError(`--tests ${p}: a probe never goes in a dependency folder`);
          if (isProtected(p, config)) throw new UsageError(`--tests ${p}: matches security.protectedPaths`);
          if (existsSync(join(root, p))) throw new UsageError(`--tests ${p}: the repository already has this file; give the probe a new name`);
          const src = join(root, probesDir, `${p}.probe`);
          if (!existsSync(src)) throw new UsageError(`--tests ${p}: write the test to ${probesDir}/${p}.probe first`);
          files[p] = readFileSync(src, "utf8");
        }
        const r = probe({ root, baseRef: m0.baseRef, files, command: commands.test, timeoutSeconds: config.validation.timeoutSeconds ?? 600, isProtected: (p) => isProtected(p, config) });
        const abs = join(root, probesDir);
        const n = readdirSync(abs).filter((f) => /^probe-\d+\.log$/.test(f)).length + 1;
        const log = `${probesDir}/probe-${n}.log`;
        const ran = (title, x) => `## ${title}: exit ${x.exitCode}${x.timedOut ? " (timed out)" : ""}\n${x.output}\n`;
        store.writeTextAtomic(join(root, log), `$ ${r.command}\n${r.verdict.status}: ${r.verdict.summary}\n\n${Object.entries(files).map(([p, s]) => `## ${p}\n${s}\n`).join("\n")}\n${ran("With the change", r.current)}${r.base ? `\n${ran("Without the change", r.base)}` : ""}`);
        const last = (title, x) => `\n  ${title}, last lines:\n${V.tail(x.output).replace(/^/gm, "    ")}`;
        out(`probe: ${r.verdict.status}: ${r.verdict.summary}; log ${log}${last("with the change", r.current)}${r.base ? last("without the change", r.base) : ""}`, { ...r.verdict, command: r.command, log });
        return 0;
      }
      case "validation": {
        const kind = need(flags, "kind");
        const status = need(flags, "status");
        let command = typeof flags.command === "string" ? flags.command.trim() : "";
        if (["null", "none", "undefined", "-"].includes(command.toLowerCase())) {
          throw new UsageError(`--command "${command}" is not a command; omit --command for an unconfigured kind`);
        }
        if (!command) {
          if (status !== "skipped") throw new UsageError("missing --command (only --status skipped may omit it)");
          command = `${kind}: not configured`;
        }
        const result = { kind, command, status };
        if (flags.exit !== undefined) result.exitCode = Number(flags.exit);
        if (flags.summary) result.summary = flags.summary;
        if (flags.artifact) {
          if (status !== "passed" && status !== "failed") throw new UsageError("--artifact needs --status passed or failed: a check that did not run has no evidence");
          result.artifacts = evidencePaths(root, flags.artifact, config);
        }
        const m = save(S.addValidation(load(requireId()), result));
        out(`recorded ${result.kind}: ${result.status}`, m.validation.at(-1));
        return 0;
      }
      case "provider": {
        const which = args[1];
        if (which !== "discovery" && which !== "specification") throw new UsageError("provider must be discovery or specification");
        const value = {};
        for (const k of ["requested", "used", "status", "version", "evidence", "note"]) {
          if (typeof flags[k] === "string") value[k] = flags[k] === "null" ? null : flags[k];
        }
        // "requested" is what the configuration asks for, read now: a value the
        // model carried over from an earlier `providers` call can be stale.
        const m0p = load(requireId());
        const configured = config[which].provider;
        let requestedNote = "";
        if (value.requested !== undefined || m0p.providers[which].requested == null) {
          if (value.requested !== undefined && value.requested !== configured) {
            requestedNote = ` (--requested ${value.requested} ignored: .fabwright/config.json sets ${which}.provider to ${configured})`;
          }
          value.requested = configured;
        }
        const merged = { ...m0p.providers[which], ...value };
        if (merged.status === "completed" && merged.used && !merged.evidence) {
          throw new S.StateError(`recording ${which} provider "${merged.used}" as completed requires --evidence (what shows it actually ran)`);
        }
        const m = save(S.setProvider(m0p, which, value));
        out(`${which}: ${JSON.stringify(m.providers[which])}${requestedNote}`, m.providers[which]);
        return 0;
      }
      case "artifact": {
        const [, kind, path] = args;
        if (!kind || !path) throw new UsageError("usage: artifact ID KIND PATH");
        const m = save(S.setArtifact(load(requireId()), kind, store.repoRelative(root, path)));
        out(`${kind}: ${JSON.stringify(m.artifacts[kind])}`, m.artifacts);
        return 0;
      }
      case "fetch-design-image": {
        const m0 = load(requireId());
        const design = checkDesignId(args[1]);
        const slug = nodeSlug(need(flags, "node"));
        const hasUrl = flags.url !== undefined, hasImage = flags.image !== undefined;
        if (hasUrl === hasImage) throw new UsageError("give exactly one of --url (a Figma render URL) or --image (a render Claude Code saved in tool-results/)");
        const store1 = ({ bytes, type }) => {
          const rel = `${store.FABWRIGHT_DIR}/workflows/${m0.id}/design/${design}-${slug}.${type}`;
          writeBytesAtomic(join(root, rel), bytes);
          update(m0.id, (f) => S.setArtifact(f, "design", rel));
          out(`stored ${rel} (${bytes.length} bytes)`, { path: rel, bytes: bytes.length, type });
          return 0;
        };
        if (hasImage) return store1(readSavedDesignImage(need(flags, "image")));
        return fetchDesignImage(need(flags, "url")).then(store1, (e) => handleError(e, flags, stdout, stderr));
      }
      case "issue": {
        const issue = { severity: need(flags, "severity"), description: need(flags, "description"), source: need(flags, "source") };
        if (flags.task) issue.taskId = flags.task;
        const m = save(S.addIssue(load(requireId()), issue));
        out(`recorded ${m.issues.at(-1).id}`, m.issues.at(-1));
        return 0;
      }
      case "issue-status": {
        const issueId = args[1];
        if (!issueId) throw new UsageError("missing issue ID");
        const resolution = flags.resolution === true ? undefined : flags.resolution;
        const m = save(S.setIssueStatus(load(requireId()), issueId, need(flags, "status"), resolution));
        const i = m.issues.find((x) => x.id === issueId);
        out(`${issueId} ${i.status}`, i);
        return 0;
      }
      case "issues": {
        const ids = [...store.listWorkflowIds(root), ...store.listArchivedIds(root)];
        const { workflows } = store.loadAll(root, ids);
        const rows = [];
        for (const w of workflows) {
          for (const i of w.issues) {
            const pending = i.status === "open" || i.status === "escalated";
            if (!pending && flags.all !== true) continue;
            const where = i.followUp ? (pending ? ` → being fixed in ${i.followUp}` : ` → ${i.resolution}`) : i.resolution ? ` → ${i.resolution}` : "";
            rows.push({ workflow: w.id, archived: store.isArchived(root, w.id), ...i, line: `${w.id} ${i.id} ${i.severity} ${i.status}: ${i.description}${where}` });
          }
        }
        out(rows.map((r) => r.line).join("\n") || (flags.all ? "no issues" : "no unresolved issues"), rows.map(({ line, ...r }) => r));
        return 0;
      }
      case "ref": {
        const m0 = load(requireId());
        const value = args[1];
        if (value === undefined && !flags.clear) {
          out(m0.ref ?? "no ref", { id: m0.id, ref: m0.ref ?? null });
          return 0;
        }
        if (value !== undefined && flags.clear) throw new UsageError("usage: ref ID [R | --clear]");
        const m = save(S.setRef(m0, flags.clear ? null : value));
        out(m.ref ? `${m.id}: ref ${m.ref}` : `${m.id}: ref cleared`, { id: m.id, ref: m.ref ?? null });
        return 0;
      }
      case "deliver": {
        const m0 = load(requireId());
        const inputRel = `${D.deliveryDir(m0)}/input.json`;
        const inputPath = join(root, inputRel);
        if (flags.reset && existsSync(inputPath)) rmSync(inputPath);
        let input = existsSync(inputPath) ? store.readJson(inputPath) : {};
        const include = (flags.include ?? []).map((p) => {
          if (p === true) throw new UsageError("--include needs a path");
          return p;
        });
        const byPolicy = flags["by-policy"] !== undefined;
        if (byPolicy && flags.approve !== undefined) throw new UsageError("use either --approve or --by-policy");
        const approved = byPolicy ? flags["by-policy"] : flags.approve;
        if (approved !== undefined && (flags.file || include.length || flags.reset)) throw new UsageError("--approve and --by-policy run the plan as shown; change --file or --include in a planning call first");
        if (flags.file || include.length) {
          const next = { ...input, ...(flags.file ? readInput(flags.file) : {}) };
          if (include.length) next.include = include;
          const errors = D.inputErrors(next);
          if (errors.length) throw new S.StateError("delivery input rejected", errors.map((message) => ({ path: "$", message })));
          input = next;
          store.writeJsonAtomic(inputPath, input);
        }
        const plan = D.planDelivery({ root, m: m0, config, input });
        if (approved === undefined) {
          out(D.formatPlan(plan, m0), plan);
          return plan.problems.length ? 1 : 0;
        }
        if (approved === true) throw new UsageError(`${byPolicy ? "--by-policy" : "--approve"} needs the plan's hash`);
        if (plan.problems.length) {
          out(D.formatPlan(plan, m0), plan);
          return 1;
        }
        if (approved !== plan.hash) {
          stderr.write(`refused: the plan changed since it was approved (approved ${approved}, now ${plan.hash}). Show the user the new plan below and ask again.\n`);
          out(D.formatPlan(plan, m0), plan);
          return 1;
        }
        if (!plan.steps.length) {
          out(`${m0.id} is already delivered`, { delivery: m0.delivery ?? null });
          return 0;
        }
        if (byPolicy) {
          const errors = [...(autonomyEnabled(root) ? [] : ["autonomy is not enabled in this checkout"]), ...deliveryPolicyErrors(m0, plan, input)];
          if (errors.length) throw new S.StateError(`the policy does not cover this delivery: ${errors.join("; ")}. The user decides: show them the plan`);
        }
        const write = (rel, text) => store.writeTextAtomic(join(root, rel), text);
        let latest = m0;
        const record = (patch) => (latest = update(m0.id, (f) => S.recordDelivery(f, patch)));
        const finish = () => {
          try {
            const rel = latest.artifacts.finalReport;
            write(rel, D.withDeliverySection(readFileSync(join(root, rel), "utf8"), latest.delivery));
          } catch (e) {
            stderr.write(`warning: could not add the Delivery section to the final report: ${e.message}\n`);
          }
        };
        try {
          D.executeDelivery({ root, m: m0, plan, record, write, approvedBy: byPolicy ? "policy" : "user" });
        } catch (e) {
          if (latest.delivery) finish();
          throw e;
        }
        finish();
        const d = latest.delivery;
        const lines = [`${m0.id} delivered: branch ${d.branch}${d.commit ? `, commit ${d.commit.slice(0, 12)}` : ""}${d.pushed ? `, pushed to ${d.remote}` : ""}`];
        if (d.pullRequest?.url) lines.push(`pull request: ${d.pullRequest.url}`);
        else if (d.pullRequest?.provider === "none") lines.push(`no pull request opened; title: ${plan.pullRequest.title}`, `body: ${D.deliveryDir(m0)}/pr-body.md`);
        out(lines.join("\n"), { delivery: d });
        return 0;
      }
      case "follows": {
        const drop = flags.drop;
        if (!drop || drop === true) throw new UsageError("usage: follows ID --drop WF:I1,I2");
        const ref = S.parseFollowRef(drop);
        const m = save(S.dropFollowsUp(load(requireId()), ref.workflow, ref.issues));
        let note = "";
        try {
          const { manifest, changed } = S.unlinkFollowUp(store.loadManifest(root, ref.workflow), ref.issues, m.id);
          if (changed.length) save(manifest);
          note = changed.length ? `; ${ref.workflow} ${changed.join(", ")} open again` : "";
        } catch (e) {
          stderr.write(`warning: could not update ${ref.workflow}: ${e.message}\n`);
        }
        out(`${m.id} no longer follows up ${ref.workflow} ${ref.issues.join(", ")}${note}`, { followsUp: m.followsUp ?? [] });
        return 0;
      }
      case "archive": {
        const all = flags.all === true;
        if (all === (args.length > 0)) throw new UsageError("usage: archive (ID... | --all) [--dry-run] [--user-approved]");
        const userApproved = flags["user-approved"] === true;
        const dryRun = flags["dry-run"] === true;
        const candidates = all ? store.loadAll(root).workflows.filter((w) => S.ARCHIVABLE.has(w.status)) : args.map((wid) => {
          if (store.isArchived(root, wid)) throw new S.StateError(`${wid} is already archived`);
          return store.loadManifest(root, wid);
        });
        const done = [], refused = [];
        for (const w of candidates) {
          const reasons = S.archiveCheck(w, { userApproved });
          if (reasons.length) { refused.push({ id: w.id, reasons }); continue; }
          if (!dryRun) store.archiveWorkflow(root, w.id);
          done.push(w.id);
        }
        const verb = dryRun ? "would archive" : "archived";
        const lines = [
          ...done.map((wid) => `${verb} ${wid}`),
          ...refused.map((r) => `${all ? "skipped" : "refused"} ${r.id}: ${r.reasons.join("; ")}`),
        ];
        if (!candidates.length) lines.push("no completed or cancelled workflows to archive");
        out(lines.join("\n"), { archived: dryRun ? [] : done, wouldArchive: dryRun ? done : [], refused });
        return !all && refused.length ? 1 : 0;
      }
      case "restore": {
        store.restoreWorkflow(root, requireId());
        out(`restored ${id}`, { id });
        return 0;
      }
      case "delete": {
        if (!args.length) throw new UsageError("usage: delete ID... --user-approved");
        if (flags["user-approved"] !== true) throw new S.StateError("deleting a workflow is permanent and needs the user's approval (--user-approved); archive keeps it instead");
        // Check them all before deleting any.
        const targets = args.map((wid) => {
          const w = store.loadManifest(root, wid);
          const reasons = S.archiveCheck(w, { userApproved: true });
          if (reasons.length) throw new S.StateError(`cannot delete ${wid}: ${reasons.join("; ")}`);
          return wid;
        });
        for (const wid of targets) store.deleteWorkflow(root, wid);
        out(targets.map((wid) => `deleted ${wid}`).join("\n"), { deleted: targets });
        return 0;
      }
      default:
        throw new UsageError(`unknown command ${command}`);
    }
  } catch (e) {
    return handleError(e, flags, stdout, stderr);
  }
}

function handleError(e, flags, stdout, stderr) {
  if (e instanceof UsageError) {
    stderr.write(`usage error: ${e.message}\n\n${USAGE}\n`);
    return 2;
  }
  if (e instanceof S.StateError || e instanceof ClassificationError || e instanceof D.DeliveryError) {
    const detail = e.errors?.length ? `\n${formatErrors(e.errors)}` : "";
    if (flags.json) stdout.write(`${JSON.stringify({ error: e.message, errors: e.errors ?? [] }, null, 2)}\n`);
    else stderr.write(`rejected: ${e.message}${detail}\n`);
    return 1;
  }
  throw e;
}

/**
 * Normalise evidence paths given to `validation --artifact` to
 * repository-relative POSIX form. Each must exist inside the repository and
 * stay clear of security.protectedPaths. Files are recorded, never read.
 */
/** Agent, model alias and effort for a role in a mode; one level more after prior attempts, except for a re-check. */
function routeFor(config, role, mode, priorAttempts = 0, task = null) {
  const r = config.roles[role];
  if (!r) throw new S.StateError(`unknown role ${role}`);
  if (r.enabled === false) throw new S.StateError(`role ${role} is disabled in config`);
  const model = resolveModel(config, role);
  const baseEffort = resolveEffort(config, role, mode);
  const recheck = task?.recheck === true;
  const effort = resolveEffort(config, role, mode, { priorAttempts, recheck });
  return { role, agent: r.agent, kind: r.kind, model, mode, effort, baseEffort, priorAttempts, ...(recheck && { recheckOf: task.reopenedBy }) };
}

// Left out of the compact view: the CLI applies them itself (classify, route).
const CONFIG_INTERNAL = new Set(["$schema", "schemaVersion", "classification", "models", "effort"]);

/**
 * The effective configuration as one `path: value` line per setting, without
 * what only the CLI uses. About a quarter of the JSON, for the orchestrator's
 * context; `config --full` and `--json` give everything.
 */
function compactConfig(config) {
  const lines = [];
  const walk = (value, path) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k);
    } else lines.push(`${path}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
  };
  for (const [k, v] of Object.entries(config)) {
    if (CONFIG_INTERNAL.has(k)) continue;
    if (k === "roles") {
      for (const [name, r] of Object.entries(v)) {
        const { agent, kind, enabled, description } = r;
        lines.push(`roles.${name}: ${kind}${enabled === false ? ", disabled" : ""}${agent !== `fabwright:${name}` ? `, agent ${agent}` : ""}${description ? ` — ${description}` : ""}`);
      }
    } else walk(v, k);
  }
  return `${lines.join("\n")}\n(fabwright-state config --full prints the whole JSON)`;
}

function routeLine(r) {
  const raised = r.effort !== r.baseEffort ? ` (raised from ${r.baseEffort}: attempt ${r.priorAttempts + 1})`
    : r.recheckOf && r.priorAttempts > 0 && r.effort ? ` (not raised: attempt ${r.priorAttempts + 1} re-checks the task after ${r.recheckOf} changed)` : "";
  return `agent ${r.agent}  model ${r.model ?? "(agent default: omit the model parameter)"}  effort ${r.effort ?? "(agent default: omit the effort parameter)"}${raised}`;
}

function evidencePaths(root, values, config) {
  const paths = [];
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) throw new UsageError("missing --artifact path");
    const rel = store.repoRelative(root, value.trim());
    if (isProtected(rel, config)) throw new UsageError(`--artifact ${rel}: matches security.protectedPaths`);
    if (!existsSync(join(root, rel))) throw new UsageError(`--artifact ${rel}: no such file or folder`);
    if (!paths.includes(rel)) paths.push(rel);
  }
  return paths;
}

function readArtifact(root, rel) {
  try {
    return readFileSync(join(root, rel), "utf8");
  } catch {
    return null;
  }
}

/** Completeness check for the workflow's spec, by provider. */
function specCheck(root, m) {
  if (!m.artifacts.spec) return { ok: false, errors: ["no spec artifact recorded"], ids: { FR: [], NFR: [], AC: [], SC: [] } };
  const spec = readArtifact(root, m.artifacts.spec);
  if (spec === null) return { ok: false, errors: [`spec file ${m.artifacts.spec} not found`], ids: { FR: [], NFR: [], AC: [], SC: [] } };
  if (m.providers.specification.used === "spec-kit") {
    const plan = m.artifacts.plan ? readArtifact(root, m.artifacts.plan) ?? "" : "";
    return checkSpecKitSpec(spec, plan);
  }
  return checkLocalSpec(spec);
}

function summaryCheck(root, m) {
  if (!m.artifacts.discoverySummary) return { ok: false, errors: ["no discoverySummary artifact recorded"] };
  const text = readArtifact(root, m.artifacts.discoverySummary);
  if (text === null) return { ok: false, errors: [`${m.artifacts.discoverySummary} not found`] };
  return checkDiscoverySummary(text);
}

function gitHead(root) {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined; // not a git repo, or no commits yet
  }
}

/** Whether `dir` is a folder in commit `ref` (false outside git or without a ref). */
function gitHasTree(root, ref, dir) {
  if (!ref) return false;
  try {
    execFileSync("git", ["cat-file", "-e", `${ref}:${dir}`], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Current branch, or undefined outside git or on a detached HEAD. */
function gitBranch(root) {
  try {
    return execFileSync("git", ["symbolic-ref", "--short", "-q", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

const PREEXISTING_MAX = 1000;


/**
 * After a workflow with followsUp completes or is cancelled, update the
 * workflows it follows up (ADR-0030): on completion their issues become
 * resolved and their final report gets a "Follow-up status" line; on
 * cancellation the issues are free for another workflow. A failure is a
 * warning: this workflow's own state is already saved.
 */
function settleFollowUps(root, m, to, stderr) {
  const notes = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const f of m.followsUp ?? []) {
    try {
      const origin = store.loadManifest(root, f.workflow);
      if (to === "cancelled") {
        const { manifest, changed } = S.unlinkFollowUp(origin, f.issues, m.id);
        if (changed.length) {
          store.saveManifest(root, manifest);
          notes.push(`${f.workflow} ${changed.join(", ")} open again (this follow-up was cancelled)`);
        }
        continue;
      }
      const { manifest, resolved, skipped } = S.resolveFollowUp(origin, f.issues, m.id);
      if (resolved.length) {
        store.saveManifest(root, manifest);
        if (origin.artifacts.finalReport) {
          const path = store.artifactPath(root, f.workflow, origin.artifacts.finalReport);
          if (existsSync(path)) {
            const lines = resolved.map((i) => `${i} resolved in ${m.id} (${today})`);
            store.writeTextAtomic(path, S.withFollowUpStatus(readFileSync(path, "utf8"), lines));
          }
        }
        notes.push(`resolved ${f.workflow} ${resolved.join(", ")}`);
      }
      if (skipped.length) notes.push(`not resolved in ${f.workflow}: ${skipped.join(", ")} (no longer open, or taken by another workflow)`);
    } catch (e) {
      stderr.write(`warning: could not update ${f.workflow} for follow-up ${m.id}: ${e.message}\n`);
    }
  }
  return notes;
}

function mostRecentActive(root) {
  const [m] = store.activeWorkflows(root);
  if (!m) throw new S.StateError("no active workflow; pass an ID");
  return m.id;
}
