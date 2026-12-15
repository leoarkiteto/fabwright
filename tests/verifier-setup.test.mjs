// fabwright-install verifier (ADR-0031). No test starts a server or calls the real
// `claude`: `exec` is injected, and the CLI test puts a fake one on the PATH.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as I from "../plugins/fabwright/lib/installer.mjs";
import * as V from "../plugins/fabwright/lib/verifier-setup.mjs";

const BIN = new URL("../plugins/fabwright/bin/fabwright-install", import.meta.url).pathname;
const NAMES = ["TEST_USER_EMAIL", "TEST_USER_PASSWORD"];
let repo, home;
const w = (rel, text, base = repo) => { mkdirSync(dirname(join(base, rel)), { recursive: true }); writeFileSync(join(base, rel), text); };
const r = (rel) => readFileSync(join(repo, rel), "utf8");
const opts = (more = {}) => ({ home, configDir: undefined, ...more });
const env = () => ({ home, configDir: home });
const plan = (more) => V.setupPlan(repo, { ...env(), ...more });
const userConfig = (data) => w(".claude.json", JSON.stringify(data), home);
const local = (args, extra = {}) => userConfig({ projects: { [repo]: { mcpServers: { playwright: { type: "stdio", command: "npx", args, env: {}, ...extra } } } } });
const find = (p, path) => p.actions.find((a) => a.path === path);
const serverOf = (p) => find(p, "Playwright MCP server");

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "fabwright-verifier-repo-")));
  home = realpathSync(mkdtempSync(join(tmpdir(), "fabwright-verifier-home-")));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  I.apply(repo, I.plan(repo, { components: ["config", "gitignore-block"] }));
});
afterEach(() => { for (const d of [repo, home]) rmSync(d, { recursive: true, force: true }); });

test("finds the server by scope precedence, and reports an unusable name", () => {
  assert.equal(V.findServer(repo, env()), null);
  userConfig({ mcpServers: { pw: { command: "npx", args: ["@playwright/mcp@latest"] } } });
  assert.equal(V.findServer(repo, env()).otherName, true);
  userConfig({ mcpServers: { playwright: { command: "npx", args: [] } } });
  assert.equal(V.findServer(repo, opts({ configDir: "" })).scope, "user", "falls back to the home directory");
  w(".mcp.json", JSON.stringify({ mcpServers: { playwright: { command: "npx", args: [] } } }));
  assert.equal(V.findServer(repo, env()).scope, "project");
  local([]);
  assert.equal(V.findServer(repo, env()).scope, "local");
});

test("detects the base URL from an explicit port before a framework default", () => {
  assert.equal(V.detectBaseUrl(repo), null);
  const pkg = (scripts, dependencies = {}) => { w("package.json", JSON.stringify({ scripts, dependencies })); return V.detectBaseUrl(repo)?.url ?? null; };
  assert.equal(pkg({ dev: "next dev" }, { next: "16" }), "http://localhost:3000");
  assert.equal(pkg({ dev: "next dev -p 3001" }, { next: "16" }), "http://localhost:3001");
  assert.equal(pkg({ dev: "PORT=8080 node server.js" }), "http://localhost:8080");
  assert.equal(pkg({ dev: "vite --port=5000" }, { vite: "7" }), "http://localhost:5000");
  w("vite.config.ts", "export default { server: { port: 4000 } }");
  assert.equal(pkg({ dev: "vite" }, { vite: "7" }), "http://localhost:4000");
  rmSync(join(repo, "vite.config.ts"));
  assert.equal(pkg({ test: "node --test" }), null);
});

test("sets everything up in one plan; planning writes nothing; a second run has nothing to do", () => {
  w("package.json", JSON.stringify({ dependencies: { next: "16" } }));
  w(".fabwright/config.json", '{\n    "schemaVersion": 1,\n    "verification": { "callBudget": 50 }\n}\n');
  const p = plan({ secretNames: NAMES });
  assert.ok(!existsSync(join(repo, V.SECRETS_FILE)));
  const calls = [];
  const result = V.applySetup(repo, p, {
    exec: (args) => {
      assert.ok(existsSync(join(repo, V.SECRETS_FILE)), "the secrets file exists before the server is registered");
      calls.push(args);
    },
  });
  assert.equal(result.error, null);
  assert.deepEqual(JSON.parse(r(".fabwright/config.json")).verification, { callBudget: 50, baseUrl: "http://localhost:3000", secretNames: NAMES });
  assert.match(r(".fabwright/config.json"), /^ {4}"schemaVersion"/m, "indentation kept");
  assert.equal(statSync(join(repo, V.SECRETS_FILE)).mode & 0o777, 0o600);
  assert.equal(execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: repo, encoding: "utf8" }).includes("verifier.env"), false);
  const args = ["@playwright/mcp@latest", "--headless", "--isolated", "--output-dir", join(repo, V.OUTPUT_DIR), "--secrets", join(repo, V.SECRETS_FILE)];
  assert.deepEqual(calls, [["mcp", "add", "-s", "local", "playwright", "--", "npx", ...args]]);

  local(args);
  assert.ok(plan().actions.every((a) => a.action === "skip"), "idempotent, and the configured values are the defaults");
});

test("an existing local server keeps its arguments and gains --secrets", () => {
  local(["@playwright/mcp@0.0.87", "--browser", "firefox", "--output-dir", "out"]);
  assert.equal(serverOf(plan({ baseUrl: "http://localhost:3000" })).action, "skip", "no secrets wanted: nothing to change");
  const s = serverOf(plan({ secretNames: NAMES }));
  assert.equal(s.commands.length, 2);
  assert.deepEqual(s.commands[0], ["mcp", "remove", "playwright", "-s", "local"]);
  assert.deepEqual(s.commands[1].slice(6), ["npx", "@playwright/mcp@0.0.87", "--browser", "firefox", "--output-dir", "out", "--secrets", join(repo, V.SECRETS_FILE)]);
});

test("a user-scope server is not changed: a local copy takes precedence", () => {
  userConfig({ mcpServers: { playwright: { command: "npx", args: ["@playwright/mcp@latest"] } } });
  const s = serverOf(plan({ secretNames: NAMES }));
  assert.equal(s.commands.length, 1);
  assert.equal(s.commands[0][3], "local");
});

test("a failed registration restores the previous one and says what to run", () => {
  local(["@playwright/mcp@latest", "--headless"]);
  const calls = [];
  const exec = (args) => { calls.push(args); if (calls.length === 2) throw new Error("boom"); };
  const { error } = V.applySetup(repo, plan({ secretNames: NAMES }), { exec });
  assert.match(error, /boom/);
  assert.match(error, /was restored/);
  assert.match(error, /claude mcp add -s local playwright/);
  assert.deepEqual(calls[2].slice(6), ["npx", "@playwright/mcp@latest", "--headless"]);
});

test("registrations it cannot safely rewrite, and --no-server, are left to the user", () => {
  local(["@playwright/mcp@latest"], { env: { TOKEN: "hunter2" } });
  const s = serverOf(plan({ secretNames: NAMES }));
  assert.equal(s.action, "skip");
  assert.equal(s.manual, true);
  assert.ok(!JSON.stringify(s).includes("hunter2"));
  rmSync(join(home, ".claude.json"));
  const none = serverOf(plan({ server: false }));
  assert.equal(none.action, "skip");
  assert.match(none.preview, /claude mcp add/);
});

test("an existing secrets file keeps its lines; values never reach the plan or the checks", () => {
  w(V.SECRETS_FILE, "TEST_USER_EMAIL=qa@example.com");
  const p = plan({ secretNames: NAMES });
  assert.deepEqual(find(p, V.SECRETS_FILE).names, ["TEST_USER_PASSWORD"]);
  V.applySetup(repo, p, { exec: () => {} });
  assert.equal(r(V.SECRETS_FILE), `TEST_USER_EMAIL=qa@example.com\nTEST_USER_PASSWORD=${V.PLACEHOLDER}\n`);
  local(["--secrets", join(repo, V.SECRETS_FILE)]);
  assert.ok(!JSON.stringify([p, V.check(repo, env())]).includes("qa@example.com"));
});

test("a server that reads another secrets file keeps it", () => {
  w("other/secrets/a.env", "TEST_USER_EMAIL=x\n");
  local([`--secrets=other/secrets/a.env`]);
  const p = plan({ secretNames: NAMES });
  assert.equal(serverOf(p).action, "skip");
  assert.match(find(p, "other/secrets/a.env").reason, /add TEST_USER_PASSWORD to it yourself/);
});

test("refuses an unsafe or invalid setup", () => {
  assert.throws(() => plan({ baseUrl: "https://example.com" }), /allowedOrigins/);
  assert.throws(() => plan({ secretNames: ["password"] }), I.InstallError);
  w(".fabwright/config.json", JSON.stringify({ schemaVersion: 1, security: { protectedPaths: [".env"] } }));
  assert.throws(() => plan({ secretNames: NAMES }), /protectedPaths/);
  w(".fabwright/config.json", JSON.stringify({ schemaVersion: 1 }));
  rmSync(join(repo, ".gitignore"));
  assert.throws(() => plan({ secretNames: NAMES }), /gitignore-block/);
  rmSync(join(repo, ".fabwright/config.json"));
  assert.throws(() => plan(), /does not exist/);
});

test("check names each piece that does not agree", () => {
  const failing = () => V.check(repo, env()).filter((c) => !c.ok).map((c) => c.check);
  assert.deepEqual(failing(), ["verification.baseUrl", "Playwright MCP server"]);
  w(".fabwright/config.json", JSON.stringify({ schemaVersion: 1, verification: { baseUrl: "http://localhost:3000", secretNames: NAMES } }));
  local(["--headless"]);
  assert.deepEqual(failing(), ["sign-in"], "names without --secrets");
  local(["--secrets", V.SECRETS_FILE]);
  assert.deepEqual(failing(), ["secrets file", "sign-in"]);
  w(V.SECRETS_FILE, `TEST_USER_EMAIL=qa@example.com\nTEST_USER_PASSWORD=${V.PLACEHOLDER}\n`);
  assert.match(V.check(repo, env()).at(-1).detail, /still to fill in: TEST_USER_PASSWORD/);
  w(V.SECRETS_FILE, "TEST_USER_EMAIL=qa@example.com\nTEST_USER_PASSWORD='s3cret'\n");
  assert.deepEqual(failing(), []);
});

test("CLI: plan, stale hash, apply through the claude on the PATH, check", () => {
  const log = join(home, "calls.log");
  w("bin/claude", `#!/bin/sh\necho "$@" >> "${log}"\n`, home);
  chmodSync(join(home, "bin/claude"), 0o755);
  const run = (...args) => spawnSync(process.execPath, [BIN, "verifier", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: home, PATH: `${join(home, "bin")}:${process.env.PATH}` } });
  const choice = ["--base-url", "http://localhost:3000", "--secret-names", NAMES.join(",")];
  const shown = run(...choice);
  assert.equal(shown.status, 0, shown.stdout + shown.stderr);
  const hash = /hash ([a-f0-9]{12})/.exec(shown.stdout)[1];
  assert.ok(!existsSync(log));
  assert.equal(run(...choice, "--apply", "--plan-hash", "000000000000").status, 1);
  assert.ok(!existsSync(log));
  const applied = run(...choice, "--apply", "--plan-hash", hash);
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  assert.match(readFileSync(log, "utf8"), /^mcp add -s local playwright -- npx @playwright\/mcp@latest/);
  assert.match(applied.stdout, /restart Claude Code/);
  assert.equal(run("--check").status, 1, "the fake claude registered nothing");
});
