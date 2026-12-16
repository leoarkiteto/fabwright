import { test, beforeEach, afterEach, after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as I from "../plugins/fabwright/lib/installer.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let repo, installed;
const w = (rel, text) => { mkdirSync(join(repo, rel, ".."), { recursive: true }); writeFileSync(join(repo, rel), text); };
const r = (rel) => readFileSync(join(repo, rel), "utf8");
const has = (rel) => existsSync(join(repo, rel));
const ALL = { components: ["config", "gitignore-block", "settings-permissions", "rules", "claude-md-block"], deny: true };
const install = (opts) => I.apply(repo, I.plan(repo, opts));

before(() => {
  installed = mkdtempSync(join(tmpdir(), "fabwright-install-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true });
});
after(() => rmSync(installed, { recursive: true, force: true }));
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "fabwright-install-repo-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

test("detects validation command candidates per ecosystem", () => {
  w("package.json", JSON.stringify({ scripts: { test: "vitest", lint: "eslint .", "type-check": "tsc", build: "vite build" } }));
  w("pnpm-lock.yaml", "");
  assert.deepEqual(I.detectCommands(repo).commands, { test: "pnpm test", lint: "pnpm run lint", typecheck: "pnpm run type-check", build: "pnpm run build" });
  w("package.json", JSON.stringify({ scripts: { test: "vitest", security: "npm audit --audit-level=high && gitleaks detect" } }));
  assert.equal(I.detectCommands(repo).commands.security, "pnpm run security", "a security script is proposed, never invented");
  rmSync(join(repo, "package.json"));
  w("go.mod", "module x");
  assert.equal(I.detectCommands(repo).commands.test, "go test ./...");
  w("Makefile", "test:\n\tgo test ./...\nlint:\n\tgolangci-lint run\n");
  assert.equal(I.detectCommands(repo).commands.lint, "make lint", "an explicit Makefile target wins over ecosystem defaults");
});

test("inspect is read-only and reports the essentials", () => {
  w(".claude/settings.json", "{ not json");
  w(".claude/agents/backend-worker.md", "---\nname: backend-worker\n---\n");
  const before = execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" });
  const info = I.inspect(repo);
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }), before);
  assert.ok(info.settings.shared.error);
  assert.deepEqual(info.agentNameCollisions, ["backend-worker"]);
  assert.equal(info.fabwright.exists, false);
});

test("plan writes nothing; default components; apply writes, records and verifies", async () => {
  w("package.json", JSON.stringify({ scripts: { test: "node --test" } }));
  const p = I.plan(repo, { commands: I.detectCommands(repo).commands });
  assert.deepEqual(p.actions.map((a) => a.component), I.DEFAULT_COMPONENTS);
  assert.ok(!has(".fabwright"));
  assert.match(p.hash, /^[a-f0-9]{12}$/);

  I.apply(repo, p);
  assert.deepEqual(JSON.parse(r(".fabwright/config.json")), { schemaVersion: 1, validation: { commands: { test: "npm test" } } });
  assert.match(r(".gitignore"), /# fabwright:begin v1\n\.fabwright\/workflows\/\n\.fabwright\/playwright-mcp\/\n# fabwright:end\n/);
  const settings = JSON.parse(r(".claude/settings.local.json"));
  assert.deepEqual(settings.permissions.allow, I.ALLOW_RULES);
  assert.deepEqual(settings.permissions.ask, ["Bash(fabwright-state deliver *--approve*)", "Bash(fabwright-state *--user-approved*)"], "a delivery and a claimed approval prompt despite the allow rule (ADR-0033, ADR-0034)");
  assert.equal(settings.permissions.deny, undefined, "deny rules are opt-in");
  const receipt = JSON.parse(r(".fabwright/install.json"));
  assert.equal(receipt.kitVersion, I.kitVersion());
  assert.deepEqual(receipt.entries.map((e) => e.ownership), ["file", "block", "entries"]);
  const checks = await I.verify(repo);
  assert.ok(checks.every((c) => c.ok), JSON.stringify(checks));
});

test("existing user files are extended, never overwritten or reformatted beyond the edit", () => {
  w(".gitignore", "node_modules/\n.env");
  w("CLAUDE.md", "# My project\n\nHouse rules.\n");
  w(".claude/settings.json", '{\n    "model": "opus",\n    "permissions": { "allow": ["Bash(npm test)"], "deny": ["Edit(/.fabwright/**)"] }\n}\n');
  const p = I.plan(repo, { ...ALL, settings: "shared" });
  const s = p.actions.find((a) => a.component === "settings-permissions");
  assert.match(s.reason, /deny rules Edit\(\/\.fabwright\/\*\*\) still win/);
  I.apply(repo, p);
  assert.ok(r(".gitignore").startsWith("node_modules/\n.env\n\n# fabwright:begin v1\n"));
  assert.ok(r("CLAUDE.md").startsWith("# My project\n\nHouse rules.\n\n<!-- fabwright:begin v1 -->\n## Fabwright"));
  const settings = JSON.parse(r(".claude/settings.json"));
  assert.equal(settings.model, "opus");
  assert.deepEqual(settings.permissions.allow, ["Bash(npm test)", ...I.ALLOW_RULES]);
  assert.ok(r(".claude/settings.json").includes('\n    "model"'), "keeps the file's indentation");
  assert.ok(!has(".claude/settings.local.json"));
});

test("conflicts default to skip: unowned files, malformed settings, stray markers", () => {
  w(".fabwright/config.json", '{"schemaVersion":1}');
  w(".claude/settings.local.json", "{ broken");
  w("CLAUDE.md", "<!-- fabwright:begin v1 -->\nno end marker\n");
  const p = I.plan(repo, ALL);
  const by = Object.fromEntries(p.actions.map((a) => [a.component, a]));
  assert.equal(by.config.conflict, "exists-unowned");
  assert.equal(by["settings-permissions"].conflict, "malformed-settings");
  assert.equal(by["claude-md-block"].conflict, "malformed-block");
  assert.equal(by.rules.action, "create");
  I.apply(repo, p);
  assert.equal(r(".fabwright/config.json"), '{"schemaVersion":1}');
  assert.equal(r(".claude/settings.local.json"), "{ broken");
  assert.equal(JSON.parse(r(".fabwright/install.json")).entries.length, 2, "only rules + gitignore recorded");
});

test("re-running is idempotent; user edits are detected and preserved", () => {
  install(ALL);
  const again = I.plan(repo, ALL);
  assert.ok(again.actions.every((a) => a.action === "skip" && !a.conflict), JSON.stringify(again.actions));

  w(".claude/rules/fabwright-workflow.md", "my own version\n");
  w(".gitignore", r(".gitignore").replace(".fabwright/workflows/", ".fabwright/"));
  const st = Object.fromEntries(I.status(repo).entries.map((e) => [e.component, e.state]));
  assert.equal(st.rules, "modified");
  assert.equal(st["gitignore-block"], "modified");
  assert.equal(st.config, "intact");
  const p = I.plan(repo, ALL);
  const by = Object.fromEntries(p.actions.map((a) => [a.component, a]));
  assert.equal(by.rules.conflict, "user-modified");
  assert.equal(by["gitignore-block"].conflict, "user-modified");
});

test("update: an unmodified owned file is updated when the kit's content changes; missing files are re-created", () => {
  install({ components: ["config"], commands: { test: "npm test" } });
  const p = I.plan(repo, { components: ["config"], commands: { test: "npm test", lint: "npm run lint" } });
  assert.equal(p.actions[0].action, "update");
  I.apply(repo, p);
  assert.equal(JSON.parse(r(".fabwright/config.json")).validation.commands.lint, "npm run lint");
  assert.equal(I.status(repo).entries[0].state, "intact", "receipt hash refreshed");
  rmSync(join(repo, ".fabwright/config.json"));
  assert.match(I.plan(repo, { components: ["config"] }).actions[0].reason, /missing: re-create/);
});

test("plan hash changes when anything that would be written changes", () => {
  const a = I.plan(repo, ALL).hash;
  assert.equal(I.plan(repo, ALL).hash, a);
  assert.notEqual(I.plan(repo, { ...ALL, deny: false }).hash, a);
  w(".gitignore", "dist/\n");
  assert.notEqual(I.plan(repo, ALL).hash, a);
});

test("removal removes only intact Fabwright content and leaves workflows alone", () => {
  w(".gitignore", "node_modules/\n");
  w(".claude/settings.local.json", JSON.stringify({ permissions: { deny: ["Read(./.env)"] } }));
  install(ALL);
  mkdirSync(join(repo, ".fabwright/workflows/wf-20260101-x"), { recursive: true });
  w(".fabwright/config.json", '{"schemaVersion":1,"execution":{"maxConcurrentTasks":1}}\n');

  const p = I.removalPlan(repo);
  const by = Object.fromEntries(p.actions.map((a) => [a.component, a]));
  assert.equal(by.config.action, "skip");
  assert.equal(by["settings-permissions"].action, "remove-entries");
  I.applyRemoval(repo, p);

  assert.equal(r(".gitignore"), "node_modules/\n");
  assert.deepEqual(JSON.parse(r(".claude/settings.local.json")), { permissions: { deny: ["Read(./.env)"] } }, "pre-existing deny entry kept");
  assert.ok(!has(".claude/rules"), "empty rules dir removed");
  assert.ok(!has("CLAUDE.md"), "a file that only held the block is deleted");
  assert.ok(has(".fabwright/config.json"), "user-modified config kept");
  assert.ok(has(".fabwright/workflows/wf-20260101-x"));
  assert.deepEqual(JSON.parse(r(".fabwright/install.json")).entries.map((e) => e.component), ["config"]);
});

test("removal deletes a settings file Fabwright created when nothing else is left", () => {
  install({ components: ["settings-permissions"] });
  I.applyRemoval(repo, I.removalPlan(repo));
  assert.ok(!has(".claude/settings.local.json"));
  assert.ok(!has(".fabwright/install.json"), "receipt removed once empty");
});

test("discovery-permissions: user-scope skill gets a read rule alongside settings-permissions; removal undoes both", () => {
  const home = mkdtempSync(join(tmpdir(), "fabwright-install-home-"));
  try {
    const opts = { components: ["settings-permissions", "discovery-permissions"], home };
    let p = I.plan(repo, opts);
    assert.equal(p.actions.find((a) => a.component === "discovery-permissions").action, "skip", "skill absent: nothing to allow");
    mkdirSync(join(home, ".claude/skills/domain-modeling"), { recursive: true });
    writeFileSync(join(home, ".claude/skills/domain-modeling/SKILL.md"), "x");
    assert.equal(I.discoverySkill(repo, home).rule, "Read(~/.claude/skills/domain-modeling/**)");

    w(".claude/settings.local.json", JSON.stringify({ permissions: { allow: ["Bash(npm test)"] } }));
    p = I.plan(repo, opts);
    assert.deepEqual(p.actions.map((a) => a.action), ["add-entries", "add-entries"]);
    I.apply(repo, p);
    assert.deepEqual(JSON.parse(r(".claude/settings.local.json")).permissions.allow,
      ["Bash(npm test)", ...I.ALLOW_RULES, "Read(~/.claude/skills/domain-modeling/**)"], "both components' entries survive in one file");
    assert.ok(I.status(repo).entries.every((e) => e.state === "intact"));
    assert.ok(I.plan(repo, opts).actions.every((a) => a.action === "skip"), "idempotent");

    I.applyRemoval(repo, I.removalPlan(repo));
    assert.deepEqual(JSON.parse(r(".claude/settings.local.json")), { permissions: { allow: ["Bash(npm test)"] } });

    mkdirSync(join(repo, ".claude/skills/domain-modeling"), { recursive: true });
    writeFileSync(join(repo, ".claude/skills/domain-modeling/SKILL.md"), "x");
    assert.match(I.plan(repo, opts).actions.find((a) => a.component === "discovery-permissions").reason, /inside the repository/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("an invalid receipt is a clean rejection", () => {
  w(".fabwright/install.json", '{"schemaVersion":1}');
  assert.throws(() => I.plan(repo, ALL), I.InstallError);
  assert.throws(() => I.plan(repo, { components: ["nope"] }), /unknown component/);
});

test("fabwright-install CLI from an installed copy: plan, stale hash rejected, apply, status, remove", () => {
  const cli = join(installed, "fabwright", "bin", "fabwright-install");
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const run = (...args) => {
    const x = spawnSync(cli, [...args, "--root", repo], { encoding: "utf8", env });
    return { code: x.status, out: x.stdout, err: x.stderr };
  };
  assert.equal(run().code, 2);
  assert.equal(run("frobnicate").code, 2);
  assert.match(run("inspect").out, /Validation command candidates/);
  const plan = JSON.parse(run("plan", "--components", "config,rules", "--test", "npm test", "--json").out);
  assert.ok(!has(".fabwright"));
  assert.equal(run("apply", "--components", "config,rules").code, 2, "hash is mandatory");
  assert.equal(run("apply", "--components", "config,rules", "--plan-hash", plan.hash).code, 1, "different choices -> different plan");
  const ok = run("apply", "--components", "config,rules", "--test", "npm test", "--plan-hash", plan.hash);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.match(ok.out, /ok {3}hooks probe/);
  assert.match(run("status").out, /rules · \.claude\/rules\/fabwright-workflow\.md · intact/);
  const rp = JSON.parse(run("remove", "--json").out);
  assert.equal(run("remove", "--apply", "--plan-hash", "000000000000").code, 1);
  assert.equal(run("remove", "--apply", "--plan-hash", rp.hash).code, 0);
  assert.ok(!has(".fabwright/config.json"));
});

// --- migration from the pre-0.8 layout (ADR-0021) ---------------------------

function legacyInstall({ rulesEdited = false } = {}) {
  const config = `${JSON.stringify({ schemaVersion: 1 }, null, 2)}\n`;
  const rules = "# old factory rules\n";
  const md = "Use /factory:start for development requests.";
  w(".factory/config.json", config);
  w(".factory/workflows/wf-1/manifest.json", JSON.stringify({ plan: ".factory/workflows/wf-1/plan.md", agent: "factory:backend-worker" }));
  w(".gitignore", "node_modules/\n\n# factory:begin v1\n.factory/workflows/\n# factory:end\n");
  w("CLAUDE.md", `# Project\n\n<!-- factory:begin v1 -->\n${md}\n<!-- factory:end -->\n`);
  w(".claude/rules/factory-workflow.md", rulesEdited ? `${rules}my note\n` : rules);
  const added = ["allow:Bash(factory-state *)", "allow:Edit(/.factory/**)", "deny:Read(./.env)"];
  w(".claude/settings.local.json", JSON.stringify({ permissions: { allow: ["Bash(npm test)", "Bash(factory-state *)", "Edit(/.factory/**)"], deny: ["Read(./.env)"] } }, null, 2));
  const now = "2026-11-01T00:00:00.000Z";
  w(".factory/install.json", JSON.stringify({
    schemaVersion: 1, kitVersion: "0.7.0-beta", installedAt: now, updatedAt: now,
    entries: [
      { path: ".factory/config.json", component: "config", ownership: "file", sha256: I.sha256(config) },
      { path: ".gitignore", component: "gitignore-block", ownership: "block", sha256: I.sha256(".factory/workflows/") },
      { path: "CLAUDE.md", component: "claude-md-block", ownership: "block", sha256: I.sha256(md) },
      { path: ".claude/rules/factory-workflow.md", component: "rules", ownership: "file", sha256: I.sha256(rules) },
      { path: ".claude/settings.local.json", component: "settings-permissions", ownership: "entries", sha256: I.sha256([...added].sort().join("\n")), addedEntries: added },
    ],
  }, null, 2));
}

test("migrate: plan writes nothing; install refuses until the legacy directory is migrated", () => {
  legacyInstall();
  const before = execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: repo, encoding: "utf8" });
  const p = I.migrationPlan(repo);
  assert.equal(execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: repo, encoding: "utf8" }), before);
  assert.equal(p.needed, true);
  assert.deepEqual(p.actions.map((a) => `${a.action}:${a.path}`), [
    "move:.factory", "rewrite:.factory", "remove-block:.gitignore", "remove-block:CLAUDE.md",
    "delete:.claude/rules/factory-workflow.md", "remove-entries:.claude/settings.local.json",
  ]);
  assert.deepEqual(p.reinstall, { components: ["gitignore-block", "claude-md-block", "rules", "settings-permissions"], settings: "local" });
  assert.equal(I.inspect(repo).legacy.exists, true);
  assert.throws(() => I.plan(repo, {}), /fabwright-install migrate/);
  assert.equal(I.migrationPlan(mkdtempSync(join(tmpdir(), "fabwright-install-repo-"))).needed, false);
});

test("migrate: moves state, rewrites old names, removes intact legacy pieces; re-install restores them under the new names", () => {
  legacyInstall();
  const p = I.migrationPlan(repo);
  I.applyMigration(repo, p);
  assert.ok(!has(".factory") && has(".fabwright/workflows/wf-1/manifest.json"));
  assert.deepEqual(JSON.parse(r(".fabwright/workflows/wf-1/manifest.json")), { plan: ".fabwright/workflows/wf-1/plan.md", agent: "fabwright:backend-worker" });
  assert.equal(r(".gitignore"), "node_modules/\n");
  assert.equal(r("CLAUDE.md"), "# Project\n");
  assert.ok(!has(".claude/rules/factory-workflow.md"));
  assert.deepEqual(JSON.parse(r(".claude/settings.local.json")).permissions, { allow: ["Bash(npm test)"], deny: ["Read(./.env)"] });

  const receipt = I.loadReceipt(repo);
  assert.deepEqual(receipt.entries.map((e) => e.path), [".fabwright/config.json", ".claude/settings.local.json"]);
  assert.deepEqual(receipt.entries[1].addedEntries, ["deny:Read(./.env)"]);

  install({ components: [...p.reinstall.components, "config"], settings: p.reinstall.settings });
  assert.match(r(".gitignore"), /# fabwright:begin v1\n\.fabwright\/workflows\/\n\.fabwright\/playwright-mcp\/\n# fabwright:end/);
  assert.match(r("CLAUDE.md"), /<!-- fabwright:begin v1 -->/);
  assert.ok(has(".claude/rules/fabwright-workflow.md"));
  assert.deepEqual(JSON.parse(r(".claude/settings.local.json")).permissions.allow, ["Bash(npm test)", "Bash(fabwright-state *)", "Edit(/.fabwright/**)"]);
  assert.ok(I.status(repo).entries.every((e) => e.state === "intact"), JSON.stringify(I.status(repo).entries));
  assert.equal(I.migrationPlan(repo).needed, false, "migration is a one-time step");
});

test("migrate: an edited legacy file is left in place; both directories present is a clean refusal", () => {
  legacyInstall({ rulesEdited: true });
  const p = I.migrationPlan(repo);
  const rules = p.actions.find((a) => a.path === ".claude/rules/factory-workflow.md");
  assert.equal(rules.action, "skip");
  assert.equal(rules.conflict, "user-modified");
  I.applyMigration(repo, p);
  assert.equal(r(".claude/rules/factory-workflow.md"), "# old factory rules\nmy note\n");
  assert.ok(!I.loadReceipt(repo).entries.some((e) => e.path === ".claude/rules/factory-workflow.md"), "never removed later by fabwright-install remove");

  mkdirSync(join(repo, ".factory"));
  const blocked = I.migrationPlan(repo);
  assert.match(blocked.blocked, /both \.factory\/ and \.fabwright\/ exist/);
  assert.throws(() => I.applyMigration(repo, blocked), /both/);
});

test("detects an e2e entry point only from an explicit script or Makefile target", () => {
  w("package.json", JSON.stringify({ scripts: { test: "vitest", "test:e2e": "playwright test" } }));
  w("pnpm-lock.yaml", "");
  assert.equal(I.detectCommands(repo).commands.e2e, "pnpm run test:e2e");
  w("package.json", JSON.stringify({ scripts: { test: "vitest", playwright: "playwright test", cypress: "cypress run" } }));
  assert.equal(I.detectCommands(repo).commands.e2e, undefined, "a tool-named script is not guessed to be the e2e suite");
  rmSync(join(repo, "package.json"));
  w("Makefile", "test:\n\tgo test ./...\ntest-e2e:\n\tplaywright test\n");
  assert.equal(I.detectCommands(repo).commands.e2e, "make test-e2e");
  w("Makefile", "e2e:\n\tmaestro test flows/\n");
  assert.equal(I.detectCommands(repo).commands.e2e, "make e2e");
});

test("fabwright-install --e2e sets or clears the e2e command", () => {
  const cli = join(installed, "fabwright", "bin", "fabwright-install");
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const config = (...args) => {
    const x = spawnSync(cli, ["plan", "--components", "config", ...args, "--json", "--root", repo], { encoding: "utf8", env });
    assert.equal(x.status, 0, x.stderr);
    return JSON.stringify(JSON.parse(x.stdout));
  };
  w("Makefile", "e2e:\n\tplaywright test\n");
  assert.match(config(), /\\"e2e\\": \\"make e2e\\"/, "detected");
  assert.match(config("--e2e", "npm run test:e2e"), /\\"e2e\\": \\"npm run test:e2e\\"/, "given");
  assert.doesNotMatch(config("--e2e", "none"), /\\"e2e\\"/, "cleared");
});
