// fabwright-install: repository integration for /fabwright:init.
// Exit codes: 0 ok, 1 rejected (stale plan hash, conflicts, invalid receipt), 2 usage error.

import { resolve } from "node:path";
import { findRepoRoot } from "../store.mjs";
import * as I from "../installer.mjs";
import * as V from "../verifier-setup.mjs";

const USAGE = `fabwright-install <command> [options] [--root DIR] [--json]

  inspect                       read-only survey of the repository
  plan   [choices]              show the change plan and its hash (writes nothing)
  apply  [choices] --plan-hash H  apply exactly the plan that 'plan' showed
  verify                        post-install checks (config, settings, hooks probe, receipt)
  status                        receipt entries: intact | modified | missing
  remove                        show the removal plan and its hash (writes nothing)
  remove --apply --plan-hash H  remove what Fabwright owns and the user has not modified
  migrate                       show the plan to move a pre-0.8 .factory/ to .fabwright/ (writes nothing)
  migrate --apply --plan-hash H apply exactly that migration plan
  verifier [choices]            show the plan to set up the verifier: base URL, secrets file, Playwright MCP server
  verifier --apply --plan-hash H  apply exactly that plan
  verifier --check              whether the verifier's config, secrets file and server agree (writes nothing)

Verifier choices (same for the plan and --apply):
  --base-url URL|none           where the app runs (default: the configured URL, else a detected one)
  --secret-names A,B|none       names of the test account's secrets, never the values (default: the configured ones)
  --no-server                   print the 'claude mcp' commands instead of running them

Choices (same for plan and apply):
  --components a,b,...          ${I.COMPONENTS.join(", ")}
                                default: ${I.DEFAULT_COMPONENTS.join(", ")}
  --settings local|shared       .claude/settings.local.json (default) or .claude/settings.json
  --deny                        also add the optional deny rules
  --format|--lint|--typecheck|--test|--build|--e2e|--security CMD   validation command ("none" to leave unset)
  --no-detect                   do not pre-fill validation commands from the repository`;

const KINDS = ["format", "lint", "typecheck", "test", "build", "e2e", "security"];

function parse(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { opts._.push(a); continue; }
    const key = a.slice(2);
    if (["json", "deny", "no-detect", "apply", "check", "no-server"].includes(key)) { opts[key] = true; continue; }
    if (i + 1 >= argv.length) throw new UsageError(`${a} needs a value`);
    opts[key] = argv[++i];
  }
  return opts;
}

class UsageError extends Error {}

function choices(root, opts) {
  const components = opts.components ? opts.components.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  if (opts.settings && !["local", "shared"].includes(opts.settings)) throw new UsageError("--settings must be local or shared");
  const commands = opts["no-detect"] ? {} : { ...I.detectCommands(root).commands };
  for (const k of KINDS) {
    if (opts[k] === undefined) continue;
    if (opts[k] === "none") delete commands[k];
    else commands[k] = opts[k];
  }
  return { components, settings: opts.settings ?? "local", deny: Boolean(opts.deny), commands };
}

function verifierChoices(opts) {
  const choice = {};
  if (opts["base-url"] !== undefined) choice.baseUrl = opts["base-url"] === "none" ? null : opts["base-url"];
  if (opts["secret-names"] !== undefined) choice.secretNames = opts["secret-names"] === "none" ? [] : [...new Set(opts["secret-names"].split(",").map((s) => s.trim()).filter(Boolean))];
  if (opts["no-server"]) choice.server = false;
  return choice;
}

const PLAN_TITLES = { remove: "Removal", verifier: "Verifier setup" };
const renderChecks = (checks) => checks.map((c) => `${c.ok ? "ok  " : "FAIL"} ${c.check}: ${c.detail}`);

function renderVerifier(v) {
  const server = !v.server ? "not found" : v.server.otherName ? `registered as "${v.server.name}", a name the verifier cannot use` : `registered (${v.server.scope} scope${v.server.secrets ? ", with --secrets" : ""})`;
  const url = v.baseUrl ?? (v.baseUrlCandidate ? `not set; candidate ${v.baseUrlCandidate.url} (${v.baseUrlCandidate.why})` : "not set; no candidate");
  return `Verifier: Playwright MCP server ${server}; baseUrl ${url}; secret names ${v.secretNames.join(", ") || "none"}`;
}

function renderPlan(p) {
  const lines = [`${PLAN_TITLES[p.kind] ?? "Install"} plan (hash ${p.hash})`, ""];
  if (!p.actions.length) lines.push("Nothing to do.");
  for (const a of p.actions) {
    lines.push(`- ${a.component} · ${a.path} · ${a.action}${a.conflict ? ` [conflict: ${a.conflict}]` : ""} · ${a.reason}`);
    if (a.preview) lines.push(...a.preview.split("\n").map((l) => `    | ${l}`));
  }
  return lines.join("\n");
}

const strip = (p) => ({ ...p, actions: p.actions.map(({ next, blockBody, commands, restore, ...rest }) => rest) });

export async function run(argv) {
  let opts;
  try {
    opts = parse(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\n\n${USAGE}\n`);
    return 2;
  }
  const [cmd] = opts._;
  const root = findRepoRoot(opts.root ? resolve(opts.root) : undefined);
  const out = (text, data) => process.stdout.write(`${opts.json ? JSON.stringify(data ?? text, null, 2) : text}\n`);
  try {
    switch (cmd) {
      case "inspect": {
        const r = { ...I.inspect(root), verifier: V.inspectVerifier(root) };
        const text = [
          `Repository: ${r.root}`,
          `Git: ${r.git.repository ? `branch ${r.git.branch}${r.git.dirty ? ", uncommitted changes" : ", clean"}` : "not a git repository"}`,
          `Validation command candidates: ${r.validation.evidence.length ? `\n  ${r.validation.evidence.join("\n  ")}` : "none detected"}`,
          `CLAUDE.md: ${r.claudeMd ? "present" : "absent"}; .claude/rules/: ${r.rulesDir ? "present" : "absent"}`,
          `Settings: shared ${describe(r.settings.shared)}; local ${describe(r.settings.local)}`,
          `Repo agents named like Fabwright roles: ${r.agentNameCollisions.join(", ") || "none"} (Fabwright agents are namespaced fabwright:*, so this is informational)`,
          `Spec Kit: ${r.specKit ? "present" : "absent"}; GLOSSARY.md: ${r.glossary ? "present" : "absent"}; docs/adr/: ${r.adrs ? "present" : "absent"}`,
          `Discovery format files (domain-modeling skill): ${r.discoverySkill.note}${r.discoverySkill.rule ? `; discovery-permissions would add ${r.discoverySkill.rule}` : ""}`,
          renderVerifier(r.verifier),
          `.fabwright/: ${r.fabwright.exists ? `present (config ${r.fabwright.config ? "yes" : "no"}, ${r.fabwright.workflows} workflow(s), receipt ${r.fabwright.receipt ? "yes" : "no"})` : "absent"}`,
          ...(r.legacy.exists ? [`Legacy .factory/ (pre-0.8): present; run 'fabwright-install migrate' before installing`] : []),
          `Kit version: ${r.kitVersion}`,
        ].join("\n");
        out(text, r);
        return 0;
      }
      case "plan": {
        const p = I.plan(root, choices(root, opts));
        out(renderPlan(p), strip(p));
        return 0;
      }
      case "apply": {
        if (!opts["plan-hash"]) throw new UsageError("apply needs --plan-hash from 'fabwright-install plan'");
        const p = I.plan(root, choices(root, opts));
        if (p.hash !== opts["plan-hash"]) {
          out(`Rejected: the plan changed since it was shown (now ${p.hash}). Show it again with 'fabwright-install plan' and get approval.`, { ok: false, hash: p.hash });
          return 1;
        }
        const { written } = I.apply(root, p);
        const checks = await I.verify(root);
        const skipped = p.actions.filter((a) => a.action === "skip");
        out([
          written.length ? `Written: ${written.join(", ")}` : "Nothing written.",
          ...skipped.map((a) => `Skipped: ${a.path} (${a.reason})`),
          "Checks:", ...checks.map((c) => `  ${c.ok ? "ok  " : "FAIL"} ${c.check}: ${c.detail}`),
          "Undo with: fabwright-install remove (shows a plan first).",
        ].join("\n"), { ok: checks.every((c) => c.ok), written, skipped: strip({ actions: skipped }).actions, checks });
        return checks.every((c) => c.ok) ? 0 : 1;
      }
      case "verify": {
        const checks = await I.verify(root);
        out(checks.map((c) => `${c.ok ? "ok  " : "FAIL"} ${c.check}: ${c.detail}`).join("\n"), checks);
        return checks.every((c) => c.ok) ? 0 : 1;
      }
      case "status": {
        const s = I.status(root);
        out(s.installed
          ? [`Installed with kit ${s.kitVersion} (plugin now ${s.currentKitVersion})`, ...s.entries.map((e) => `- ${e.component} · ${e.path} · ${e.state}`)].join("\n")
          : "No receipt: the repository integration is not installed.", s);
        return 0;
      }
      case "remove": {
        const p = I.removalPlan(root);
        if (!opts.apply) { out(renderPlan(p), strip(p)); return 0; }
        if (p.hash !== opts["plan-hash"]) {
          out(`Rejected: the removal plan changed since it was shown (now ${p.hash}).`, { ok: false, hash: p.hash });
          return 1;
        }
        const r = I.applyRemoval(root, p);
        out([`Removed or updated: ${r.removed.join(", ") || "nothing"}`, ...(r.kept.length ? [`Kept (modified by you): ${r.kept.join(", ")}`] : []), ".fabwright/workflows/ was left untouched."].join("\n"), r);
        return 0;
      }
      case "verifier": {
        if (opts.check) {
          const checks = V.check(root);
          out(renderChecks(checks).join("\n"), checks);
          return checks.every((c) => c.ok) ? 0 : 1;
        }
        const p = V.setupPlan(root, verifierChoices(opts));
        if (!opts.apply) { out(renderPlan(p), strip(p)); return 0; }
        if (p.hash !== opts["plan-hash"]) {
          out(`Rejected: the verifier plan changed since it was shown (now ${p.hash}).`, { ok: false, hash: p.hash });
          return 1;
        }
        const { written, error } = V.applySetup(root, p);
        const checks = V.check(root);
        const manual = p.actions.filter((a) => a.manual);
        out([
          `Done: ${written.join(", ") || "nothing to change"}`,
          ...(error ? [`FAILED: ${error}`] : []),
          ...manual.map((a) => `Left for you: ${a.path} (${a.reason}):\n${a.preview}`),
          "Checks:", ...renderChecks(checks).map((l) => `  ${l}`),
          `Next: replace any ${V.PLACEHOLDER} value in your own editor, not in the conversation, then restart Claude Code. Check again with: fabwright-install verifier --check`,
        ].join("\n"), { ok: !error, written, error, manual: strip({ actions: manual }).actions, checks });
        return error ? 1 : 0;
      }
      case "migrate": {
        const p = I.migrationPlan(root);
        if (!p.needed) { out("Nothing to migrate: no legacy .factory/ directory.", { ok: true, needed: false }); return 0; }
        if (p.blocked) { out(`Rejected: ${p.blocked}`, { ok: false, error: p.blocked }); return 1; }
        const reinstall = `Then re-install: --components ${p.reinstall.components.join(",") || "(none)"} --settings ${p.reinstall.settings}`;
        if (!opts.apply) {
          out(`${renderPlan({ ...p, kind: "migrate" }).replace(/^Install plan/, "Migration plan")}\n\n${reinstall}`, p);
          return 0;
        }
        if (p.hash !== opts["plan-hash"]) {
          out(`Rejected: the migration plan changed since it was shown (now ${p.hash}).`, { ok: false, hash: p.hash });
          return 1;
        }
        const r = I.applyMigration(root, p);
        out([`Moved .factory/ to .fabwright/.`, `Legacy pieces removed: ${r.migrated.join(", ") || "none"}`, reinstall].join("\n"), { ok: true, ...r });
        return 0;
      }
      case undefined:
      case "help":
        process.stdout.write(`${USAGE}\n`);
        return cmd ? 0 : 2;
      default:
        throw new UsageError(`unknown command "${cmd}"`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`${e.message}\n\n${USAGE}\n`);
      return 2;
    }
    if (e instanceof I.InstallError) {
      out(`Rejected: ${e.message}`, { ok: false, error: e.message });
      return 1;
    }
    throw e;
  }
}

function describe(s) {
  if (!s.exists) return "absent";
  return s.error ? `INVALID (${s.error})` : "present";
}
