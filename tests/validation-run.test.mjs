import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";
import { planValidationRun, commandDrift, snapshotCommands, tail, treeSnapshot, snapshotChanges } from "../plugins/fabwright/lib/validation-run.mjs";
import { approveCommands } from "../plugins/fabwright/lib/approvals.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let installed, cli;

before(() => {
  installed = mkdtempSync(join(tmpdir(), "fabwright-vr-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => rmSync(installed, { recursive: true, force: true }));

const scores = (over = {}) => Object.fromEntries(DIMENSIONS.map((d) => [d, over[d] ?? 0]));

/** A git repo with one commit and a config whose commands are small node scripts. */
function repoWith(commands) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-vr-repo-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  writeFileSync(join(dir, "a.txt"), "a\n");
  writeFileSync(join(dir, ".gitignore"), ".fabwright/workflows/\n");
  git("add", ".");
  git("commit", "-q", "-m", "initial");
  mkdirSync(join(dir, ".fabwright"));
  setCommands(dir, commands);
  return dir;
}
function setCommands(dir, commands) {
  writeFileSync(join(dir, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, validation: { commands } }));
  approveCommands(dir, Object.fromEntries(Object.entries(commands).filter(([, c]) => c)));
}
const node = (code) => `node -e ${JSON.stringify(code)}`;

function fsIn(dir) {
  const run = (args, input) => {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync(cli, [...args, "--root", dir], { encoding: "utf8", input, env });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const json = (args) => {
    const r = run([...args, "--json"]);
    return { ...r, data: r.out ? JSON.parse(r.out) : null };
  };
  return { run, json };
}

function quickWorkflow(dir) {
  const { run, json } = fsIn(dir);
  const id = json(["new", "--title", "Run checks", "--request", "r"]).data.id;
  writeFileSync(join(dir, "c.json"), JSON.stringify({ scores: scores(), confidence: "high", rationale: "small" }));
  assert.equal(run(["classify", id, "--file", join(dir, "c.json")]).code, 0);
  return id;
}

test("plan: run, reuse a pass on the same tree, and record unconfigured kinds", () => {
  const commands = { lint: "npm run lint", test: "npm test" };
  const latest = { lint: { status: "passed", command: "npm run lint", treeHash: "t1", at: "2026-12-11T10:00:00.000Z" }, test: { status: "failed", command: "npm test", treeHash: "t1" } };
  assert.deepEqual(planValidationRun({ kinds: ["lint", "test", "build"], commands, latest, treeHash: "t1" }).map((s) => s.action), ["reuse", "run", "not_configured"]);
  assert.equal(planValidationRun({ kinds: ["lint"], commands, latest, treeHash: "t2" })[0].action, "run", "another tree");
  assert.equal(planValidationRun({ kinds: ["lint"], commands: { lint: "npm run lint -- --max-warnings 0" }, latest, treeHash: "t1" })[0].action, "run", "another command");
  assert.equal(planValidationRun({ kinds: ["lint"], commands, latest, treeHash: null })[0].action, "run", "no tree hash outside git: always run");
  assert.equal(planValidationRun({ kinds: ["lint"], commands, latest: { lint: { status: "passed", command: "npm run lint" } }, treeHash: "t1" })[0].action, "run", "a result recorded by hand has no tree hash");
});

test("drift: the recorded commands against the current config", () => {
  const config = { validation: { commands: { lint: "eslint .", test: null, build: "make" } } };
  assert.deepEqual(snapshotCommands(config), { lint: "eslint .", build: "make" });
  assert.deepEqual(commandDrift({ lint: "eslint .", build: "make" }, config), []);
  assert.deepEqual(commandDrift({ lint: "eslint .", build: "make", test: "jest" }, config), ["test"]);
  assert.deepEqual(commandDrift({ lint: "eslint", build: "make" }, config), ["lint"]);
  assert.equal(tail("a\nb\nc\n", 2), "b\nc");
});

test("run-validation runs, records, logs, reuses on the same tree and reruns after a change", () => {
  const dir = repoWith({ lint: node("console.log('lint ok')"), test: node("console.log('tests ok')") });
  try {
    const { run, json } = fsIn(dir);
    const id = quickWorkflow(dir);
    const first = run(["run-validation", id, "--set", "preReview"]);
    assert.equal(first.code, 0, first.err);
    assert.match(first.out, /lint: passed \(exit 0 in \d+s\); log \.fabwright\/workflows\/.+\/validation\/lint-1\.log/);
    assert.match(first.out, /typecheck: skipped \(not configured\)/);
    assert.match(first.out, /test: passed/);
    assert.match(first.out, /^next: /m);
    const m1 = json(["show", id]).data.manifest;
    assert.deepEqual(m1.validation.map((v) => [v.kind, v.status]), [["lint", "passed"], ["typecheck", "skipped"], ["test", "passed"]]);
    assert.ok(m1.validation[0].treeHash && m1.validation[0].durationMs >= 0);
    assert.match(readFileSync(join(dir, m1.validation[0].log), "utf8"), /lint ok/);

    const second = run(["run-validation", id, "--set", "preReview"]);
    assert.match(second.out, /lint: passed on this same working tree at .*; not run again/);
    assert.equal(json(["show", id]).data.manifest.validation.length, 3, "nothing new recorded: no rerun, no duplicate skipped entry");

    writeFileSync(join(dir, "b.txt"), "new file\n");
    const third = run(["run-validation", id, "--kinds", "lint"]);
    assert.match(third.out, /lint: passed \(exit 0/, "an untracked file changes the tree");
    writeFileSync(join(dir, "a.txt"), "changed\n");
    assert.match(run(["run-validation", id, "--kinds", "lint"]).out, /lint: passed \(exit 0/, "a tracked change too");
    writeFileSync(join(dir, ".fabwright", "notes.md"), "ignored\n");
    assert.match(run(["run-validation", id, "--kinds", "lint"]).out, /not run again/, ".fabwright/ is not part of the tree");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run-validation reports a failure with the end of its output, and a command that changes the tree", () => {
  const dir = repoWith({ lint: node("console.error('3 problems in src/x.ts'); process.exit(2)"), format: node("require('fs').writeFileSync('a.txt','formatted\\n')") });
  try {
    const { run, json } = fsIn(dir);
    const id = quickWorkflow(dir);
    const r = run(["run-validation", id, "--kinds", "lint,format"]);
    assert.equal(r.code, 0, "a failing check is a result, not a rejection");
    assert.match(r.out, /lint: failed \(exit 2 in \d+s\); log .*\n  last lines:\n    3 problems in src\/x\.ts/);
    assert.match(r.out, /format: passed .*it changed files in the working tree/);
    const v = json(["show", id]).data.manifest.validation;
    assert.equal(v.find((x) => x.kind === "format").treeHash, undefined, "never reused");
    assert.match(run(["run-validation", id, "--kinds", "format"]).out, /format: passed \(exit 0/);
    assert.equal(run(["run-validation", id, "--kinds", "lint", "--artifact", "report"]).code, 2, "--artifact is for e2e");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run-validation runs only the commands recorded when the workflow started", () => {
  const dir = repoWith({ lint: node("console.log('lint ok')") });
  try {
    const { run, json } = fsIn(dir);
    const id = quickWorkflow(dir);
    assert.deepEqual(json(["show", id]).data.manifest.validationCommands, { lint: node("console.log('lint ok')") });
    setCommands(dir, { lint: node("console.log('other')") });
    const refused = run(["run-validation", id, "--kinds", "lint"]);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /validation.commands or validation.env changed since the workflow started \(lint\).*--user-approved/);
    assert.equal(run(["run-validation", id, "--kinds", "lint", "--user-approved"]).code, 0);
    assert.deepEqual(json(["show", id]).data.manifest.validationCommands, { lint: node("console.log('other')") });

    setCommands(dir, { lint: "git push origin main" });
    const denied = run(["run-validation", id, "--kinds", "lint", "--user-approved"]);
    assert.equal(denied.code, 1);
    assert.match(denied.err, /denied by the Fabwright andon/);
    assert.equal(run(["run-validation", id]).code, 2, "a set or kinds is required");
    assert.equal(run(["run-validation", id, "--kinds", "lnt"]).code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("start routes the task's role and marks it running; guide prints several guides", () => {
  const dir = repoWith({});
  try {
    const { run, json } = fsIn(dir);
    const id = json(["new", "--title", "Start", "--request", "r"]).data.id;
    writeFileSync(join(dir, "c.json"), JSON.stringify({ scores: scores({ scope: 1, components: 1, risk: 1, testing: 1, complexity: 1 }), confidence: "high", rationale: "r" }));
    run(["classify", id, "--file", join(dir, "c.json")]);
    run(["transition", id, "planning", "--reason", "standard"]);
    writeFileSync(join(dir, "t.json"), JSON.stringify([
      { id: "T1", title: "api", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["src/**"] }, acceptanceCriteria: ["x"] },
      { id: "T2", title: "ui", role: "frontend-worker", dependsOn: [], status: "pending", scope: { files: ["web/**"] }, acceptanceCriteria: ["y"] },
    ]));
    run(["tasks", id, "--file", join(dir, "t.json")]);
    const moved = run(["transition", id, "executing", "--reason", "plan approved by user"]);
    assert.match(moved.out, /\nnext: run_tasks — start T1, T2/);
    const s = run(["start", id, "T1"]);
    assert.equal(s.code, 0, s.err);
    assert.match(s.out, /^T1 running \(attempt 1\): Agent call: agent fabwright:backend-worker  model sonnet  effort /);
    const t1 = json(["show", id]).data.manifest.tasks[0];
    assert.equal(t1.assignment?.agent ?? t1.agent, "fabwright:backend-worker");
    assert.match(run(["start", id, "T2", "--orchestrator"]).out, /T2 running \(attempt 1\): you implement it/);
    assert.equal(run(["start", id, "T9"]).code, 1);

    const g = run(["guide", "templates/worker-brief", "templates/review-brief"]);
    assert.match(g.out, /===== guide templates\/worker-brief =====[\s\S]*# Task brief[\s\S]*===== guide templates\/review-brief =====[\s\S]*# Review brief/);
    assert.doesNotMatch(run(["guide", "templates/worker-brief"]).out, /=====/, "one guide prints as is");
    assert.equal(run(["guide", "templates/worker-brief", "nope"]).code, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run-validation records e2e evidence that the suite wrote", () => {
  const dir = repoWith({ e2e: node("require('fs').mkdirSync('.fabwright/e2e-report',{recursive:true}); require('fs').writeFileSync('.fabwright/e2e-report/index.html','ok')") });
  try {
    const { run, json } = fsIn(dir);
    const id = quickWorkflow(dir);
    const r = run(["run-validation", id, "--kinds", "e2e", "--artifact", ".fabwright/e2e-report"]);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(json(["show", id]).data.manifest.validation.at(-1).artifacts, [".fabwright/e2e-report"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run-validation records the report folders an e2e suite wrote, without --artifact", () => {
  const dir = repoWith({ e2e: node("const fs=require('fs'); fs.mkdirSync('e2e-report',{recursive:true}); fs.writeFileSync('e2e-report/index.html','1 failed'); process.exit(1)") });
  try {
    const { run, json } = fsIn(dir);
    mkdirSync(join(dir, "test-results"));
    writeFileSync(join(dir, "test-results", "old.txt"), "from an earlier run");
    const old = new Date(Date.now() - 60_000);
    execFileSync("touch", ["-t", `${old.getFullYear()}01010000`, join(dir, "test-results", "old.txt"), join(dir, "test-results")]);
    const id = quickWorkflow(dir);
    const r = run(["run-validation", id, "--kinds", "e2e"]);
    assert.match(r.out, /e2e: failed .*; evidence to cite: e2e-report; log /);
    assert.deepEqual(json(["show", id]).data.manifest.validation.at(-1).artifacts, ["e2e-report"], "an untouched report folder is not this run's evidence");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("run-validation --set final leaves build and e2e for after the verifier", () => {
  const dir = repoWith({ lint: node("0"), build: node("0") });
  try {
    const { run } = fsIn(dir);
    const id = quickWorkflow(dir);
    writeFileSync(join(dir, "t.json"), JSON.stringify([{ id: "T1", title: "page", role: "frontend-worker", dependsOn: [], status: "pending", scope: { files: ["web/**"] }, acceptanceCriteria: ["AC-1: the list shows items, verified by verifier: open /items"] }]));
    run(["tasks", id, "--file", join(dir, "t.json")]);
    run(["transition", id, "executing", "--reason", "quick"]);
    run(["start", id, "T1", "--orchestrator"]);
    run(["task", id, "T1", "--status", "completed", "--result", "done"]);
    run(["transition", id, "integrating", "--reason", "done"]);
    const r = run(["run-validation", id, "--set", "final"]);
    assert.match(r.out, /lint: passed/);
    assert.doesNotMatch(r.out, /^build: passed/m);
    assert.match(r.out, /build, e2e: not run yet; they run after the verifier/);
    assert.ok(existsSync(join(dir, ".fabwright", "workflows", id, "request.md")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a workflow created before run-validation records the current commands on first use", () => {
  const dir = repoWith({ lint: node("console.log('lint ok')"), e2e: node("process.exit(1)") });
  try {
    const { run, json } = fsIn(dir);
    const id = quickWorkflow(dir);
    // Simulate an older manifest: no recorded commands.
    const path = join(dir, ".fabwright", "workflows", id, "manifest.json");
    const m = JSON.parse(readFileSync(path, "utf8"));
    delete m.validationCommands;
    writeFileSync(path, JSON.stringify(m));
    const r = run(["run-validation", id, "--kinds", "lint,e2e"]);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /started before run-validation; it now records the current validation.commands/);
    assert.match(r.out, /lint: passed[\s\S]*e2e: failed/);
    assert.deepEqual(Object.keys(json(["show", id]).data.manifest.validationCommands).sort(), ["e2e", "lint"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validation.env sets placeholder variables for a kind, recorded when the workflow starts", () => {
  const dir = repoWith({ build: node("if (!process.env.NEXT_PUBLIC_API) { console.error('NEXT_PUBLIC_API is not set'); process.exit(1) } console.log('built with', process.env.NEXT_PUBLIC_API)") });
  try {
    const { run, json } = fsIn(dir);
    const build = node("if (!process.env.NEXT_PUBLIC_API) { console.error('NEXT_PUBLIC_API is not set'); process.exit(1) } console.log('built with', process.env.NEXT_PUBLIC_API)");
    const withEnv = (env) => writeFileSync(join(dir, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, validation: { commands: { build: node("if (!process.env.NEXT_PUBLIC_API) { console.error('NEXT_PUBLIC_API is not set'); process.exit(1) } console.log('built with', process.env.NEXT_PUBLIC_API)") }, env } }));
    withEnv({ build: { NEXT_PUBLIC_API: "https://placeholder.example" } });
    approveCommands(dir, { build }, { build: { NEXT_PUBLIC_API: "https://placeholder.example" } });
    const id = quickWorkflow(dir);
    assert.deepEqual(json(["show", id]).data.manifest.validationEnv, { build: { NEXT_PUBLIC_API: "https://placeholder.example" } });
    const r = run(["run-validation", id, "--kinds", "build"]);
    assert.match(r.out, /build: passed \(exit 0 in \d+s with validation.env \(NEXT_PUBLIC_API\)\)/);
    const v = json(["show", id]).data.manifest.validation.at(-1);
    assert.match(readFileSync(join(dir, v.log), "utf8"), /built with https:\/\/placeholder\.example/);
    // Another value is a change to what runs: refused, then adopted with approval and run again (not reused).
    withEnv({ build: { NEXT_PUBLIC_API: "https://other.example" } });
    assert.match(run(["run-validation", id, "--kinds", "build"]).err, /changed since the workflow started \(build\)/);
    assert.match(run(["run-validation", id, "--kinds", "build", "--user-approved"]).out, /build: passed \(exit 0/);
    withEnv({});
    const plain = run(["run-validation", id, "--kinds", "build", "--user-approved"]);
    assert.match(plain.out, /build: failed .*\n  last lines:\n    NEXT_PUBLIC_API is not set/);
    assert.equal(json(["show", id]).data.manifest.validationEnv, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("treeSnapshot sees an edit to a file that already had changes, and ignores e2e report folders (ADR-0036)", () => {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-snapshot-"));
  try {
    const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
    git("init", "-q");
    writeFileSync(join(dir, "a.ts"), "1\n");
    git("add", ".");
    git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
    writeFileSync(join(dir, "a.ts"), "2\n"); // the change under review
    mkdirSync(join(dir, "test-results"));
    writeFileSync(join(dir, "test-results", "last.json"), "{}");
    mkdirSync(join(dir, ".fabwright"));
    writeFileSync(join(dir, ".fabwright", "x.json"), "{}");
    const before = treeSnapshot(dir);
    assert.deepEqual(Object.keys(before.files).sort(), ["a.ts", "test-results/last.json"]);
    assert.deepEqual(snapshotChanges(before, treeSnapshot(dir)), []);
    writeFileSync(join(dir, "a.ts"), "3\n"); // still " M a.ts" for git status, but changed
    writeFileSync(join(dir, "test-results", "last.json"), "{\"run\":2}");
    writeFileSync(join(dir, ".fabwright", "x.json"), "{\"y\":1}");
    writeFileSync(join(dir, "new.ts"), "x");
    assert.deepEqual(snapshotChanges(before, treeSnapshot(dir)), ["a.ts", "new.ts"]);
    assert.equal(treeSnapshot(join(tmpdir(), "fabwright-no-such-dir-x")), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
