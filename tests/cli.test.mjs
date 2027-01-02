import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let repo, installed, cli;

before(() => {
  repo = mkdtempSync(join(tmpdir(), "fabwright-cli-repo-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  // Simulate an installed plugin: a copy outside any package.json with "type": "module".
  installed = mkdtempSync(join(tmpdir(), "fabwright-cli-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(installed, { recursive: true, force: true });
});

function fs(args, input) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(cli, [...args, "--root", repo], { encoding: "utf8", input, env });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const json = (args, input) => {
  const r = fs([...args, "--json"], input);
  return { ...r, data: r.out ? JSON.parse(r.out) : null };
};
const file = (name, value) => {
  const p = join(repo, name);
  writeFileSync(p, JSON.stringify(value));
  return p;
};
const scores = (over = {}) => Object.fromEntries(DIMENSIONS.map((d) => [d, over[d] ?? 0]));

test("launcher runs as an installed plugin and shows usage", () => {
  assert.equal(fs([]).code, 2);
  assert.match(fs(["help"]).out, /fabwright-state <command>/);
  assert.equal(fs(["frobnicate"]).code, 2);
});

test("STANDARD workflow through the CLI, with validation at every write", () => {
  const { data: created } = json(["new", "--title", "Order filters", "--request", "Add a status filter to the orders list"]);
  const id = created.id;
  assert.match(id, /^wf-\d{8}-order-filters$/);
  assert.ok(existsSync(join(repo, ".fabwright", "workflows", id, "manifest.json")));
  // The request is also a file, verbatim, so briefs can point to it.
  assert.equal(readFileSync(join(repo, ".fabwright", "workflows", id, "request.md"), "utf8"), "Add a status filter to the orders list\n");
  assert.equal(json(["show", id]).data.manifest.artifacts.request, `.fabwright/workflows/${id}/request.md`);

  const c = json(["classify", id, "--file", file("c.json", { scores: scores({ scope: 1, components: 1, risk: 1, testing: 1, complexity: 1 }), confidence: "high", rationale: "API + UI" })]);
  assert.equal(c.data.classification.mode, "standard");

  // Reason is mandatory; illegal transitions exit 1.
  assert.equal(fs(["transition", id, "planning"]).code, 2);
  const bad = fs(["transition", id, "completed", "--reason", "skip"]);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /not allowed/);
  assert.equal(fs(["transition", id, "planning", "--reason", "classified standard"]).code, 0);

  const cyclic = [
    { id: "T1", title: "api", role: "backend-worker", dependsOn: ["T2"], status: "pending", scope: { files: ["src/**"] }, acceptanceCriteria: ["a"] },
    { id: "T2", title: "ui", role: "frontend-worker", dependsOn: ["T1"], status: "pending", scope: { files: ["web/**"] }, acceptanceCriteria: ["b"] },
  ];
  const r1 = fs(["tasks", id, "--file", file("t.json", cyclic)]);
  assert.equal(r1.code, 1);
  assert.match(r1.err, /cycle/);

  const tasks = [
    { id: "T1", title: "api", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["src/**"] }, acceptanceCriteria: ["AC-1: filter param"] },
    { id: "T2", title: "ui", role: "frontend-worker", dependsOn: [], status: "pending", scope: { files: ["web/**"] }, acceptanceCriteria: ["dropdown"] },
  ];
  // Scope warnings go to stderr and do not refuse the plan.
  const escaped = fs(["tasks", id, "--file", file("t.json", [{ ...tasks[0], scope: { files: ["src/app/[[]slug]/page.tsx"] } }, tasks[1]])]);
  assert.equal(escaped.code, 0);
  assert.match(escaped.err, /T1 scope "src\/app\/\[\[\]slug\]\/page\.tsx": brackets are literal/);
  const quiet = fs(["tasks", id, "--file", file("t.json", tasks)]);
  assert.equal(quiet.code, 0);
  assert.equal(quiet.err, "");
  assert.equal(fs(["transition", id, "executing", "--reason", "plan approved by user"]).code, 0);

  const next = json(["next", id]);
  assert.deepEqual(next.data.tasks, ["T1", "T2"]);

  for (const t of ["T1", "T2"]) assert.equal(fs(["task", id, t, "--status", "running", "--agent", `fabwright:${t === "T1" ? "backend" : "frontend"}-worker`, "--model", "sonnet"]).code, 0);

  // Worker report: undeclared out-of-scope file is rejected.
  const report = { schemaVersion: 1, taskId: "T1", attempt: 1, agent: "fabwright:backend-worker", status: "completed", summary: "done",
    filesChanged: [{ path: "src/orders.ts", change: "modified" }, { path: "web/x.ts", change: "modified" }], tests: [], scopeDeviations: [] };
  const rej = fs(["report", id, "T1", "--file", "-"], JSON.stringify(report));
  assert.equal(rej.code, 1);
  assert.match(rej.err, /outside task scope/);
  report.filesChanged.pop();
  assert.equal(fs(["report", id, "T1", "--file", "-"], JSON.stringify(report)).code, 0);
  assert.ok(existsSync(join(repo, ".fabwright", "workflows", id, "reports", "T1-1.json")));

  for (const t of ["T1", "T2"]) assert.equal(fs(["task", id, t, "--status", "completed", "--result", "ok"]).code, 0);
  assert.equal(json(["next", id]).data.action, "review");
  assert.equal(fs(["transition", id, "reviewing", "--reason", "all tasks completed"]).code, 0);

  const rev = { schemaVersion: 1, kind: "code", reviewer: "fabwright:code-reviewer", attempt: 1, outcome: "APPROVED",
    independence: { independent: true, implementedBy: ["fabwright:backend-worker", "fabwright:frontend-worker"] },
    subject: { taskIds: ["T1", "T2"] }, findings: [], validationStatus: { status: "passed" } };
  // A reviewer claiming independence while being an implementer is rejected.
  const selfRev = json(["review", id, "--file", "-"], JSON.stringify({ ...rev, reviewer: "fabwright:backend-worker" }));
  assert.equal(selfRev.code, 1);
  assert.match(JSON.stringify(selfRev.data.errors), /not independent/);
  // Independence is checked against the manifest, not only the report's own list.
  const missing = json(["review", id, "--file", "-"], JSON.stringify({ ...rev, independence: { independent: true, implementedBy: ["fabwright:backend-worker"] } }));
  assert.equal(missing.code, 1);
  assert.match(JSON.stringify(missing.data.errors), /missing implementers.*frontend-worker/);
  const hidden = json(["review", id, "--file", "-"], JSON.stringify({ ...rev, reviewer: "fabwright:frontend-worker", independence: { independent: true, implementedBy: ["fabwright:backend-worker"] } }));
  assert.equal(hidden.code, 1);
  assert.match(JSON.stringify(hidden.data.errors), /ran a reviewed task/);
  // A testing finding about a criterion of the tasks is at least medium, and that criterion is not met (ADR-0028).
  const untested = json(["review", id, "--file", "-"], JSON.stringify({ ...rev, outcome: "APPROVED_WITH_WARNINGS",
    requirementsCoverage: [{ ref: "AC-1", status: "met" }],
    findings: [{ id: "F1", severity: "low", category: "testing", description: "AC-1 has no test", evidence: "src/orders.test.ts", required: false }] }));
  assert.equal(untested.code, 1);
  assert.match(JSON.stringify(untested.data.errors), /F1 is a testing finding about AC-1.*without a taskId.*without a suggestedChange.*AC-1 is met while test finding F1/);
  // review-start prints the round, routes and implementers, and records the tree; a reviewer's edit discards its report (ADR-0036).
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "orders.ts"), "export const a = 1;\n");
  const start = json(["review-start", id]);
  assert.equal(start.code, 0);
  assert.equal(start.data.round, 1);
  assert.deepEqual(start.data.kinds, ["code"]);
  assert.deepEqual(start.data.implementedBy.sort(), ["fabwright:backend-worker", "fabwright:frontend-worker"]);
  assert.equal(start.data.routes[0].agent, "fabwright:code-reviewer");
  assert.match(fs(["review-start", id]).out, /review round 1 of 3; required: code\n[\s\S]*untracked files for the brief: [^\n]*src\/orders\.ts[\s\S]*\ncode review: agent fabwright:code-reviewer/);
  writeFileSync(join(repo, "src", "orders.ts"), "export const a = 2;\n");
  const touched = fs(["review", id, "--file", "-"], JSON.stringify(rev));
  assert.equal(touched.code, 1);
  assert.match(touched.err, /working tree changed after review-start, so this review is discarded: src\/orders\.ts/);
  assert.equal(json(["show", id]).data.manifest.review.attempts, 0, "nothing recorded");
  assert.equal(fs(["review-start", id]).code, 0);
  const ok = json(["review", id, "--file", "-"], JSON.stringify(rev));
  assert.equal(ok.data.decision.action, "integrate");

  assert.equal(fs(["transition", id, "integrating", "--reason", "code review approved"]).code, 0);
  assert.equal(fs(["review-start", id]).code, 1, "only while reviewing");
  assert.equal(fs(["validation", id, "--kind", "test", "--command", "npm test", "--status", "passed", "--exit", "0"]).code, 0);
  mkdirSync(join(repo, ".fabwright", "workflows", id), { recursive: true });
  const reportFile = join(repo, ".fabwright", "workflows", id, "final-report.md");
  assert.equal(fs(["artifact", id, "finalReport", `.fabwright/workflows/${id}/final-report.md`]).code, 0);
  assert.equal(fs(["artifact", id, "finalReport", "../outside.md"]).code, 1, "paths outside the repo are rejected");
  assert.match(fs(["transition", id, "completed", "--reason", "final validation passed"]).err, /final-report\.md not found/);
  // An issue recorded after the report makes it stale; the rewritten report must name it.
  writeFileSync(reportFile, "# Final Report\n\nStatus: COMPLETED\n");
  assert.equal(fs(["issue", id, "--severity", "low", "--source", "orchestrator", "--description", "follow-up"]).code, 0);
  assert.match(fs(["transition", id, "completed", "--reason", "done"]).err, /predates later changes: issues changed \(I1 added\)/);
  assert.equal(fs(["artifact", id, "finalReport", `.fabwright/workflows/${id}/final-report.md`]).code, 0);
  assert.match(fs(["transition", id, "completed", "--reason", "done"]).err, /does not mention unresolved issue\(s\) I1/);
  writeFileSync(reportFile, "# Final Report\n\nStatus: COMPLETED\n\n## Open issues\n- `I1` (low): follow-up\n");
  assert.equal(fs(["transition", id, "completed", "--reason", "final validation passed"]).code, 0);

  const shown = json(["show", id]);
  assert.equal(shown.data.manifest.status, "completed");
  assert.equal(fs(["validate"]).code, 0);
});

test("discovery pause is visible to resume-summary", () => {
  const { data } = json(["new", "--title", "Refund ledger", "--request", "Partial refunds"]);
  json(["classify", data.id, "--file", file("c2.json", { scores: scores({ architecturalImpact: 2 }), confidence: "high", rationale: "new ledger model" })]);
  assert.equal(fs(["transition", data.id, "discovering", "--reason", "classified full_spec"]).code, 0);
  fs(["provider", data.id, "discovery", "--requested", "grill-with-docs", "--status", "pending"]);
  fs(["block", data.id, "--kind", "discovery_session", "--detail", "user to run /grill-with-docs"]);
  const s = fs(["resume-summary"]);
  assert.match(s.out, /FULL-SPEC\] DISCOVERING .*waiting on discovery_session.*next: wait/);
  const refused = fs(["transition", data.id, "specifying", "--reason", "skip discovery"]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /discovery summary incomplete|discovery is not completed/);
});

test("a corrupted manifest is reported, never silently used", () => {
  const { data } = json(["new", "--title", "Broken", "--request", "x"]);
  const p = join(repo, ".fabwright", "workflows", data.id, "manifest.json");
  const m = JSON.parse(readFileSync(p, "utf8"));
  m.status = "done";
  writeFileSync(p, JSON.stringify(m));
  const v = fs(["validate", data.id]);
  assert.equal(v.code, 1);
  assert.match(v.out, /must be one of/);
  assert.equal(fs(["transition", data.id, "planning", "--reason", "x"]).code, 1);
  assert.match(fs(["list"]).out, /BROKEN/);
});

test("invalid repo config falls back to defaults and is reported", () => {
  mkdirSync(join(repo, ".fabwright"), { recursive: true });
  writeFileSync(join(repo, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, review: { maxIterations: 99 } }));
  const r = json(["config"]);
  assert.equal(r.code, 1);
  assert.equal(r.data.config.review.maxIterations, 3);
  assert.ok(r.data.errors.length > 0);
  rmSync(join(repo, ".fabwright", "config.json"));
});

test("validation records: unconfigured kinds need no command; 'null' is refused", () => {
  const { data } = json(["new", "--title", "Validation records", "--request", "x"]);
  assert.equal(fs(["validation", data.id, "--kind", "lint", "--command", "null", "--status", "skipped"]).code, 2);
  assert.equal(fs(["validation", data.id, "--kind", "test", "--status", "passed"]).code, 2, "passed needs a command");
  const r = json(["validation", data.id, "--kind", "lint", "--status", "skipped"]);
  assert.equal(r.data.command, "lint: not configured");
  json(["validation", data.id, "--kind", "build", "--status", "skipped"]);
  const m = json(["show", data.id]).data.manifest;
  assert.deepEqual(m.validation.map((v) => v.command), ["lint: not configured", "build: not configured"], "distinct entries");
});

test("request text is stored verbatim from stdin", () => {
  const text = 'Keep "quotes", $vars and `ticks`\nsecond line';
  const r = json(["new", "--title", "Verbatim", "--request-file", "-"], text);
  assert.equal(json(["show", r.data.id]).data.manifest.request, text);
  assert.equal(fs(["new", "--title", "Empty", "--request-file", "-"], "  ").code, 2);
});

test("inbox files are consumed on success and kept on rejection", () => {
  const { data } = json(["new", "--title", "Inbox", "--request", "x"]);
  const inbox = join(repo, ".fabwright", "workflows", data.id, "inbox");
  mkdirSync(inbox, { recursive: true });
  const bad = join(inbox, "classification.json");
  writeFileSync(bad, JSON.stringify({ scores: { scope: 9 }, confidence: "high", rationale: "x" }));
  assert.equal(fs(["classify", data.id, "--file", bad]).code, 1);
  assert.ok(existsSync(bad), "rejected input is kept for fixing");
  writeFileSync(bad, JSON.stringify({ scores: scores(), confidence: "high", rationale: "tiny" }));
  assert.equal(fs(["classify", data.id, "--file", bad]).code, 0);
  assert.ok(!existsSync(bad), "accepted input is deleted");
  assert.ok(!existsSync(inbox), "empty inbox directory is removed");
  const outside = file("keep.json", { scores: scores(), confidence: "high", rationale: "x" });
  const other = json(["new", "--title", "Inbox other", "--request", "x"]).data.id;
  assert.equal(fs(["classify", other, "--file", outside]).code, 0);
  assert.ok(existsSync(outside), "files outside an inbox are never deleted");
});

test("route resolves agent and model alias per role", () => {
  assert.deepEqual(json(["route", "backend-worker"]).data, { role: "backend-worker", agent: "fabwright:backend-worker", kind: "worker", model: "sonnet", mode: null, effort: null, baseEffort: null });
  assert.equal(json(["route", "code-reviewer"]).data.model, "opus");
  assert.equal(fs(["route", "nope"]).code, 1);
});

test("route gives the effort for the workflow's mode, and none without a workflow", () => {
  assert.equal(json(["route", "backend-worker"]).data.effort, null);
  const id = json(["new", "--title", "Effort quick", "--request", "x"]).data.id;
  json(["classify", id, "--file", file("eq.json", { scores: scores(), confidence: "high", rationale: "tiny" })]);
  const r = json(["route", "backend-worker", id]).data;
  assert.equal(r.mode, "quick");
  assert.equal(r.effort, "low");
  assert.equal(json(["route", "code-reviewer", id]).data.effort, "medium");
  assert.match(fs(["route", "backend-worker"]).out, /omit the effort parameter/);
});

test("route --task raises the effort one level for a task that has run before", () => {
  const id = json(["new", "--title", "Effort retry", "--request", "x"]).data.id;
  json(["classify", id, "--file", file("er.json", { scores: scores({ scope: 2, complexity: 2, risk: 1 }), confidence: "high", rationale: "std" })]);
  assert.equal(fs(["transition", id, "planning", "--reason", "classified standard"]).code, 0);
  const tasks = [{ id: "T1", title: "api", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["src/**"] }, acceptanceCriteria: ["a"] }];
  assert.equal(fs(["tasks", id, "--file", file("er-t.json", tasks)]).code, 0);
  assert.equal(fs(["transition", id, "executing", "--reason", "plan approved by user"]).code, 0);

  const first = json(["route", "backend-worker", id, "--task", "T1"]).data;
  assert.equal(first.mode, "standard");
  assert.deepEqual([first.baseEffort, first.effort], ["medium", "medium"], "first attempt: the mode's level");
  assert.equal(fs(["task", id, "T1", "--status", "running", "--agent", "fabwright:backend-worker", "--model", "sonnet", "--effort", "medium"]).code, 0);
  assert.equal(fs(["task", id, "T1", "--status", "failed", "--result", "tests fail"]).code, 0);
  assert.equal(fs(["task", id, "T1", "--status", "pending"]).code, 0);

  const retry = json(["route", "backend-worker", id, "--task", "T1"]).data;
  assert.deepEqual([retry.baseEffort, retry.effort], ["medium", "high"], "retry: one level up");
  assert.match(fs(["route", "backend-worker", id, "--task", "T1"]).out, /raised from medium: attempt 2/);
  assert.equal(json(["route", "backend-worker", id]).data.effort, "medium", "without --task: the mode's level");
  assert.equal(fs(["route", "backend-worker", id, "--task", "T9"]).code, 1, "unknown task");

  // A dependant reopened because T1 changed re-checks its work at the mode's level (ADR-0018, amendment).
  const more = [...tasks, { id: "T2", title: "route", role: "backend-worker", dependsOn: ["T1"], status: "pending", scope: { files: ["app/**"] }, acceptanceCriteria: ["b"] }];
  const path = join(repo, ".fabwright", "workflows", id, "manifest.json");
  const m = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...m, tasks: more.map((t) => ({ ...t, status: "completed", attempts: 1 })) }));
  assert.equal(fs(["task", id, "T1", "--status", "pending"]).code, 0);
  assert.equal(fs(["start", id, "T1"]).code, 0);
  assert.equal(fs(["task", id, "T1", "--status", "completed", "--result", "fixed"]).code, 0);
  const recheck = fs(["start", id, "T2"]);
  assert.match(recheck.out, /T2 running \(attempt 2\): Agent call: agent fabwright:backend-worker  model sonnet  effort medium \(not raised: attempt 2 re-checks the task after T1 changed\)/);
  assert.equal(fs(["route", "backend-worker", "--task", "T1"]).code, 2, "--task needs the workflow ID");
});

test("new records the git HEAD as baseRef when available", () => {
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: repo });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  const { data } = json(["new", "--title", "Base ref", "--request", "x"]);
  assert.equal(json(["show", data.id]).data.manifest.baseRef, head);
});

test("new records the branch and warns about uncommitted changes; completed notes a branch change", () => {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-cli-branch-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, stdio: "pipe" });
  const run = (...a) => spawnSync(cli, [...a, "--root", dir], { encoding: "utf8" });
  try {
    git("init", "-q", "-b", "trunk");
    writeFileSync(join(dir, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "initial");
    mkdirSync(join(dir, ".fabwright"));
    writeFileSync(join(dir, ".fabwright", "config.json"), '{ "schemaVersion": 1 }\n');
    writeFileSync(join(dir, "notes.txt"), "untracked\n");
    const clean = run("new", "--title", "Clean", "--request", "r");
    assert.equal(clean.stderr, "", ".fabwright/ and untracked files do not count");
    writeFileSync(join(dir, "a.txt"), "b\n");
    const dirty = run("new", "--title", "Dirty", "--request", "r");
    assert.equal(dirty.status, 0);
    assert.match(dirty.stdout.trim(), /^wf-\d{8}-dirty$/, "stdout is the ID alone");
    assert.match(dirty.stderr, /1 tracked file\(s\) with uncommitted changes.*a\.txt/);

    const id = clean.stdout.trim();
    const path = join(dir, ".fabwright", "workflows", id, "manifest.json");
    const m = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(m.branch, "trunk");
    writeFileSync(path, JSON.stringify({ ...m, status: "integrating", artifacts: { finalReport: "r.md" } }));
    writeFileSync(join(dir, "r.md"), "# Final Report\n");
    git("checkout", "-q", "-b", "other");
    assert.match(run("transition", id, "completed", "--reason", "done").stdout, /checkout is on other; the workflow started on trunk/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("new records --ref and the paths that changed before the workflow; ref shows, sets and clears it (ADR-0033)", () => {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-cli-ref-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, stdio: "pipe" });
  const run = (...a) => spawnSync(cli, [...a, "--root", dir], { encoding: "utf8" });
  const manifest = (id) => JSON.parse(readFileSync(join(dir, ".fabwright", "workflows", id, "manifest.json"), "utf8"));
  try {
    git("init", "-q", "-b", "trunk");
    writeFileSync(join(dir, "a.txt"), "a\n");
    writeFileSync(join(dir, "old name.txt"), "o\n");
    git("add", ".");
    git("commit", "-q", "-m", "initial");
    mkdirSync(join(dir, ".fabwright"));
    writeFileSync(join(dir, ".fabwright", "config.json"), '{ "schemaVersion": 1 }\n');

    const clean = run("new", "--title", "Clean", "--request", "r");
    assert.deepEqual(manifest(clean.stdout.trim()).preexisting, [], "a clean checkout records an empty list");
    assert.equal(manifest(clean.stdout.trim()).ref, undefined);

    writeFileSync(join(dir, "a.txt"), "b\n");
    git("mv", "old name.txt", "new name.txt");
    mkdirSync(join(dir, "scratch"));
    writeFileSync(join(dir, "scratch", "x.txt"), "x\n");
    const r = run("new", "--title", "Dirty", "--request", "r", "--ref", "SPK-994", "--json");
    assert.equal(r.status, 0, r.stderr);
    const id = JSON.parse(r.stdout).id;
    assert.equal(JSON.parse(r.stdout).ref, "SPK-994");
    const m = manifest(id);
    assert.equal(m.ref, "SPK-994");
    assert.deepEqual([...m.preexisting].sort(), ["a.txt", "new name.txt", "old name.txt", "scratch/"]);
    assert.match(r.stderr, /3 tracked file\(s\) with uncommitted changes/, "untracked paths are recorded but not warned about");

    assert.match(run("show", id).stdout, /\nref: SPK-994\n/);
    assert.equal(run("ref", id).stdout.trim(), "SPK-994");
    assert.equal(run("ref", id, "#123").status, 0);
    assert.equal(manifest(id).ref, "#123");
    assert.notEqual(run("ref", id, "a b").status, 0);
    assert.equal(manifest(id).ref, "#123", "a refused ref leaves the manifest as it was");
    assert.equal(run("ref", id, "--clear").status, 0);
    assert.equal(manifest(id).ref, undefined);
    assert.equal(run("ref", id).stdout.trim(), "no ref");

    const bad = run("new", "--title", "Bad", "--request", "r", "--ref", "--force");
    assert.notEqual(bad.status, 0, "--ref followed by an option is a usage error");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("review stores the findings to polish and prints the decision", () => {
  const { data: { id } } = json(["new", "--title", "Polish", "--request", "r"]);
  fs(["classify", id, "--file", file("c.json", { scores: scores({ scope: 1, components: 1, risk: 1, testing: 1, complexity: 1 }), confidence: "high", rationale: "r" })]);
  const path = join(repo, ".fabwright", "workflows", id, "manifest.json");
  const m = JSON.parse(readFileSync(path, "utf8"));
  const task = { id: "T1", title: "t", role: "backend-worker", dependsOn: [], status: "completed", scope: { files: ["src/**"] }, acceptanceCriteria: ["a"],
    attempts: 1, assignment: { agent: "fabwright:backend-worker", model: "sonnet", effort: "medium" }, implementedBy: ["fabwright:backend-worker"] };
  writeFileSync(path, JSON.stringify({ ...m, status: "reviewing", tasks: [task] }));
  const rev = { schemaVersion: 1, kind: "code", reviewer: "fabwright:code-reviewer", attempt: 1, outcome: "APPROVED_WITH_WARNINGS",
    independence: { independent: true, implementedBy: ["fabwright:backend-worker"] }, subject: { taskIds: ["T1"] }, validationStatus: { status: "passed" },
    findings: [{ id: "F1", severity: "medium", category: "correctness", description: "d", evidence: "src/a.js:1", required: false, suggestedChange: "c", taskId: "T1" }] };
  const r = json(["review", id, "--file", "-"], JSON.stringify(rev));
  assert.equal(r.code, 0, r.err);
  assert.equal(r.data.decision.action, "polish");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).review.history[0].polish, [{ finding: "F1", taskId: "T1" }]);
  assert.equal(fs(["transition", id, "executing", "--reason", "polish after review round 1: F1"]).code, 0);
  assert.equal(fs(["task", id, "T1", "--status", "pending"]).code, 0);
  const self = fs(["start", id, "T1", "--orchestrator"]);
  assert.equal(self.code, 1);
  assert.match(self.err, /implemented by fabwright:backend-worker and review round 1 has run since: send it back to its worker/);
  assert.match(fs(["start", id, "T1"]).out, /T1 running \(attempt 2\): Agent call: agent fabwright:backend-worker/);
  assert.equal(fs(["task", id, "T1", "--status", "completed", "--result", "F1 fixed"]).code, 0);
  assert.equal(fs(["transition", id, "reviewing", "--reason", "polish done"]).code, 0);
  const early = fs(["transition", id, "integrating", "--reason", "skip the polish review"]);
  assert.equal(early.code, 1);
  assert.match(early.err, /polish of review round 1 has not been reviewed: record a code review as round 2 first/);
  assert.match(fs(["next", id]).out, /await_reviews.*round 2: a code review of the polished findings only/);
});

test("a missing input file is a clean rejection, not a crash", () => {
  const { data } = json(["new", "--title", "Missing input", "--request", "x"]);
  const r = fs(["classify", data.id, "--file", join(repo, "nope.json")]);
  assert.equal(r.code, 1);
  assert.match(r.err, /cannot read input .*file not found/);
  assert.doesNotMatch(r.err, /at readFileSync/);
});

test("FULL-SPEC gates: provider evidence, discovery summary, spec completeness, FR coverage", () => {
  const { data } = json(["new", "--title", "Gates", "--request", "Partial refunds"]);
  const id = data.id;
  const dir = join(repo, ".fabwright", "workflows", id);
  json(["classify", id, "--file", file("cg.json", { scores: scores({ architecturalImpact: 2 }), confidence: "high", rationale: "new model" })]);
  fs(["transition", id, "discovering", "--reason", "full_spec"]);
  const noEv = fs(["provider", id, "discovery", "--requested", "grill-with-docs", "--used", "grill-with-docs", "--status", "completed"]);
  assert.equal(noEv.code, 1);
  assert.match(noEv.err, /requires --evidence/);
  assert.equal(fs(["provider", id, "discovery", "--requested", "grill-with-docs", "--used", "grill-with-docs", "--status", "completed", "--evidence", "GLOSSARY.md added"]).code, 0);
  assert.match(fs(["transition", id, "specifying", "--reason", "x"]).err, /no discoverySummary/);
  const summary = ["Provider", "Decisions", "Vocabulary", "Behaviour", "Constraints and assumptions", "Scope", "Non-blocking open questions", "Blocking open questions", "Docs changed"]
    .map((h) => `## ${h}\n${h === "Blocking open questions" ? "None" : "- grill-with-docs: x"}\n`).join("\n");
  writeFileSync(join(dir, "discovery-summary.md"), summary);
  fs(["artifact", id, "discoverySummary", `.fabwright/workflows/${id}/discovery-summary.md`]);
  assert.equal(fs(["discovery-check", id]).code, 0);
  assert.equal(fs(["transition", id, "specifying", "--reason", "discovery completed"]).code, 0);
  fs(["provider", id, "specification", "--requested", "auto", "--used", "local", "--status", "completed", "--evidence", "local template"]);
  const spec = readFileSync(new URL("./fixtures/spec/local-complete.md", import.meta.url), "utf8");
  writeFileSync(join(dir, "spec.md"), spec.replace("### Out of scope", "### Later"));
  fs(["artifact", id, "spec", `.fabwright/workflows/${id}/spec.md`]);
  const bad = fs(["transition", id, "planning", "--reason", "spec done"]);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /spec completeness check failed[\s\S]*Out of scope/);
  writeFileSync(join(dir, "spec.md"), spec);
  assert.match(fs(["spec-check", id]).out, /spec complete: 2 FR, 1 NFR, 2 AC/);
  assert.equal(fs(["transition", id, "planning", "--reason", "spec approved"]).code, 0);
  const tasks = [{ id: "T1", title: "refund api", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["src/**"] }, requirementRefs: ["FR-1"], acceptanceCriteria: ["AC-1"] }];
  const r = fs(["tasks", id, "--file", file("tg.json", tasks)]);
  assert.equal(r.code, 1);
  assert.match(r.err, /FR-2 is not referenced by any task/);
  tasks[0].requirementRefs.push("FR-2");
  assert.equal(fs(["tasks", id, "--file", file("tg.json", tasks)]).code, 0);
});

test("providers command reports detection without side effects", () => {
  const r = json(["providers"]);
  assert.equal(r.code, 0);
  assert.equal(r.data.specification.selected.provider, "local");
  assert.equal(r.data.discovery.configured, "native", "the default needs nothing installed (ADR-0043)");
  assert.equal(r.data.discovery.grillWithDocs, null, "the skill is not looked for unless it is configured");
  assert.doesNotMatch(fs(["providers"]).out, /grill|install/);
  mkdirSync(join(repo, ".fabwright"), { recursive: true });
  writeFileSync(join(repo, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, discovery: { provider: "grill-with-docs" } }));
  try {
    assert.ok("available" in json(["providers"]).data.discovery.grillWithDocs);
    assert.match(fs(["providers"]).out, /grill-with-docs: /);
  } finally {
    rmSync(join(repo, ".fabwright", "config.json"));
  }
});

test("provider records requested from the current config, not a stale --requested", () => {
  // Phase 11: the config changed mid-session and the orchestrator reused an
  // earlier `providers` output, recording "auto" while the config said "local".
  const { data } = json(["new", "--title", "Stale provider", "--request", "x"]);
  mkdirSync(join(repo, ".fabwright"), { recursive: true });
  writeFileSync(join(repo, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, specification: { provider: "local" } }));
  try {
    const r = fs(["provider", data.id, "specification", "--requested", "auto", "--status", "in_progress"]);
    assert.equal(r.code, 0);
    assert.match(r.out, /--requested auto ignored/);
    const m = JSON.parse(readFileSync(join(repo, ".fabwright", "workflows", data.id, "manifest.json"), "utf8"));
    assert.equal(m.providers.specification.requested, "local");
    // Omitting --requested on a later call keeps the recorded value.
    fs(["provider", data.id, "specification", "--used", "local", "--status", "completed", "--evidence", "local template"]);
    const m2 = JSON.parse(readFileSync(join(repo, ".fabwright", "workflows", data.id, "manifest.json"), "utf8"));
    assert.equal(m2.providers.specification.requested, "local");
    assert.equal(m2.providers.specification.used, "local");
  } finally {
    rmSync(join(repo, ".fabwright", "config.json"));
  }
});

test("from a nested git repository, workflows go to the installed outer root", () => {
  // A monorepo app with its own .git inside a repository where Fabwright is installed.
  const outer = mkdtempSync(join(tmpdir(), "fabwright-cli-outer-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: outer });
    mkdirSync(join(outer, ".fabwright"));
    writeFileSync(join(outer, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1 }));
    const nested = join(outer, "packages", "web");
    mkdirSync(join(nested, "components"), { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: nested });
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync(cli, ["new", "--title", "Nested", "--request", "x"], { cwd: join(nested, "components"), encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.trim();
    assert.ok(existsSync(join(outer, ".fabwright", "workflows", id, "manifest.json")));
    assert.equal(existsSync(join(nested, ".fabwright")), false, "no orphan workflow in the nested repository");

    // Without an installed root, the git toplevel is still used.
    rmSync(join(outer, ".fabwright"), { recursive: true, force: true });
    const r2 = spawnSync(cli, ["new", "--title", "Plain", "--request", "x"], { cwd: join(nested, "components"), encoding: "utf8", env });
    assert.equal(r2.status, 0, r2.stderr);
    assert.ok(existsSync(join(nested, ".fabwright", "workflows", r2.stdout.trim(), "manifest.json")));
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});

test("guide serves core procedures and refuses traversal", () => {
  assert.match(fs(["guide"]).out, /workflows\/quick/);
  assert.match(fs(["guide", "workflows/quick"]).out, /^# QUICK Workflow/);
  assert.equal(fs(["guide", "../lib/state"]).code, 1);
  for (const name of ["probe", "agents/probes"]) {
    const r = fs(["guide", name]);
    assert.equal(r.code, 1);
    assert.match(r.err, /it is a command:\n {2}probe ID --tests F,F [\s\S]*\(ADR-0039\)$/, "a command's name answers with its usage only");
  }
  assert.equal(fs(["guide", "schemas/task.schema.json"]).code, 1);
});

test("from a worktree inside the main checkout, workflows stay in the worktree", () => {
  // `claude --worktree` puts the worktree at .claude/worktrees/<name>/ in the main checkout.
  const main = mkdtempSync(join(tmpdir(), "fabwright-cli-wt-"));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: main, stdio: "ignore" });
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "init");
    git("worktree", "add", "-q", join(".claude", "worktrees", "s"), "-b", "worktree-s");
    const wt = join(main, ".claude", "worktrees", "s");
    mkdirSync(join(wt, "src"));
    // Installed in the main checkout, but not in the commit the worktree started from.
    mkdirSync(join(main, ".fabwright"));
    writeFileSync(join(main, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1 }));
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync(cli, ["new", "--title", "Worktree", "--request", "x"], { cwd: join(wt, "src"), encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(wt, ".fabwright", "workflows", r.stdout.trim(), "manifest.json")));
    assert.equal(existsSync(join(main, ".fabwright", "workflows")), false, "nothing written to the main checkout");

    // $CLAUDE_PROJECT_DIR still names the main checkout in a worktree session: it is ignored.
    const r2 = spawnSync(cli, ["new", "--title", "Worktree two", "--request", "x"], { cwd: join(wt, "src"), encoding: "utf8", env: { ...env, CLAUDE_PROJECT_DIR: main } });
    assert.equal(r2.status, 0, r2.stderr);
    assert.ok(existsSync(join(wt, ".fabwright", "workflows", r2.stdout.trim(), "manifest.json")));
    assert.equal(existsSync(join(main, ".fabwright", "workflows")), false, "nothing written to the main checkout");
  } finally {
    rmSync(main, { recursive: true, force: true });
  }
});

test("validation records e2e evidence paths, checked and normalised", () => {
  const { data: created } = json(["new", "--title", "E2E evidence", "--request", "Record e2e evidence"]);
  const id = created.id;
  mkdirSync(join(repo, "playwright-report"), { recursive: true });
  writeFileSync(join(repo, "playwright-report", "index.html"), "<html></html>");
  writeFileSync(join(repo, ".env"), "SECRET=x");

  const ok = json(["validation", id, "--kind", "e2e", "--command", "npm run test:e2e", "--status", "failed", "--exit", "1",
    "--artifact", "./playwright-report/", "--artifact", "playwright-report/index.html", "--artifact", "playwright-report"]);
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(ok.data.artifacts, ["playwright-report", "playwright-report/index.html"], "normalised and de-duplicated");
  assert.equal(ok.data.kind, "e2e");

  const run = (artifact, status = "passed") =>
    fs(["validation", id, "--kind", "e2e", "--command", "npm run test:e2e", "--status", status, "--artifact", artifact]);
  assert.match(run("missing-report").err, /no such file or folder/);
  assert.equal(run("../outside").code, 1, "paths outside the repository are rejected");
  assert.match(run(".env").err, /protectedPaths/);
  assert.match(run("playwright-report", "not_run").err, /needs --status passed or failed/);
  assert.match(fs(["validation", id, "--kind", "e2e", "--status", "skipped", "--artifact", "playwright-report"]).err, /needs --status passed or failed/);
  assert.match(fs(["validation", id, "--kind", "e2e", "--command", "x", "--status", "passed", "--artifact"]).err, /missing --artifact path/);

  const skipped = json(["validation", id, "--kind", "e2e", "--status", "skipped"]);
  assert.equal(skipped.data.command, "e2e: not configured");
  assert.equal(skipped.data.artifacts, undefined, "results without evidence stay valid");
  assert.equal(fs(["validate", id]).code, 0);
});

test("verification records a verifier run, checks its files, and opens issues for not_observed", () => {
  const { data: created } = json(["new", "--title", "Products page", "--request", "Products list page"]);
  const id = created.id;
  assert.equal(json(["classify", id, "--file", file("cq.json", { scores: scores(), confidence: "high", rationale: "one page" })]).data.classification.mode, "quick");
  const criterion = "AC-1: the list shows three products, verified by verifier: open /products";
  const tasks = [{ id: "T1", title: "page", role: "frontend-worker", dependsOn: [], status: "pending", scope: { files: ["web/**"] }, acceptanceCriteria: [criterion] }];
  assert.equal(fs(["tasks", id, "--file", file("tv.json", tasks)]).code, 0);
  assert.equal(fs(["transition", id, "executing", "--reason", "classified QUICK"]).code, 0);
  assert.equal(fs(["task", id, "T1", "--status", "running", "--agent", "orchestrator"]).code, 0);
  assert.equal(fs(["task", id, "T1", "--status", "completed", "--result", "ok"]).code, 0);
  assert.equal(fs(["transition", id, "integrating", "--reason", "T1 done"]).code, 0);

  const base = `.fabwright/workflows/${id}/evidence`;
  const run = { id: "V1", status: "completed", note: `${base}/V1.md`,
    outcomes: [{ ref: "AC-1", status: "not_observed", evidence: [`${base}/V1/ac-1.md`, `${base}/V1/ac-1.png`], detail: "the list is empty" }],
    consoleErrors: ["TypeError: products is undefined"] };
  const missing = fs(["verification", id, "--file", file("v.json", run)]);
  assert.equal(missing.code, 1);
  assert.match(missing.err, /V1\.md: no such file/);

  mkdirSync(join(repo, base, "V1"), { recursive: true });
  for (const p of [`${base}/V1.md`, `${base}/V1/ac-1.md`, `${base}/V1/ac-1.png`]) writeFileSync(join(repo, p), "x");
  assert.equal(fs(["verification", id, "--file", file("v.json", { ...run, outcomes: [{ ...run.outcomes[0], ref: "AC-9" }] })]).code, 1);
  const ok = json(["verification", id, "--file", file("v.json", run)]);
  assert.equal(ok.code, 0, ok.err);
  assert.equal(ok.data.run.outcomes[0].issue, "I1");
  assert.equal(ok.data.next.action, "verify", "a recorded not_observed still needs a decision");
  assert.match(fs(["transition", id, "completed", "--reason", "x"]).err, /did not observe 1 criteria \(I1\)/);
  const shown = json(["show", id]).data.manifest;
  assert.deepEqual(shown.artifacts.verification, [`${base}/V1.md`]);
  assert.equal(shown.issues[0].source, "verifier V1");
  assert.equal(fs(["validate", id]).code, 0);
});
