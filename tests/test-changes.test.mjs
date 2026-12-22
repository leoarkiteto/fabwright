import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { existingTestChanges, isTestPath, readTestDiff, testChangesLine, unexplainedTestChanges } from "../plugins/fabwright/lib/test-changes.mjs";
import { approveCommands } from "../plugins/fabwright/lib/approvals.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let installed, cli;
before(() => {
  installed = mkdtempSync(join(tmpdir(), "fabwright-tc-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => rmSync(installed, { recursive: true, force: true }));

function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-tc-repo-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  for (const [path, text] of Object.entries(files)) write(path, text);
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "base");
  return { dir, git, write, base: git("rev-parse", "HEAD") };
}

test("test files are recognised by path", () => {
  for (const p of ["a/b_test.go", "src/x.test.ts", "x.spec.jsx", "tests/api.py", "src/__tests__/a.js", "test_x.py", "pkg/x_test.py", "src/FooTest.java", "FooTests.cs", "spec/a_spec.rb", "a/testdata/out.txt", "ui/__snapshots__/a.snap", "e2e/login.ts"]) assert.ok(isTestPath(p), p);
  for (const p of ["src/latest.js", "src/contest/a.js", "src/testing.js", "src/Attest.java", "tests/README.md", "src/spectrum.ts"]) assert.ok(!isTestPath(p), p);
});

test("a diff counts rewritten lines, not moves, imports, comments or punctuation", () => {
  const diff = (...lines) => readTestDiff(["--- a/x", "+++ b/x", "@@ -1 +1 @@", ...lines].join("\n"));
  assert.deepEqual(diff("-  assert.equal(f(), 1);", "+  assert.equal(f(), 2);"), { removed: 1, disabled: false });
  assert.deepEqual(diff("-import { a } from './a.js';", "+import { a, b } from './a.js';", "-});", "-// old note", "-const a = require('a');"), { removed: 0, disabled: false });
  assert.deepEqual(diff("-  check(1);", "+    check(1);"), { removed: 0, disabled: false });
  assert.deepEqual(diff("-  check(1);", "-  check(1);", "+  check(1);"), { removed: 1, disabled: false }, "one of two copies is gone");
  for (const l of ["describe.skip('x', () => {", "test.only('x')", "t.Skip(\"later\")", "@pytest.mark.skip", "@Disabled", "#[ignore]"]) assert.equal(diff(`+${l}`).disabled, true, l);
  assert.equal(diff("+items.skip(3)", "+  exit(1)").disabled, false);
  assert.equal(diff("+func TestFish(t *testing.T) {", '+  t.Skip("fish not found")').disabled, false, "a new test's own skip");
  assert.equal(diff("+func TestFish(t *testing.T) {", "@@ -9 +20 @@", '+  t.Skip("flaky")').disabled, true, "a skip in another test");
  assert.equal(diff("-it('x', () => {", "+it.skip('x', () => {").removed, 1);
});

test("existing tests that changed are listed; added tests, new files and source are not", () => {
  const body = (n) => `import assert from "node:assert";\nassert.equal(f(), ${n});\nassert.ok(true);\n`;
  const { dir, git, write, base } = repo({
    "src/a.js": "1\n", "test/rewritten.test.js": body(1), "test/extended.test.js": body(1), "test/deleted.test.js": body(1), "test/same.test.js": body(1),
    "test/indented.test.js": body(1), "test/skipped.test.js": body(1), "test/moved.test.js": `${body(1)}${"// filler\n".repeat(20)}`, "test/olá mundo.test.js": body(1), "test/notes.md": "a\n", "test/img.png": "\0\x01",
  });
  try {
    write("src/a.js", "2\n");
    write("test/rewritten.test.js", body(2));
    write("test/extended.test.js", `${body(1)}assert.equal(g(), 1);\n`);
    rmSync(join(dir, "test/deleted.test.js"));
    write("test/indented.test.js", body(1).replace(/^assert/gm, "  assert"));
    write("test/skipped.test.js", `describe.skip("x", () => {\n${body(1)}});\n`);
    renameSync(join(dir, "test/moved.test.js"), join(dir, "test/renamed.test.js"));
    git("add", "-A", "test/moved.test.js", "test/renamed.test.js");
    write("test/olá mundo.test.js", body(3));
    write("test/notes.md", "b\n");
    write("test/img.png", "\0\x02");
    write("test/new.test.js", body(9));
    assert.deepEqual(existingTestChanges(dir, base), [
      { path: "test/deleted.test.js", change: "deleted" },
      { path: "test/img.png", change: "binary content changed" },
      { path: "test/olá mundo.test.js", change: "1 existing line changed or removed" },
      { path: "test/rewritten.test.js", change: "1 existing line changed or removed" },
      { path: "test/skipped.test.js", change: "a skip or only marker added" },
    ]);
    git("add", "-A");
    git("commit", "-q", "-m", "work");
    assert.equal(existingTestChanges(dir, base).length, 5, "also when the change is committed");
    assert.deepEqual(existingTestChanges(dir, git("rev-parse", "HEAD")), []);
    assert.equal(existingTestChanges(dir, undefined), null);
    assert.equal(existingTestChanges(dir, "0".repeat(40)), null, "unknown commit");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(testChangesLine([]), null);
  assert.equal(testChangesLine(null), null);
});

test("an explanation is a list item with the path and a reason", () => {
  const changes = [{ path: "test/a.test.js", change: "deleted" }];
  const ok = (text) => unexplainedTestChanges(changes, text).length === 0;
  assert.ok(ok("## Existing tests changed\n- `test/a.test.js`: the request asks for the new limit"));
  assert.ok(ok("## Testes alterados\n* `test/a.test.js`: o pedido muda o limite para dez"), "any language");
  assert.ok(ok("- `test/a.test.js`, `test/b.test.js`: both pinned the old error text"));
  assert.ok(!ok("| `test/a.test.js` | updated for the new limit | T1 |"), "the Changes table");
  assert.ok(!ok("- `test/a.test.js`"), "no reason");
  assert.ok(!ok("- `other/test/a.test.js`: the request asks for the new limit"), "another file");
});

test("CLI: the list reaches the final validation, and completion waits for the explanation", () => {
  const { dir, write } = repo({
    "src/max.mjs": "export const MAX = 5;\n",
    "test/max.test.mjs": 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { MAX } from "../src/max.mjs";\ntest("max", () => assert.equal(MAX, 5));\n',
    ".gitignore": ".fabwright/workflows/\n",
    ".fabwright/config.json": JSON.stringify({ schemaVersion: 1, validation: { commands: { test: "node --test" } } }),
  });
  const run = (...args) => {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(cli, [...args, "--root", dir], { encoding: "utf8", env });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  try {
    approveCommands(dir, { test: "node --test" });
    const id = run("new", "--title", "Raise the limit", "--request", "MAX should be 10").out;
    write("src/max.mjs", "export const MAX = 10;\n");
    write("test/max.test.mjs", readFileSync(join(dir, "test/max.test.mjs"), "utf8").replace("MAX, 5", "MAX, 10"));
    const path = join(dir, ".fabwright/workflows", id, "manifest.json");
    const setStatus = (status) => writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), status }));
    setStatus("reviewing");
    assert.match(run("review-start", id).out, /existing tests changed: test\/max\.test\.mjs \(1 existing line changed or removed\); list them in the brief/);
    setStatus("integrating");
    assert.match(run("run-validation", id, "--set", "final").out, /test: passed[\s\S]*existing tests changed: test\/max\.test\.mjs .*the final report must explain each one/);
    const report = `.fabwright/workflows/${id}/final-report.md`;
    const complete = (text) => {
      write(report, text);
      assert.equal(run("artifact", id, "finalReport", report).code, 0);
      return run("transition", id, "completed", "--reason", "done");
    };
    const refused = complete("# Final report\n\n| File | Change |\n|---|---|\n| `test/max.test.mjs` | new limit |\n");
    assert.equal(refused.code, 1);
    assert.match(refused.err, /does not explain why existing tests changed: test\/max\.test\.mjs/);
    assert.equal(complete("# Final report\n\n## Existing tests changed\n- `test/max.test.mjs`: asserted 5; the request raises the limit to 10\n").code, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
