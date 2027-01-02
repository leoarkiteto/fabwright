import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";
import { limitToTests, probe, probeVerdict, pythonPaths, redCheck, redVerdict, shQuote } from "../plugins/fabwright/lib/red-check.mjs";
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

test("the test command is limited to the given files", () => {
  const src = { "a/x_test.go": "func TestMain(m *testing.M) {}\nfunc TestX(t *testing.T) {}\nfunc FuzzY(f *testing.F) {}\n", "root_test.go": "func TestRoot(t *testing.T) {}\n",
    "a/suite_test.go": "func TestSuite(t *testing.T) {}\nfunc (s *S) TestOne() {}\n" };
  const limit = (command, ...tests) => limitToTests(command, tests, (p) => src[p]);
  assert.equal(limit("npx jest", "a b.test.js"), "npx jest 'a b.test.js'");
  assert.equal(limit("go test ./...", "a/x_test.go"), "go test -run '^(TestX|FuzzY)$' './a'");
  assert.equal(limit("go test ./middleware/... .", "root_test.go", "a/x_test.go"), "go test -run '^(TestRoot|TestX|FuzzY)$' '.' './a'");
  assert.equal(limit("CGO_ENABLED=1 go test -race -tags integration -count=1 ./... -v", "root_test.go"), "CGO_ENABLED=1 go test -race -tags integration -count=1 -v -run '^(TestRoot)$' '.'");
  assert.equal(limit("cd a && go test ./...", "a/x_test.go"), "cd a && go test -run '^(TestX|FuzzY)$' '.'");
  assert.equal(limit("go -C a test ./...", "a/x_test.go"), "go -C a test -run '^(TestX|FuzzY)$' '.'");
  assert.equal(limit("CGO_ENABLED=1 go -C=./a/ test -race ./...", "a/x_test.go"), "CGO_ENABLED=1 go -C ./a/ test -race -run '^(TestX|FuzzY)$' '.'");
  assert.equal(limit("cd b && go -C ../a test ./...", "a/x_test.go"), "cd b && go -C ../a test -run '^(TestX|FuzzY)$' '.'");
  assert.equal(limit("go test ./...", "a/suite_test.go"), "go test './a'", "suite methods: the whole package");
  assert.equal(limit("go test ./...", "a/x_test.go", "a/testdata/in.txt"), "go test -run '^(TestX|FuzzY)$' './a'", "helpers are not packages");
  // Not understood: the files are appended, the control fails and the result is not_run.
  for (const c of ["go test ./... | tee out", "go test ./... -args x", "cd b && go test ./...", "go -C b test ./...", "go -C /a test ./...", "make test"]) assert.equal(limit(c, "a/x_test.go"), `${c} 'a/x_test.go'`);
});

test("a control run in which Go ran no test is inconclusive", () => {
  const run = (output) => ({ exitCode: 0, timedOut: false, output });
  assert.equal(redVerdict(run("ok  \tm/a\t0.2s [no tests to run]"), run(""), "abc").status, "not_run");
  assert.equal(redVerdict(run("?   \tm/a\t[no test files]"), run(""), "abc").status, "not_run");
  assert.equal(redVerdict(run("ok  \tm/a\t0.2s"), run(""), "abc").status, "failed");
});

/** A committed base with `files`, then `changes` in the working tree. */
function plainRepo(files, changes) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-red-repo-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" }).trim();
  const write = (o) => { for (const [p, text] of Object.entries(o)) { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), text); } };
  git("init", "-q");
  write(files);
  git("add", ".");
  git("commit", "-q", "-m", "base");
  write(changes);
  return { dir, baseRef: git("rev-parse", "HEAD") };
}

test("the runs tell package managers not to install into the linked dependencies", () => {
  const { dir, baseRef } = plainRepo({ "a.txt": "base" }, { "t.test": "x" });
  try {
    const r = redCheck({ root: dir, baseRef, tests: ["t.test"], command: 'echo "$pnpm_config_verify_deps_before_run $npm_config_verify_deps_before_run $UV_NO_SYNC" #', timeoutSeconds: 30, isProtected: () => false });
    assert.equal(r.control.output.trim(), "false false 1");
    assert.equal(r.red.output.trim(), "false false 1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const noGo = spawnSync("go", ["version"]).status !== 0 && "go is not installed";
test("red-check proves a Go test", { skip: noGo }, () => {
  const { dir, baseRef } = plainRepo(
    { "go.mod": "module example.com/m\n\ngo 1.18\n", "sum/sum.go": "package sum\n\nfunc Sum(a, b int) int { return a - b }\n", "other/o.go": "package other\n" },
    { "sum/sum.go": "package sum\n\nfunc Sum(a, b int) int { return a + b }\n", "sum/sum_test.go": 'package sum\n\nimport "testing"\n\nfunc TestSum(t *testing.T) {\n\tif Sum(1, 2) != 3 {\n\t\tt.Fatal("wrong sum")\n\t}\n}\n' });
  try {
    const r = redCheck({ root: dir, baseRef, tests: ["sum/sum_test.go"], command: "go test ./...", timeoutSeconds: 120, isProtected: () => false });
    assert.equal(r.verdict.status, "passed", r.control.output);
    assert.match(r.red.output, /wrong sum/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("red-check and probe run Go tests of a module in a subfolder (go -C)", { skip: noGo }, () => {
  const testOf = (name) => `package sum\n\nimport "testing"\n\nfunc ${name}(t *testing.T) {\n\tif Sum(1, 2) != 3 {\n\t\tt.Fatal("wrong sum")\n\t}\n}\n`;
  const { dir, baseRef } = plainRepo(
    { "apps/api/go.mod": "module example.com/m\n\ngo 1.18\n", "apps/api/sum/sum.go": "package sum\n\nfunc Sum(a, b int) int { return a - b }\n" },
    { "apps/api/sum/sum.go": "package sum\n\nfunc Sum(a, b int) int { return a + b }\n", "apps/api/sum/sum_test.go": testOf("TestSum") });
  const o = { root: dir, baseRef, command: "go -C apps/api test ./...", timeoutSeconds: 120, isProtected: () => false };
  try {
    const red = redCheck({ ...o, tests: ["apps/api/sum/sum_test.go"] });
    assert.equal(red.verdict.status, "passed", red.control.output);
    assert.match(red.red.output, /wrong sum/);
    const p = probe({ ...o, files: { "apps/api/sum/probe_test.go": testOf("TestProbe") } });
    assert.equal(p.verdict.status, "passed", p.current.output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A checkout with a virtual environment whose site-packages holds `files`. */
function venvRepo(files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fabwright-red-venv-")));
  const site = join(dir, ".venv", "lib", "python3.12", "site-packages");
  for (const [name, text] of Object.entries(files(dir))) {
    mkdirSync(join(site, name, ".."), { recursive: true });
    writeFileSync(join(site, name), text);
  }
  return dir;
}
const editable = (dir) => JSON.stringify({ url: `file://${dir}`, dir_info: { editable: true } });

test("python: an editable install of the checkout is imported from the copy", () => {
  const cases = {
    "a .pth file (hatch, flit, poetry, setuptools with src/)": [(d) => ({ "_x.pth": `# note\nimport _virtualenv\n${d}/src\n`, "x-1.dist-info/direct_url.json": editable(d) }), { env: ["/copy/src"], unmapped: [] }],
    "setuptools' finder": [(d) => ({ "__editable___x_1_finder.py": `MAPPING: dict[str, str] = {'x': '${d}/x', 'n.sub': '${d}/lib/n/sub', 'one': '${d}/py/one.py'}\n`, "x-1.dist-info/direct_url.json": editable(d) }), { env: ["/copy", "/copy/lib", "/copy/py"], unmapped: [] }],
    "an install that cannot be followed": [(d) => ({ "x-1.dist-info/direct_url.json": editable(d) }), { env: [], unmapped: ["."] }],
    "other folders and ordinary packages": [(d) => ({ "a.pth": "/somewhere/else\n", "b.pth": `${d}/.venv/share\n`, "y-1.dist-info/direct_url.json": editable("/somewhere/else"), "z-1.dist-info/METADATA": "" }), { env: [], unmapped: [] }],
  };
  const before = process.env.PYTHONPATH;
  delete process.env.PYTHONPATH;
  try {
    for (const [name, [files, expected]] of Object.entries(cases)) {
      const dir = venvRepo(files);
      const r = pythonPaths(dir, "/copy", [".venv", "node_modules"]);
      assert.deepEqual({ env: (r.env.PYTHONPATH ?? "").split(":").filter(Boolean).sort(), unmapped: r.unmapped }, expected, name);
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    if (before !== undefined) process.env.PYTHONPATH = before;
  }
});

test("python: without the fix, the red check and the probe do not see the checkout's code", () => {
  // Imports sum.mjs the way Python would: from PYTHONPATH first, then from the folder the environment names.
  const body = (dir, want) => `import { test } from "node:test";\nimport assert from "node:assert/strict";\nconst from = process.env.PYTHONPATH?.split(":")[0] ?? ${JSON.stringify(join(dir, "src"))};\nconst { sum } = await import(\`\${from}/sum.mjs\`);\ntest("sum", () => { assert.equal(sum(2, 3), ${want}); assert.equal(process.env.PYTHONDONTWRITEBYTECODE, "1"); });\n`;
  const dir = realpathSync(bugRepo({ testBody: "" }));
  const context = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const site = join(dir, ".venv", "lib", "python3.12", "site-packages");
    mkdirSync(site, { recursive: true });
    writeFileSync(join(site, "x.pth"), join(dir, "src"));
    writeFileSync(join(dir, "tests", "sum.test.mjs"), body(dir, 5));
    const args = { root: dir, baseRef: "HEAD", command: "node --test", timeoutSeconds: 30, isProtected: (p) => p.startsWith(".venv") };
    assert.equal(redCheck({ ...args, tests: ["tests/sum.test.mjs"] }).verdict.status, "passed");
    assert.equal(probe({ ...args, files: { "tests/p.test.mjs": body(dir, -1) } }).verdict.introduced, true);
  } finally {
    if (context !== undefined) process.env.NODE_TEST_CONTEXT = context;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("python: when the import cannot be followed, nothing is claimed about the old code", () => {
  const ok = { exitCode: 0, timedOut: false }, fail = { exitCode: 1, timedOut: false };
  assert.equal(redVerdict(ok, ok, "abc", ["."]).status, "not_run");
  assert.match(redVerdict(ok, ok, "abc", ["."]).summary, /imports the project \(\.\) from the checkout/);
  assert.equal(redVerdict(ok, fail, "abc", ["."]).status, "passed", "a failure is still a failure");
  assert.match(probeVerdict(fail, fail, "abc", ["."]).summary, /not known/);
});
