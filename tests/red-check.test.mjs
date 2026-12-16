import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";
import { redVerdict, shQuote } from "../plugins/fabwright/lib/red-check.mjs";
import { approveCommands } from "../plugins/fabwright/lib/approvals.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let installed, cli;
before(() => {
  installed = mkdtempSync(join(tmpdir(), "fabwright-red-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => rmSync(installed, { recursive: true, force: true }));

const scores = () => Object.fromEntries(DIMENSIONS.map((d) => [d, 0]));

/**
 * A repo whose base commit has a bug (sum subtracts) and a dependency in an
 * ignored node_modules; the working tree has the fix and a new test.
 */
function bugRepo({ testBody, fix = true }) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-red-repo-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app", "package.json"), '{ "name": "app", "type": "module" }\n');
  writeFileSync(join(dir, "src", "sum.mjs"), "export const sum = (a, b) => a - b;\n");
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n.fabwright/workflows/\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  mkdirSync(join(dir, "node_modules", "dep"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "dep", "package.json"), '{ "name": "dep", "type": "module", "main": "index.js" }\n');
  writeFileSync(join(dir, "node_modules", "dep", "index.js"), "export const three = 3;\n");
  mkdirSync(join(dir, ".fabwright"));
  writeFileSync(join(dir, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, validation: { commands: { test: "node --test" } } }));
  approveCommands(dir, { test: "node --test" });
  if (fix) writeFileSync(join(dir, "src", "sum.mjs"), "export const sum = (a, b) => a + b;\n");
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, "tests", "sum.test.mjs"), `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { sum } from "../src/sum.mjs";\nimport { three } from "dep";\n${testBody}\n`);
  return dir;
}

function start(dir) {
  const run = (args) => {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    // Set by the parent `node --test`: a nested `node --test` would report to it and exit 0.
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(cli, [...args, "--root", dir], { encoding: "utf8", env });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const id = run(["new", "--title", "Fix sum", "--request", "sum subtracts"]).out;
  writeFileSync(join(dir, "c.json"), JSON.stringify({ scores: scores(), confidence: "high", rationale: "bug" }));
  run(["classify", id, "--file", join(dir, "c.json")]);
  return { id, run, show: () => JSON.parse(run(["show", id, "--json"]).out).manifest };
}
const status = (dir) => execFileSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });

test("verdicts", () => {
  const ok = { exitCode: 0, timedOut: false }, fail = { exitCode: 1, timedOut: false }, hang = { exitCode: null, timedOut: true };
  assert.equal(redVerdict(ok, fail, "abc").status, "passed");
  assert.match(redVerdict(ok, ok, "abc").summary, /do not detect the bug/);
  assert.match(redVerdict(ok, hang, "abc").summary, /hang/);
  assert.equal(redVerdict(ok, hang, "abc").status, "failed");
  assert.equal(redVerdict(fail, fail, "abc").status, "not_run", "the copy cannot run the tests");
  assert.equal(redVerdict(hang, fail, "abc").status, "not_run");
  assert.equal(shQuote("it's"), `'it'\\''s'`);
});

test("red-check proves a test that fails without the fix, without touching the checkout", () => {
  const dir = bugRepo({ testBody: 'test("adds", () => assert.equal(sum(1, 2), three));' });
  try {
    const { id, run, show } = start(dir);
    const before = status(dir);
    const r = run(["red-check", id, "--tests", "tests/sum.test.mjs"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^regression: passed: pass with the change, fail without the fix/);
    assert.match(r.out, /last lines:/);
    assert.equal(status(dir), before, "the working tree is untouched");
    assert.equal(readFileSync(join(dir, "src", "sum.mjs"), "utf8"), "export const sum = (a, b) => a + b;\n");
    assert.ok(existsSync(join(dir, "node_modules", "dep", "index.js")), "the linked dependencies survive the cleanup");
    const v = show().validation.at(-1);
    assert.deepEqual([v.kind, v.status], ["regression", "passed"]);
    assert.match(v.command, /^red-check: node --test 'tests\/sum\.test\.mjs'$/);
    const log = readFileSync(join(dir, v.log), "utf8");
    assert.match(log, /## With the change \(must pass\): exit 0/);
    assert.match(log, /## Without the fix \(must fail\): exit 1\nRestored to baseRef: [^\n]*src\/sum\.mjs/);
    assert.doesNotMatch(log, /Restored to baseRef: [^\n]*tests\/sum\.test\.mjs/, "the test itself stays");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("red-check fails a test that passes without the fix, and that result blocks completion", () => {
  const dir = bugRepo({ testBody: 'test("is a function", () => assert.equal(typeof sum, "function"));' });
  try {
    const { id, run, show } = start(dir);
    const r = run(["red-check", id, "--tests", "tests/sum.test.mjs"]);
    assert.match(r.out, /^regression: failed: without the fix \([0-9a-f]{8}\) the tests pass: they do not detect the bug/);
    assert.equal(show().validation.at(-1).status, "failed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("red-check is inconclusive when the tests fail even with the change", () => {
  // The test needs an ignored local file that the scratch copy never gets.
  const dir = bugRepo({ testBody: 'import { readFileSync } from "node:fs";\ntest("reads local config", () => assert.ok(readFileSync(new URL("../local.cfg", import.meta.url))));' });
  try {
    writeFileSync(join(dir, ".gitignore"), "node_modules/\n.fabwright/workflows/\nlocal.cfg\n");
    writeFileSync(join(dir, "local.cfg"), "x");
    const { id, run, show } = start(dir);
    const r = run(["red-check", id, "--tests", "tests/sum.test.mjs"]);
    assert.match(r.out, /^regression: not_run: inconclusive: with the change, the tests fail in the scratch copy/);
    assert.equal(show().validation.at(-1).status, "not_run");
    assert.equal(run(["red-check", id, "--tests", "tests/missing.test.mjs"]).code, 2);
    assert.equal(run(["red-check", id]).code, 2, "--tests is required");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
