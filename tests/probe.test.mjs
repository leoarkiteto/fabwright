import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";
import { loadDefaults } from "../plugins/fabwright/lib/contracts.mjs";
import { guardReviewerWrite } from "../plugins/fabwright/lib/hooks.mjs";
import { handle } from "../plugins/fabwright/lib/hook-main.mjs";
import { probe, probeVerdict } from "../plugins/fabwright/lib/red-check.mjs";
import { approveCommands } from "../plugins/fabwright/lib/approvals.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let installed, cli;
before(() => {
  installed = mkdtempSync(join(tmpdir(), "fabwright-probe-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true, filter: (p) => !p.includes("/evals/") });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => rmSync(installed, { recursive: true, force: true }));

const write = (dir, files) => { for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); } };

/** A committed `base`, `change` in the working tree, and a workflow in review. */
function reviewing({ base, change, command = "node --test", approve = true }) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-probe-repo-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
  git("init", "-q");
  write(dir, { ".gitignore": "node_modules/\n.fabwright/workflows/\n", ".fabwright/config.json": JSON.stringify({ schemaVersion: 1, validation: { commands: { test: command } } }), ...base });
  git("add", ".");
  git("commit", "-q", "-m", "base");
  write(dir, { "node_modules/dep/keep.txt": "real\n" });
  if (approve) approveCommands(dir, { test: command });
  const run = (...args) => {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    delete env.NODE_TEST_CONTEXT; // a nested `node --test` would report to the parent and exit 0
    const r = spawnSync(cli, [...args, "--root", dir], { encoding: "utf8", env });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const ok = (...args) => { const r = run(...args); assert.equal(r.code, 0, `${args[0]}: ${r.err}`); return r.out; };
  const id = ok("new", "--title", "Halve", "--request", "halve rounds down");
  const wf = `.fabwright/workflows/${id}`;
  const file = (name, value) => { write(dir, { [`${wf}/inbox/${name}`]: JSON.stringify(value) }); return join(dir, wf, "inbox", name); };
  ok("classify", id, "--file", file("c.json", { scores: Object.fromEntries(DIMENSIONS.map((d) => [d, 0])), confidence: "high", rationale: "small" }));
  write(dir, change);
  // Only the status matters to probe, so the test sets it instead of walking a whole workflow.
  const manifest = join(dir, wf, "manifest.json");
  const setStatus = (status) => writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), status }));
  setStatus("reviewing");
  return { dir, id, wf, run, setStatus, status: () => git("status", "--porcelain"), done: () => rmSync(dir, { recursive: true, force: true }) };
}

const halve = (body) => ({ "src/halve.mjs": `export const halve = (n) => ${body};\n` });
const asserts = (expr) => `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { halve } from "../src/halve.mjs";\ntest("probe", () => assert.equal(${expr}));\n`;

test("a probe shows what the change broke, and leaves the checkout alone", () => {
  const w = reviewing({ base: halve("Math.trunc(n / 2)"), change: halve("n >> 1") });
  try {
    const before = w.status();
    write(w.dir, { [`${w.wf}/probes/tests/neg.test.mjs.probe`]: asserts("halve(-3), -1") });
    const r = w.run("probe", w.id, "--tests", "tests/neg.test.mjs");
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /^probe: failed: fails \(exit 1\) with the change and passes without it \([0-9a-f]{8}\): the change broke this/);
    assert.match(r.out, /with the change, last lines:[\s\S]*without the change, last lines:/);
    const log = readFileSync(join(w.dir, w.wf, "probes", "probe-1.log"), "utf8");
    assert.match(log, /halve\(-3\), -1[\s\S]*## With the change: exit 1[\s\S]*## Without the change: exit 0/);
    assert.equal(w.status(), before);
    assert.equal(existsSync(join(w.dir, "tests")), false, "the probe exists only in the copy");
    assert.equal(readFileSync(join(w.dir, "node_modules/dep/keep.txt"), "utf8"), "real\n");

    write(w.dir, { [`${w.wf}/probes/tests/pos.test.mjs.probe`]: asserts("halve(5), 2") });
    assert.match(w.run("probe", w.id, "--tests", "tests/pos.test.mjs").out, /^probe: passed: .*; log .*probe-2\.log/);
    write(w.dir, { [`${w.wf}/probes/tests/big.test.mjs.probe`]: asserts("halve(1), 7") });
    assert.match(w.run("probe", w.id, "--tests", "tests/big.test.mjs").out, /does not pass without it .* either/);
  } finally {
    w.done();
  }
});

test("probe refuses files it should not write, and any other moment of the workflow", () => {
  const w = reviewing({ base: halve("n / 2"), change: halve("n >> 1") });
  try {
    const refuse = (path, why) => {
      write(w.dir, { [`${w.wf}/probes/${path}.probe`]: "x" });
      const r = w.run("probe", w.id, "--tests", path);
      assert.notEqual(r.code, 0, path);
      assert.match(r.err, why);
    };
    refuse("src/halve.mjs", /already has this file/);
    refuse("node_modules/dep/x.test.js", /dependency folder/);
    refuse(".env.local", /protectedPaths/);
    assert.match(w.run("probe", w.id, "--tests", "../out.test.mjs").err, /outside the repository/);
    assert.match(w.run("probe", w.id, "--tests", "tests/none.test.mjs").err, /write the test to .*none\.test\.mjs\.probe first/);
    assert.equal(w.run("probe", w.id).code, 2, "--tests is required");
    for (const command of ["probe", "red-check"]) {
      const r = w.run(command, w.id, "--tests", "tests/a.test.mjs", "tests/b.test.mjs");
      assert.equal(r.code, 2);
      assert.match(r.err, /unexpected tests\/b\.test\.mjs: separate the --tests paths with commas/);
    }
    w.setStatus("executing");
    assert.match(w.run("probe", w.id, "--tests", "tests/none.test.mjs").err, /while the workflow is reviewing/);
  } finally {
    w.done();
  }
});

test("probe never records an approval, even when asked to", () => {
  const w = reviewing({ base: halve("n / 2"), change: halve("n >> 1"), command: "echo ran > mark.txt #", approve: false });
  try {
    write(w.dir, { [`${w.wf}/probes/tests/a.test.mjs.probe`]: "x" });
    assert.match(w.run("probe", w.id, "--tests", "tests/a.test.mjs", "--user-approved").err, /has not approved these validation commands/);
  } finally {
    w.done();
  }
});

test("a link in the repository cannot take a probe out of the copy", () => {
  const w = reviewing({ base: halve("n / 2"), change: halve("n >> 1") });
  const outside = mkdtempSync(join(tmpdir(), "fabwright-probe-outside-"));
  try {
    symlinkSync(outside, join(w.dir, "linked"));
    symlinkSync(join(outside, "target.mjs"), join(w.dir, "dangling.test.mjs"));
    const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: w.dir, encoding: "utf8" }).trim();
    git("add", "linked", "dangling.test.mjs");
    git("commit", "-q", "-m", "links");
    const go = (path) => probe({ root: w.dir, baseRef: git("rev-parse", "HEAD"), files: { [path]: "" }, command: "true", timeoutSeconds: 30, isProtected: () => false });
    assert.throws(() => go("linked/a.test.mjs"), /leaves the scratch copy/);
    go("dangling.test.mjs");
    assert.deepEqual([existsSync(join(outside, "a.test.mjs")), existsSync(join(outside, "target.mjs"))], [false, false]);
  } finally {
    w.done();
    rmSync(outside, { recursive: true, force: true });
  }
});

test("verdicts", () => {
  const run = (exitCode, output = "", timedOut = false) => ({ exitCode, output, timedOut });
  assert.equal(probeVerdict(run(0), null, "abc").status, "passed");
  assert.equal(probeVerdict(run(0, "ok  \tm/a\t0.2s [no tests to run]"), null, "abc").status, "not_run");
  assert.equal(probeVerdict(run(1), run(0), "abc").introduced, true);
  assert.equal(probeVerdict(run(null, "", true), run(0), "abc").introduced, true, "a hang is a failure");
  assert.equal(probeVerdict(run(1), run(1), "abc").introduced, false);
  assert.equal(probeVerdict(run(1), run(0, "?   \tm/a\t[no test files]"), "abc").introduced, false, "nothing ran at baseRef");
});

test("a reviewer writes only probes", async () => {
  const config = loadDefaults();
  const root = "/repo";
  const rule = (file_path, agent = "fabwright:code-reviewer", tool = "Write") => guardReviewerWrite(tool, { file_path }, config, root, agent)?.rule ?? null;
  assert.equal(rule("/repo/.fabwright/workflows/wf-1/probes/src/a_test.go.probe"), null);
  assert.equal(rule("/repo/src/a.go"), "reviewer-write");
  assert.equal(rule("/repo/.fabwright/workflows/wf-1/probes/../plan.md"), "reviewer-write");
  assert.equal(rule("/repo/.fabwright/workflows/wf-1/reviews/1-code.json"), "reviewer-write");
  assert.equal(rule("/tmp/a.probe"), "reviewer-write", "outside the repository too");
  assert.equal(rule("/repo/src/a.go", "fabwright:backend-worker"), null);
  assert.equal(rule("/repo/src/a.go", null), null, "the main session has no agent_type");
  assert.equal(rule("/repo/src/a.go", "fabwright:code-reviewer", "Read"), null);

  const w = reviewing({ base: halve("n / 2"), change: halve("n >> 1") });
  try {
    const call = (file) => handle("pre-tool-use", { cwd: w.dir, tool_name: "Write", tool_input: { file_path: join(w.dir, file) }, agent_id: "a1", agent_type: "fabwright:code-reviewer" }, {});
    assert.match((await call("src/halve.mjs")).stdout, /"deny"[\s\S]*a reviewer changes no file/);
    assert.equal((await call(`${w.wf}/probes/tests/a.test.mjs.probe`)).stdout, "");
  } finally {
    w.done();
  }
});
