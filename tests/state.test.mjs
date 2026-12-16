import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "../plugins/fabwright/lib/state.mjs";
import { classify, DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";
import { loadDefaults, resolveConfig } from "../plugins/fabwright/lib/contracts.mjs";

const config = loadDefaults();
const T0 = "2026-11-09T10:00:00.000Z";
const scores = (over = {}) => Object.fromEntries(DIMENSIONS.map((d) => [d, over[d] ?? 0]));
const task = (id, dependsOn = [], files = [`src/${id}/**`], role = "backend-worker") =>
  ({ id, title: `task ${id}`, role, dependsOn, status: "pending", scope: { files }, acceptanceCriteria: ["works"] });
const wf = () => S.createWorkflow({ title: "Add partial refunds", request: "Allow partial refunds", config, now: T0 });
const go = (m, to, extra = {}, c = config) => S.transition(m, to, { reason: `to ${to}`, ...extra }, c);
// (Re)record the final report: it must postdate the last issue, validation and verifier change.
const report = (m) => S.setArtifact(m, "finalReport", ".fabwright/workflows/x/final-report.md");

function classified(mode, over = {}) {
  const sc = { quick: scores(), standard: scores({ scope: 1, components: 1, risk: 1, testing: 1, complexity: 1 }), full_spec: scores({ architecturalImpact: 2 }) }[mode];
  return S.setClassification(wf(), classify({ scores: { ...sc, ...over }, confidence: "high", rationale: "r" }, config));
}

function standardExecuting(tasks = [task("T1"), task("T2", ["T1"])]) {
  let m = go(classified("standard"), "planning");
  m = S.setTasks(m, tasks);
  return go(m, "executing");
}

function completeAll(m) {
  for (const t of m.tasks) {
    m = S.updateTask(m, t.id, { status: "running" }, config);
    m = S.updateTask(m, t.id, { status: "completed" }, config);
  }
  return m;
}

const review = (attempt, outcome, kind = "code", independent = true) =>
  ({ attempt, kind, reviewer: `fabwright:${kind}-reviewer`, outcome, independent, report: `.fabwright/r/${attempt}-${kind}.json` });

// ------------------------------------------------------------ creation

test("createWorkflow produces a valid manifest with a slugged, unique id", () => {
  const m = wf();
  assert.equal(m.id, "wf-20261109-add-partial-refunds");
  assert.equal(m.status, "classifying");
  assert.equal(m.review.maxIterations, 3);
  assert.deepEqual(S.validateManifest(m), []);
  const again = S.workflowId("Add partial refunds", T0, [m.id]);
  assert.equal(again, `${m.id}-2`);
  assert.equal(S.slugify("Reembolso parcial — ação!"), "reembolso-parcial-acao");
});

// ---------------------------------------------------------- transitions

test("disallowed transitions and missing reasons are rejected", () => {
  const m = classified("standard");
  assert.throws(() => go(m, "completed"), /not allowed/);
  assert.throws(() => S.transition(m, "planning", { reason: " " }, config), /specific reason/);
  assert.throws(() => go(m, "bogus"), /unknown status/);
});

test("modes only visit their own stages", () => {
  const q = classified("quick");
  assert.throws(() => go(q, "planning"), /not visited in mode quick/);
  const s = classified("standard");
  assert.throws(() => go(s, "discovering"), /not visited in mode standard/);
  assert.equal(go(classified("full_spec"), "discovering").status, "discovering");
});

test("mode changes only from classifying or replanning, and are recorded", () => {
  let m = S.setTasks(classified("quick"), [task("T1")]);
  m = go(m, "executing");
  assert.throws(() => go(m, "replanning", { mode: "standard" }), /mode can only change/);
  m = go(m, "replanning");
  m = go(m, "planning", { mode: "standard" });
  assert.equal(m.mode, "standard");
  assert.deepEqual(m.history.at(-1).modeChange, { from: "quick", to: "standard" });
});

test("quick may execute straight from classifying; others must plan", () => {
  const q = S.setTasks(classified("quick"), [task("T1")]);
  assert.equal(go(q, "executing").status, "executing");
  assert.throws(() => go(classified("quick"), "executing"), /no tasks defined/);
  assert.throws(() => go(S.setTasks(classified("standard"), [task("T1")]), "executing"), /only quick/);
});

test("discovery must be completed before specifying; spec before planning", () => {
  let m = go(classified("full_spec"), "discovering");
  assert.throws(() => go(m, "specifying"), /discovery is not completed/);
  m = S.setProvider(m, "discovery", { requested: "grill-with-docs", used: "grill-with-docs", status: "completed", evidence: "GLOSSARY.md changed" });
  m = go(m, "specifying");
  assert.throws(() => go(m, "planning"), /no spec artifact/);
  m = S.setArtifact(m, "spec", ".fabwright/workflows/x/spec.md");
  assert.equal(go(m, "planning").status, "planning");
});

/** A full_spec workflow that went through discovery and specification, in planning. */
function fullSpecPlanning(m = go(classified("full_spec"), "discovering")) {
  m = S.setProvider(m, "discovery", { requested: "native", used: "native", status: "completed", evidence: "user confirmed" });
  m = S.setArtifact(go(m, "specifying"), "spec", ".fabwright/workflows/x/spec.md");
  return go(m, "planning");
}

test("full_spec cannot skip discovery and specification from classifying", () => {
  const m = classified("full_spec");
  assert.throws(() => go(m, "planning"), /discovery and specification first/);
  assert.throws(() => go(classified("standard"), "planning", { mode: "full_spec" }), /discovery and specification first/);
  // Recording the results without visiting the stages is not enough.
  const recorded = S.setArtifact(S.setProvider(m, "discovery", { requested: "native", used: "native", status: "completed", evidence: "x" }), "spec", "spec.md");
  assert.throws(() => go(recorded, "planning"), /discovery and specification first/);
  // Choosing a lighter mode is still possible, and recorded.
  assert.equal(go(m, "planning", { mode: "standard" }).history.at(-1).modeChange.to, "standard");
});

test("escalating to full_spec in replanning goes through discovery", () => {
  const m = go(standardExecuting(), "replanning");
  for (const to of ["planning", "executing"]) {
    assert.throws(() => go(m, to, { mode: "full_spec" }), /discovery and specification first/);
  }
  assert.throws(() => go(m, "discovering"), /not visited in mode standard/);
  const planned = fullSpecPlanning(go(m, "discovering", { mode: "full_spec" }));
  assert.equal(planned.status, "planning");
  assert.equal(go(planned, "executing").status, "executing");
});

test("a full_spec workflow that passed the spec gate replans without repeating it", () => {
  const m = go(go(S.setTasks(fullSpecPlanning(), [task("T1")]), "executing"), "replanning");
  assert.equal(go(m, "planning").status, "planning");
  assert.equal(go(m, "executing").status, "executing");
  assert.equal(go(m, "discovering").status, "discovering");
});

test("failed is terminal unless the user approves a resume", () => {
  const m = go(classified("standard"), "failed");
  assert.throws(() => go(m, "replanning"), /requires user approval/);
  assert.equal(go(m, "replanning", { userApproved: true }).status, "replanning");
});

test("cancelled needs user approval, is reachable from any open status, and is final", () => {
  const blocked = S.block(go(classified("full_spec"), "discovering"), "discovery_session", "type /grill-with-docs");
  assert.throws(() => go(blocked, "cancelled"), /requires user approval/);
  const m = go(blocked, "cancelled", { userApproved: true });
  assert.equal(m.status, "cancelled");
  assert.equal(m.blockedOn, null);
  assert.ok(S.TERMINAL.has("cancelled"));
  assert.equal(S.nextAction(m, config).action, "none");
  assert.throws(() => go(m, "replanning", { userApproved: true }), /not allowed/);
  for (const [from, targets] of Object.entries(S.TRANSITIONS)) {
    if (!S.TERMINAL.has(from) || from === "failed") assert.ok(targets.includes("cancelled"), `${from} -> cancelled`);
  }
  assert.equal(go(standardExecuting(), "cancelled", { userApproved: true }).status, "cancelled");
  assert.equal(go(go(classified("quick"), "failed"), "cancelled", { userApproved: true }).status, "cancelled");
});

test("transitions clear blockedOn and append history", () => {
  let m = go(classified("full_spec"), "discovering");
  m = S.block(m, "discovery_session", "type /grill-with-docs");
  assert.equal(m.blockedOn.kind, "discovery_session");
  assert.equal(S.nextAction(m, config).action, "wait");
  m = S.setProvider(m, "discovery", { status: "completed", used: "native" });
  m = go(m, "specifying");
  assert.equal(m.blockedOn, null);
  assert.deepEqual(m.history.map((h) => h.to), ["classifying", "discovering", "specifying"]);
});

// ------------------------------------------------------------------ DAG

test("DAG validation catches duplicates, unknown, self and cyclic dependencies", () => {
  const msgs = (tasks) => S.validateDag(tasks).map((e) => e.message).join("\n");
  assert.match(msgs([task("T1"), task("T1")]), /duplicate/);
  assert.match(msgs([task("T1", ["T9"])]), /unknown task T9/);
  assert.match(msgs([task("T1", ["T1"])]), /depends on itself/);
  assert.match(msgs([task("T1", ["T3"]), task("T2", ["T1"]), task("T3", ["T2"])]), /cycle: T1 -> T3 -> T2 -> T1/);
  assert.equal(msgs([task("T1"), task("T2", ["T1"]), task("T3", ["T1"]), task("T4", ["T2", "T3"])]), "");
});

test("setTasks rejects cycles and is restricted to planning stages", () => {
  const m = go(classified("standard"), "planning");
  assert.throws(() => S.setTasks(m, [task("T1", ["T2"]), task("T2", ["T1"])]), /manifest invalid/);
  const exec = standardExecuting();
  assert.throws(() => S.setTasks(exec, [task("T1")]), /only be \(re\)defined/);
});

test("validatePlan checks roles, worktree policy and FR coverage", () => {
  let m = go(classified("standard"), "planning");
  m = S.setTasks(m, [{ ...task("T1", [], ["a/**"], "code-reviewer") }, { ...task("T2", [], ["b/**"], "nope") }, { ...task("T3"), isolation: "worktree", requirementRefs: ["FR-1"] }]);
  const { config: noWt } = resolveConfig({ schemaVersion: 1, execution: { worktreeIsolation: "never" } });
  const msgs = S.validatePlan(m, noWt, { requirementIds: ["FR-1", "FR-2", "AC-1"] }).map((e) => e.message).join("\n");
  assert.match(msgs, /code-reviewer is not a worker/);
  assert.match(msgs, /unknown role nope/);
  assert.match(msgs, /worktree isolation is disabled/);
  assert.match(msgs, /FR-2 is not referenced/);
  assert.doesNotMatch(msgs, /FR-1 is not referenced/);
});

// ----------------------------------------------------------- scheduling

test("each recorded security area needs a 'Security (<area>): …' acceptance criterion", () => {
  const sec = (areas) => {
    const c = classify({ scores: scores({ scope: 1, components: 1, risk: 2, testing: 1, complexity: 1 }), confidence: "high", rationale: "r", securityAreas: areas }, config);
    return go(S.setClassification(wf(), c), "planning");
  };
  const withCriteria = (m, ...criteria) => S.setTasks(m, [{ ...task("T1"), acceptanceCriteria: ["works", ...criteria] }]);
  const msgs = (m) => S.validatePlan(m, config).map((e) => e.message).join("\n");

  const m = sec(["authorization", "injection"]);
  assert.match(msgs(withCriteria(m)), /security area authorization has no acceptance criterion[\s\S]*security area injection/);
  assert.match(msgs(withCriteria(m, "Security (authorization): a user cannot read another user's refund (403, test)")), /area injection/);
  assert.equal(msgs(withCriteria(m, "Security (authorization): 403 for another user's refund", "Security (injection): amount is bound as a query parameter")), "");
  assert.match(msgs(withCriteria(m, "Security (authorization): x", "Security (injection): y", "Security (xss): z")), /names security area "xss", which the classification does not record/);

  // No areas recorded: plain criteria pass, a Security criterion asks to reclassify.
  const plain = go(classified("standard"), "planning");
  assert.equal(msgs(withCriteria(plain)), "");
  assert.match(msgs(withCriteria(plain, "Security (web): output is escaped")), /does not record \(none\); reclassify/);
});

test("ready set respects dependencies", () => {
  const m = standardExecuting([task("T1"), task("T2"), task("T3", ["T1", "T2"])]);
  assert.deepEqual(S.readyTasks(m).map((t) => t.id), ["T1", "T2"]);
});

test("schedule parallelises disjoint scopes and defers overlapping ones", () => {
  const m = standardExecuting([task("T1", [], ["src/api/**"]), task("T2", [], ["web/**"]), task("T3", [], ["src/api/refunds.ts"])]);
  const { start, deferred } = S.schedule(m, config);
  assert.deepEqual(start, ["T1", "T2"]);
  assert.deepEqual(deferred, [{ id: "T3", reason: "file scope may overlap with T1" }]);
});

test("schedule honours running tasks, concurrency limit and parallel=false", () => {
  let m = standardExecuting([task("T1", [], ["a/**"]), task("T2", [], ["b/**"]), task("T3", [], ["c/**"]), task("T4", [], ["d/**"])]);
  assert.deepEqual(S.schedule(m, config).start, ["T1", "T2", "T3"], "default maxConcurrentTasks = 3");
  m = S.updateTask(m, "T1", { status: "running" }, config);
  assert.deepEqual(S.schedule(m, config).start, ["T2", "T3"]);
  const { config: serial } = resolveConfig({ schemaVersion: 1, execution: { parallel: false } });
  assert.deepEqual(S.schedule(m, serial).start, []);
  assert.match(S.schedule(m, serial).deferred[0].reason, /parallel execution disabled/);
});

// ---------------------------------------------------------- task status

test("tasks cannot start with unmet dependencies or outside executing", () => {
  const m = standardExecuting();
  assert.throws(() => S.updateTask(m, "T2", { status: "running" }, config), /unmet dependencies: T1/);
  const planning = S.setTasks(go(classified("standard"), "planning"), [task("T1")]);
  assert.throws(() => S.updateTask(planning, "T1", { status: "running" }, config), /only while executing/);
  assert.throws(() => S.updateTask(m, "T1", { status: "completed" }, config), /pending -> completed is not allowed/);
});

test("every agent that runs a task is kept in implementedBy, while assignment holds the latest", () => {
  let m = standardExecuting([task("T1")]);
  m = S.updateTask(m, "T1", { status: "running", agent: "fabwright:frontend-worker", model: "sonnet" }, config);
  m = S.updateTask(m, "T1", { status: "completed", result: "ok" }, config);
  // The orchestrator fixes the completed task itself, as a new attempt.
  m = S.updateTask(m, "T1", { status: "pending" }, config);
  m = S.updateTask(m, "T1", { status: "running", agent: "orchestrator", model: null }, config);
  m = S.updateTask(m, "T1", { status: "completed", result: "two-line fix" }, config);
  const t = m.tasks.find((x) => x.id === "T1");
  assert.equal(t.attempts, 2);
  assert.deepEqual(t.assignment, { agent: "orchestrator", model: null, effort: null });
  assert.deepEqual(t.implementedBy, ["fabwright:frontend-worker", "orchestrator"]);
  assert.deepEqual(S.taskImplementers({ assignment: { agent: "fabwright:qa-worker" } }), ["fabwright:qa-worker"], "older manifests fall back to assignment");
  assert.deepEqual(S.taskImplementers({}), []);
});

test("attempts are counted and bounded; exhausted failure blocks transitive dependants", () => {
  let m = standardExecuting([task("T1"), task("T2", ["T1"]), task("T3", ["T2"]), task("T4")]);
  m = S.updateTask(m, "T1", { status: "running" }, config);
  m = S.updateTask(m, "T1", { status: "failed", result: "tests fail" }, config);
  assert.equal(m.tasks.find((t) => t.id === "T2").status, "pending", "retries remain: no propagation yet");
  m = S.updateTask(m, "T1", { status: "pending" }, config);
  m = S.updateTask(m, "T1", { status: "running" }, config);
  assert.equal(m.tasks[0].attempts, 2);
  m = S.updateTask(m, "T1", { status: "failed" }, config);
  assert.deepEqual(m.tasks.map((t) => t.status), ["failed", "blocked", "blocked", "pending"]);
  assert.match(m.tasks[2].blockedReason, /dependency T1 failed 2 time/);
  assert.throws(() => S.updateTask(m, "T1", { status: "pending" }, config), /exhausted/);
  assert.equal(S.nextAction(m, config).action, "run_tasks", "independent T4 still runs");
});

test("reopening a completed task reopens its completed transitive dependants", () => {
  // T1 API, T2 UI on T1, T3 integration on T2, T4 independent, T5 on T1 but never run.
  let m = standardExecuting([task("T1"), task("T2", ["T1"]), task("T3", ["T2"], ["test/**"], "qa-worker"), task("T4"), task("T5", ["T1"])]);
  for (const id of ["T1", "T2", "T3", "T4"]) {
    m = S.updateTask(m, id, { status: "running" }, config);
    m = S.updateTask(m, id, { status: "completed" }, config);
  }
  m = S.updateTask(m, "T5", { status: "running" }, config);
  assert.throws(() => S.updateTask(m, "T1", { status: "pending" }, config), /running dependants \(T5\)/);
  m = S.updateTask(m, "T5", { status: "failed", result: "flaky" }, config);

  m = S.updateTask(m, "T1", { status: "pending" }, config);
  const by = Object.fromEntries(m.tasks.map((t) => [t.id, [t.status, t.reopenedBy]]));
  assert.deepEqual(by, {
    T1: ["pending", undefined],
    T2: ["pending", "T1"],
    T3: ["pending", "T1"],
    T4: ["completed", undefined],
    T5: ["failed", undefined],
  });
  assert.deepEqual(S.nextAction(m, config).tasks, ["T1"], "dependants wait for the reopened task");

  // Once T1 is done, next names T2 as reopened.
  const t1done = S.updateTask(S.updateTask(m, "T1", { status: "running" }, config), "T1", { status: "completed" }, config);
  assert.match(S.nextAction(t1done, config).detail, /start T2; T2 reopened because T1 changed/);

  // A rework that already set a dependant to pending is a no-op for it.
  assert.equal(S.updateTask(m, "T3", { status: "pending" }, config).tasks[2].reopenedBy, "T1");

  // ADR-0018, amendment: a reopened dependant only re-checks its work, so it is not routed higher.
  assert.deepEqual(m.tasks.map((t) => t.recheck), [undefined, true, true, undefined, undefined]);
  assert.equal(S.updateTask(m, "T3", { status: "pending" }, config).tasks[2].recheck, undefined, "sent back on purpose: no longer only a re-check");
  const failedRecheck = S.updateTask(S.updateTask(t1done, "T2", { status: "running" }, config), "T2", { status: "failed", result: "x" }, config);
  assert.equal(failedRecheck.tasks[1].recheck, undefined, "a failed re-check retries as any failure");
  assert.equal(failedRecheck.tasks[1].reopenedBy, "T1", "the reason it was reopened stays for the retry's brief");

  for (const id of ["T1", "T2", "T3"]) {
    m = S.updateTask(m, id, { status: "running" }, config);
    m = S.updateTask(m, id, { status: "completed" }, config);
  }
  assert.ok(m.tasks.every((t) => t.reopenedBy === undefined && t.recheck === undefined), "cleared on completion");
  assert.equal(m.tasks[2].attempts, 2);
});

test("blocking a task requires a reason", () => {
  const m = standardExecuting();
  assert.throws(() => S.updateTask(m, "T1", { status: "blocked" }, config), /blockedReason/);
  const b = S.updateTask(m, "T1", { status: "blocked", blockedReason: "needs API key decision" }, config);
  assert.equal(S.updateTask(b, "T1", { status: "pending" }, config).tasks[0].blockedReason, undefined);
});

test("replanning preserves attempts of kept tasks", () => {
  let m = standardExecuting();
  m = S.updateTask(m, "T1", { status: "running" }, config);
  m = S.updateTask(m, "T1", { status: "failed" }, config);
  m = go(m, "replanning");
  m = S.setTasks(m, [{ ...task("T1"), status: "pending" }, task("T5")]);
  assert.equal(m.tasks[0].attempts, 1);
  assert.equal(m.tasks[0].failures, 1);
  assert.equal(m.tasks[1].attempts, 0);
});

// --------------------------------------------------------------- review

test("review rounds are numbered and bounded", () => {
  let m = go(completeAll(standardExecuting()), "reviewing");
  assert.throws(() => S.addReview(m, review(2, "APPROVED")), /attempt must be 1/);
  m = S.addReview(m, review(1, "NEEDS_CHANGES"));
  assert.throws(() => S.addReview(m, review(1, "APPROVED")), /already reported/);
  assert.equal(S.reviewDecision(m, config).action, "rework");
  m = go(m, "executing");
  m = S.updateTask(m, "T1", { status: "pending" }, config);
  m = completeAll(m); // T2 depends on T1, so it was reopened too
  m = go(m, "reviewing");
  m = S.addReview(m, review(2, "NEEDS_CHANGES"));
  m = go(m, "executing");
  m = go(m, "reviewing");
  m = S.addReview(m, review(3, "NEEDS_CHANGES"));
  assert.deepEqual(S.reviewDecision(m, config), { action: "escalate", detail: "review iteration limit (3) reached with changes still required" });
  assert.throws(() => go(m, "executing"), /iteration limit reached/);
  assert.throws(() => S.addReview(m, review(4, "APPROVED")), /iteration limit reached/);
});

test("integration requires approved, independent reviews per policy", () => {
  let m = go(completeAll(standardExecuting()), "reviewing");
  assert.throws(() => go(m, "integrating"), /code review required but not performed/);
  m = S.addReview(m, review(1, "APPROVED", "code", false));
  assert.equal(S.reviewDecision(m, config).action, "escalate");
  assert.throws(() => go(m, "integrating"), /not independent/);
  let ok = go(completeAll(standardExecuting()), "reviewing");
  ok = S.addReview(ok, review(1, "APPROVED_WITH_WARNINGS"));
  assert.equal(S.reviewDecision(ok, config).action, "integrate");
  assert.equal(go(ok, "integrating").status, "integrating");
});

// ADR-0024: an approved round goes back once to fix selected non-required findings.
test("polishableFindings follows review.fixNonRequired", () => {
  const m = standardExecuting();
  const f = (id, over = {}) => ({ id, severity: "medium", category: "correctness", required: false, suggestedChange: "x", taskId: "T1", ...over });
  const report = { findings: [f("F1"), f("F2", { required: true }), f("F3", { suggestedChange: undefined }), f("F4", { severity: "low", category: "conventions" }),
    f("F5", { taskId: undefined }), f("F6", { taskId: "T9" }), f("F7", { severity: "info", category: "testing" }), f("F8", { suggestedChange: " " })] };
  const ids = (fixNonRequired) => S.polishableFindings(m, report, resolveConfig({ schemaVersion: 1, review: { fixNonRequired } }).config).map((p) => p.finding);
  assert.equal(config.review.fixNonRequired, "with_suggested_change");
  assert.deepEqual(S.polishableFindings(m, report, config), [{ finding: "F1", taskId: "T1" }]);
  assert.deepEqual(ids("never"), []);
  assert.deepEqual(ids("always"), ["F1", "F3", "F4", "F8"]);
  assert.ok(resolveConfig({ schemaVersion: 1, review: { fixNonRequired: "sometimes" } }).errors.length);
});

test("an approved round with polishable findings goes back once, then integrates", () => {
  const polish = [{ finding: "F1", taskId: "T1" }];
  let m = go(completeAll(standardExecuting()), "reviewing");
  m = S.addReview(m, { ...review(1, "APPROVED_WITH_WARNINGS"), polish });
  assert.equal(S.nextAction(m, config).action, "polish");
  assert.match(S.reviewDecision(m, config).detail, /F1 \(T1\)/);
  assert.equal(go(m, "integrating").status, "integrating", "a recommendation, not a gate");
  m = go(m, "executing");
  assert.equal(m.review.polishedRound, 1);
  m = S.updateTask(m, "T1", { status: "pending" }, config);
  assert.equal(m.tasks[1].reopenedBy, "T1", "dependants are reopened, as in any rework");
  m = go(completeAll(m), "reviewing");
  m = S.addReview(m, { ...review(2, "APPROVED_WITH_WARNINGS"), polish });
  assert.equal(S.reviewDecision(m, config).action, "integrate", "only once");
  assert.throws(() => go(m, "executing"), /no findings to polish/);
});

// ADR-0024, amendment: the code delivered is the code reviewed.
test("after a polish, integrating waits for a code review of the fix", () => {
  const polish = [{ finding: "F1", taskId: "T1" }];
  const risky = go(classified("standard", { risk: 2 }), "planning");
  let m = go(completeAll(go(S.setTasks(risky, [task("T1"), task("T2", ["T1"])]), "executing")), "reviewing");
  m = S.addReview(m, { ...review(1, "APPROVED_WITH_WARNINGS"), polish });
  m = S.addReview(m, review(1, "APPROVED", "architecture"));
  assert.equal(S.reviewDecision(m, config).action, "polish");
  m = go(m, "executing");
  assert.equal(S.polishUnreviewed(m), true);
  m = go(completeAll(S.updateTask(m, "T1", { status: "pending" }, config)), "reviewing");
  assert.deepEqual(S.reviewDecision(m, config), { action: "await_reviews", detail: "review the polish of round 1 as round 2: a code review of the polished findings only" });
  assert.throws(() => go(m, "integrating"), /polish of review round 1 has not been reviewed/);
  assert.throws(() => go(m, "executing"), /no findings to polish/, "polish happens once");
  assert.equal(go(m, "integrating", { userApproved: true }).status, "integrating", "the user may accept the risk");
  m = S.addReview(m, review(2, "APPROVED"));
  assert.equal(S.polishUnreviewed(m), false);
  assert.deepEqual(S.requiredReviewKinds(m, config), ["code"], "the architecture review approved round 1; the polish round needs the code review only");
  assert.equal(S.reviewDecision(m, config).action, "integrate");
  assert.equal(go(m, "integrating").status, "integrating");
});

test("the round after a polish can still send the fix back", () => {
  const polish = [{ finding: "F1", taskId: "T1" }];
  let m = go(completeAll(standardExecuting()), "reviewing");
  m = go(S.addReview(m, { ...review(1, "APPROVED_WITH_WARNINGS"), polish }), "executing");
  m = go(completeAll(S.updateTask(m, "T1", { status: "pending" }, config)), "reviewing");
  m = S.addReview(m, review(2, "NEEDS_CHANGES"));
  assert.equal(S.reviewDecision(m, config).action, "rework");
  m = go(go(m, "executing"), "reviewing");
  m = S.addReview(m, review(3, "APPROVED"));
  assert.deepEqual(S.requiredReviewKinds(m, config), ["code"]);
  assert.equal(S.reviewDecision(m, config).action, "integrate");
});

test("after a review, the orchestrator cannot run a worker's task itself", () => {
  const as = (m, id, agent) => S.updateTask(S.updateTask(m, id, { status: "running", agent }, config), id, { status: "completed" }, config);
  let m = standardExecuting([task("T1"), task("T2"), task("T3")]);
  m = as(as(as(m, "T1", "fabwright:backend-worker"), "T2", "orchestrator"), "T3", "fabwright:backend-worker");
  // Before any review, a small fix to a worker's task is the orchestrator's to make.
  m = as(S.updateTask(m, "T3", { status: "pending" }, config), "T3", "orchestrator");
  assert.deepEqual(m.tasks[2].implementedBy, ["fabwright:backend-worker", "orchestrator"]);
  m = go(m, "reviewing");
  m = go(S.addReview(m, { ...review(1, "APPROVED_WITH_WARNINGS"), polish: [{ finding: "F1", taskId: "T1" }] }), "executing");
  for (const id of ["T1", "T2", "T3"]) m = S.updateTask(m, id, { status: "pending" }, config);
  assert.throws(() => S.updateTask(m, "T1", { status: "running", agent: "orchestrator" }, config),
    /T1 was implemented by fabwright:backend-worker and review round 1 has run since: send it back to its worker/);
  assert.throws(() => S.updateTask(m, "T3", { status: "running", agent: "orchestrator" }, config), /T3 was implemented by fabwright:backend-worker/);
  assert.equal(S.updateTask(m, "T1", { status: "running", agent: "fabwright:backend-worker" }, config).tasks[0].attempts, 2);
  assert.equal(S.updateTask(m, "T2", { status: "running", agent: "orchestrator" }, config).tasks[1].attempts, 2, "its own task stays the orchestrator's");
});

test("polish gives way to required changes, missing reviews and the round limit", () => {
  const polish = [{ finding: "F1", taskId: "T1" }];
  const base = go(completeAll(standardExecuting()), "reviewing");
  const nc = S.addReview(base, { ...review(1, "NEEDS_CHANGES"), polish });
  assert.equal(S.reviewDecision(nc, config).action, "rework");
  assert.equal(go(nc, "executing").review.polishedRound, undefined, "rework does not use up the polish");
  const one = { ...base, review: { ...base.review, maxIterations: 1 } };
  assert.equal(S.reviewDecision(S.addReview(one, { ...review(1, "APPROVED_WITH_WARNINGS"), polish }), config).action, "integrate", "at the limit it integrates, never escalates");
  const notIndependent = S.addReview(base, { ...review(1, "APPROVED_WITH_WARNINGS", "code", false), polish });
  assert.equal(S.reviewDecision(notIndependent, config).action, "escalate");
  const risky = { ...base, classification: { ...base.classification, scores: { ...base.classification.scores, risk: 2 } } };
  assert.equal(S.reviewDecision(S.addReview(risky, { ...review(1, "APPROVED_WITH_WARNINGS"), polish }), config).action, "await_reviews");
});

test("architecture review is awaited when required", () => {
  let m = go(classified("standard", { risk: 2 }), "planning");
  m = go(S.setTasks(m, [task("T1")]), "executing");
  m = go(completeAll(m), "reviewing");
  m = S.addReview(m, review(1, "APPROVED"));
  assert.deepEqual(S.reviewDecision(m, config), { action: "await_reviews", detail: "missing architecture review" });
  m = S.addReview(m, review(1, "APPROVED", "architecture"));
  assert.equal(S.reviewDecision(m, config).action, "integrate");
});

test("BLOCKED review escalates", () => {
  let m = go(completeAll(standardExecuting()), "reviewing");
  m = S.addReview(m, review(1, "BLOCKED"));
  assert.equal(S.reviewDecision(m, config).action, "escalate");
});

test("quick without risk skips review; with risk it requires one", () => {
  let q = go(S.setTasks(classified("quick"), [task("T1")]), "executing");
  q = completeAll(q);
  assert.equal(S.nextAction(q, config).action, "integrate");
  assert.equal(go(q, "integrating").status, "integrating");
  let r = go(S.setTasks(classified("quick", { risk: 2 }), [task("T1")]), "executing");
  r = completeAll(r);
  assert.equal(S.nextAction(r, config).action, "review");
  assert.throws(() => go(r, "integrating"), /code review required/);
});

// ---------------------------------------------------------- completion

test("completion requires a final report and no failing validation", () => {
  let m = go(S.setTasks(classified("quick"), [task("T1")]), "executing");
  m = go(completeAll(m), "integrating");
  assert.throws(() => go(m, "completed"), /no final report/);
  m = S.setArtifact(m, "finalReport", ".fabwright/workflows/x/final-report.md");
  m = S.addValidation(m, { kind: "test", command: "npm test", status: "failed", exitCode: 1 });
  assert.throws(() => go(m, "completed"), /validation failing: npm test/);
  m = S.addValidation(m, { kind: "test", command: "npm test", status: "passed", exitCode: 0 });
  assert.throws(() => go(m, "completed"), /final report predates later changes: 2 new validation result\(s\)/);
  assert.match(S.nextAction(m, config).detail, /final report is out of date/);
  assert.equal(go(report(m), "completed").status, "completed");
});

test("a pre-existing validation failure can be accepted by the user, recorded as accepted_risk", () => {
  // Real-project regression: a test that already failed on the base commit
  // made completion impossible, although the procedures forbid fixing
  // unrelated tests without the user's approval.
  let m = go(S.setTasks(classified("quick"), [task("T1")]), "executing");
  m = go(completeAll(m), "integrating");
  m = S.setArtifact(m, "finalReport", ".fabwright/workflows/x/final-report.md");
  m = S.addValidation(m, { kind: "test", command: "make check", status: "failed", exitCode: 2 });
  assert.throws(() => go(m, "completed"), /validation failing: make check.*--user-approved/);
  assert.throws(() => go(m, "completed", { userApproved: true }), /accepted_risk/);
  m = S.addIssue(m, { severity: "medium", source: "orchestrator: final validation", description: "pre-existing failure in finance tests" });
  assert.throws(() => go(m, "completed", { userApproved: true }), /accepted_risk/);
  m = S.setIssueStatus(m, "I1", "accepted_risk", "user accepted: fails on the base commit, unrelated");
  assert.equal(go(report(m), "completed", { userApproved: true }).status, "completed");
});

test("issues can be resolved or accepted, with a reason", () => {
  let m = S.addIssue(wf(), { severity: "low", source: "code-reviewer round 1 F2", description: "x" });
  assert.throws(() => S.setIssueStatus(m, "I9", "resolved", "fixed"), /unknown issue I9/);
  assert.throws(() => S.setIssueStatus(m, "I1", "resolved"), /--resolution/);
  assert.throws(() => S.setIssueStatus(m, "I1", "bogus", "x"), /status/);
  m = S.setIssueStatus(m, "I1", "resolved", "fixed in T6");
  assert.deepEqual([m.issues[0].status, m.issues[0].resolution], ["resolved", "fixed in T6"]);
  m = S.setIssueStatus(m, "I1", "open");
  assert.equal(m.issues[0].status, "open");
});

test("full FULL-SPEC path end to end", () => {
  let m = go(classified("full_spec"), "discovering");
  m = S.setProvider(m, "discovery", { requested: "grill-with-docs", used: "grill-with-docs", status: "completed", evidence: "docs/adr/0004 added" });
  m = go(m, "specifying");
  m = S.setArtifact(m, "spec", ".fabwright/workflows/x/spec.md");
  m = go(m, "planning");
  m = S.setTasks(m, [task("T1", [], ["src/api/**"]), task("T2", ["T1"], ["web/**"], "frontend-worker"), task("T3", ["T1"], ["tests/**"], "qa-worker")]);
  m = go(m, "executing");
  m = S.updateTask(m, "T1", { status: "running" }, config);
  m = S.updateTask(m, "T1", { status: "completed" }, config);
  assert.deepEqual(S.schedule(m, config).start, ["T2", "T3"], "T2 and T3 run in parallel after T1");
  for (const id of ["T2", "T3"]) {
    m = S.updateTask(m, id, { status: "running" }, config);
    m = S.updateTask(m, id, { status: "completed" }, config);
  }
  m = go(m, "reviewing");
  m = S.addReview(m, review(1, "APPROVED"));
  m = S.addReview(m, review(1, "APPROVED", "architecture"));
  m = go(m, "integrating");
  m = S.setArtifact(m, "finalReport", ".fabwright/workflows/x/final-report.md");
  m = go(m, "completed");
  assert.deepEqual(m.history.map((h) => h.to), ["classifying", "discovering", "specifying", "planning", "executing", "reviewing", "integrating", "completed"]);
  assert.deepEqual(S.validateManifest(m), []);
});

test("review rework does not consume the failure budget", () => {
  let m = go(completeAll(standardExecuting([task("T1")])), "reviewing");
  for (let round = 1; round <= 2; round++) {
    m = S.addReview(m, review(round, "NEEDS_CHANGES"));
    m = go(m, "executing");
    m = S.updateTask(m, "T1", { status: "pending" }, config);
    m = S.updateTask(m, "T1", { status: "running" }, config);
    m = S.updateTask(m, "T1", { status: "completed" }, config);
    m = go(m, "reviewing");
  }
  assert.equal(m.tasks[0].attempts, 3);
  assert.equal(m.tasks[0].failures, 0);
});

test("after escalation the user may accept unapproved reviews and integrate", () => {
  let m = go(completeAll(standardExecuting([task("T1")])), "reviewing");
  m = S.addReview(m, review(1, "BLOCKED"));
  assert.throws(() => go(m, "integrating"), /not approved/);
  const accepted = go(m, "integrating", { userApproved: true, reason: "user accepted risk of blocked review finding F1" });
  assert.equal(accepted.status, "integrating");
  let notDone = standardExecuting([task("T1")]);
  assert.throws(() => go(notDone, "integrating", { userApproved: true }), /not all tasks are completed/, "approval never waives incomplete tasks");
});

test("next action distinguishes retry from replan", () => {
  let m = standardExecuting([task("T1")]);
  m = S.updateTask(m, "T1", { status: "running" }, config);
  m = S.updateTask(m, "T1", { status: "failed" }, config);
  assert.deepEqual(S.nextAction(m, config).tasks, ["T1"]);
  assert.equal(S.nextAction(m, config).action, "retry_tasks");
  m = S.updateTask(m, "T1", { status: "pending" }, config);
  m = S.updateTask(m, "T1", { status: "running" }, config);
  m = S.updateTask(m, "T1", { status: "failed" }, config);
  assert.equal(S.nextAction(m, config).action, "replan", "budget exhausted");
});

test("researchers cannot take DAG tasks, and research notes accumulate as a list", () => {
  let m = go(classified("standard"), "planning");
  m = S.setTasks(m, [task("T1", [], ["a/**"], "research-worker")]);
  assert.match(S.validatePlan(m, config).map((e) => e.message).join("\n"), /research-worker is not a worker/);

  m = S.setArtifact(m, "research", ".fabwright/workflows/x/research/R1.md");
  m = S.setArtifact(m, "research", ".fabwright/workflows/x/research/R2.md");
  m = S.setArtifact(m, "research", ".fabwright/workflows/x/research/R1.md");
  assert.deepEqual(m.artifacts.research, [".fabwright/workflows/x/research/R1.md", ".fabwright/workflows/x/research/R2.md"]);
});

// ------------------------------------------------------------ verifier

const withVerifier = { ...config, roles: { ...config.roles, verifier: { ...config.roles.verifier, enabled: true } } };
const withoutVerifier = { ...config, roles: { ...config.roles, verifier: { ...config.roles.verifier, enabled: false } } };
const verifierTask = () => ({ ...task("T1"), acceptanceCriteria: ["works", "AC-2: the list shows three products, verified by verifier: open /products"] });
const vrun = (id, outcomes, extra = {}) => ({ id, status: "completed", note: `.fabwright/workflows/WF/evidence/${id}.md`, outcomes, ...extra });

function integratingWithVerifierCriteria() {
  let m = go(S.setTasks(classified("quick"), [verifierTask()]), "executing", {}, withVerifier);
  m = go(completeAll(m), "integrating", {}, withVerifier);
  m = S.setArtifact(m, "finalReport", ".fabwright/workflows/x/final-report.md");
  const fix = (r) => ({ ...r, note: r.note.replace("WF", m.id), outcomes: r.outcomes.map((o) => (o.evidence ? { ...o, evidence: o.evidence.map((p) => p.replace("WF", m.id)) } : o)) });
  return { m, fix };
}
const ev = (id, name = "ac-2") => [`.fabwright/workflows/WF/evidence/${id}/${name}.md`, `.fabwright/workflows/WF/evidence/${id}/${name}.png`];

test("verifier criteria make next say verify, and completion waits for a run", () => {
  const { m, fix } = integratingWithVerifierCriteria();
  assert.equal(S.nextAction(m, withVerifier).action, "verify");
  assert.throws(() => go(m, "completed", {}, withVerifier), /verifier has not run/);
  assert.equal(S.nextAction(m, withoutVerifier).action, "integrate", "role disabled: nothing is owed");
  assert.equal(go(m, "completed", {}, withoutVerifier).status, "completed");
  const done = S.addVerification(m, fix(vrun("V1", [{ ref: "AC-2", status: "observed", evidence: ev("V1"), detail: "three items" }])));
  assert.equal(S.nextAction(done, withVerifier).action, "integrate");
  assert.deepEqual(done.artifacts.verification, [`.fabwright/workflows/${m.id}/evidence/V1.md`]);
  assert.equal(go(report(done), "completed", {}, withVerifier).status, "completed");
});

test("a not_observed outcome opens an issue and blocks completion until fixed or accepted", () => {
  const { m, fix } = integratingWithVerifierCriteria();
  let v = S.addVerification(m, fix(vrun("V1", [{ ref: "AC-2", status: "not_observed", evidence: ev("V1"), detail: "the list is empty" }])));
  assert.deepEqual([v.issues[0].id, v.issues[0].severity, v.issues[0].source], ["I1", "high", "verifier V1"]);
  assert.match(v.issues[0].description, /AC-2 \(the list is empty\)/);
  assert.equal(v.verification[0].outcomes[0].issue, "I1");
  assert.match(S.nextAction(v, withVerifier).detail, /did not observe I1/);
  assert.throws(() => go(v, "completed", {}, withVerifier), /did not observe 1 criteria \(I1\)/);
  // A resolved issue still needs a new run: the fix goes through executing and back.
  const resolved = S.setIssueStatus(v, "I1", "resolved", "fixed in T1");
  assert.throws(() => go(resolved, "completed", {}, withVerifier), /did not observe/);
  v = S.setIssueStatus(v, "I1", "accepted_risk", "user accepted: seed data differs locally");
  assert.throws(() => go(v, "completed", {}, withVerifier), /--user-approved/);
  assert.equal(go(report(v), "completed", { userApproved: true }, withVerifier).status, "completed");
});

test("a run recorded before the workflow re-entered integrating does not count", () => {
  const { m, fix } = integratingWithVerifierCriteria();
  let v = S.addVerification(m, fix(vrun("V1", [{ ref: "AC-2", status: "not_observed", evidence: ev("V1") }])), "2026-01-01T00:00:00.000Z");
  v = go(go(v, "executing", {}, withVerifier), "integrating", {}, withVerifier);
  assert.equal(S.nextAction(v, withVerifier).action, "verify");
  assert.throws(() => go(v, "completed", {}, withVerifier), /has not run since/);
  v = S.addVerification(v, fix(vrun("V2", [{ ref: "AC-2", status: "observed", evidence: ev("V2") }])));
  assert.equal(go(report(v), "completed", {}, withVerifier).status, "completed");
});

test("a blocked run needs the user's approval to complete", () => {
  const { m, fix } = integratingWithVerifierCriteria();
  assert.throws(() => S.addVerification(m, fix(vrun("V1", [], { status: "blocked" }))), (e) => /blockedReason/.test(JSON.stringify(e.errors)));
  const v = S.addVerification(m, fix(vrun("V1", [], { status: "blocked", blockedReason: "connection refused at http://localhost:3000/" })));
  assert.match(S.nextAction(v, withVerifier).detail, /blocked \(connection refused/);
  assert.throws(() => go(v, "completed", {}, withVerifier), /was blocked/);
  assert.equal(go(report(v), "completed", { userApproved: true }, withVerifier).status, "completed");
});

test("verifier runs are checked: sequence, note path, refs, evidence and fields fabwright-state owns", () => {
  const { m, fix } = integratingWithVerifierCriteria();
  const rejects = (run, pattern) => assert.throws(() => S.addVerification(m, run), (e) => pattern.test(JSON.stringify(e.errors)), String(pattern));
  const ok = [{ ref: "AC-2", status: "observed", evidence: ev("V1") }];
  rejects(fix(vrun("V2", ok)), /expected V1/);
  rejects({ ...fix(vrun("V1", ok)), note: "notes/V1.md" }, /the note goes to/);
  rejects(fix(vrun("V1", [{ ref: "works", status: "observed", evidence: ev("V1") }])), /not a criterion marked/);
  rejects(fix(vrun("V1", [{ ref: "D1: empty state", status: "observed", evidence: ev("V1") }])), /no design note D1/);
  rejects(fix(vrun("V1", [{ ref: "AC-2", status: "observed" }])), /needs evidence files/);
  rejects(fix(vrun("V1", [{ ref: "AC-2", status: "observed", evidence: ev("V2") }])), /is outside/);
  rejects(fix(vrun("V1", [...ok, ...ok])), /appears twice/);
  rejects(fix(vrun("V1", [{ ...ok[0], issue: "I9" }])), /set by fabwright-state/);
  rejects(fix(vrun("V1", [])), /at least one outcome/);
  const full = "AC-2: the list shows three products, verified by verifier: open /products";
  assert.equal(S.addVerification(m, fix(vrun("V1", [{ ref: full, status: "not_verifiable", detail: "login wall" }]))).verification.length, 1);
  assert.throws(() => S.addVerification(go(m, "executing", {}, withVerifier), fix(vrun("V1", ok))), /while integrating/);
});

test("design notes alone do not require a run, but their states are valid refs", () => {
  let m = go(S.setTasks(classified("quick"), [task("T1")]), "executing", {}, withVerifier);
  m = S.setArtifact(m, "design", `.fabwright/workflows/${m.id}/design/D1.md`);
  m = S.setArtifact(m, "design", `.fabwright/workflows/${m.id}/design/D1-3-787.png`);
  m = go(completeAll(m), "integrating", {}, withVerifier);
  assert.equal(S.nextAction(m, withVerifier).action, "integrate", "only criteria the plan marked are owed");
  const run = { id: "V1", status: "completed", note: `.fabwright/workflows/${m.id}/evidence/V1.md`,
    outcomes: [{ ref: "D1: empty state", status: "observed", evidence: [`.fabwright/workflows/${m.id}/evidence/V1/d1-empty.png`] }] };
  assert.equal(S.nextAction(S.addVerification(m, run), withVerifier).action, "integrate");
});

// ------------------------------------------- verifier order and preconditions

test("final validation order: kinds that write build output run after the verifier", () => {
  assert.deepEqual(S.finalValidationOrder(config, true), { beforeVerifier: ["lint", "typecheck", "test", "security"], afterVerifier: ["build", "e2e"] });
  assert.deepEqual(S.finalValidationOrder(config, false).afterVerifier, [], "no verifier run owed: the usual order");
  let m = go(S.setTasks(classified("quick"), [verifierTask()]), "executing", {}, withVerifier);
  m = go(completeAll(m), "integrating", {}, withVerifier);
  assert.match(S.nextAction(m, withVerifier).detail, /run final validation \(lint, typecheck, test, security\), then the verifier .*, then build and e2e \(they write build output/);
  const fix = (r) => ({ ...r, note: r.note.replace("WF", m.id), outcomes: r.outcomes.map((o) => ({ ...o, evidence: o.evidence.map((p) => p.replace("WF", m.id)) })) });
  m = S.addVerification(m, fix(vrun("V1", [{ ref: "AC-2", status: "observed", evidence: ev("V1") }])));
  assert.match(S.nextAction(m, withVerifier).detail, /run build and e2e now that the verifier is done/);
  m = S.addValidation(m, { kind: "build", command: "npm run build", status: "passed" });
  assert.match(S.nextAction(m, withVerifier).detail, /run e2e now/);
  m = S.addValidation(m, { kind: "e2e", command: "e2e: not configured", status: "skipped" });
  assert.match(S.nextAction(m, withVerifier).detail, /write the final report/);
});

test("a build recorded in integrating before the verifier is reported", () => {
  let m = go(S.setTasks(classified("quick"), [verifierTask()]), "executing", {}, withVerifier);
  m = S.addValidation(m, { kind: "build", command: "npm run build", status: "passed" }, "2026-01-01T00:00:00.000Z");
  m = go(completeAll(m), "integrating", {}, withVerifier);
  assert.deepEqual(S.outputKindsSinceIntegrating(m), [], "a build before integrating does not count");
  m = S.addValidation(m, { kind: "e2e", command: "e2e: not configured", status: "skipped" });
  m = S.addValidation(m, { kind: "build", command: "npm run build", status: "passed" });
  assert.deepEqual(S.outputKindsSinceIntegrating(m), ["build"], "skipped kinds wrote nothing");
});

test("after two verifier runs in a row that observed nothing, next says stop and ask", () => {
  const { m, fix } = integratingWithVerifierCriteria();
  const nothing = (id) => fix(vrun(id, [{ ref: "AC-2", status: "not_verifiable", detail: "page never hydrated" }], { status: "partial" }));
  let v = S.addVerification(m, nothing("V1"));
  assert.equal(S.unobservingRuns(v).length, 1);
  assert.doesNotMatch(S.nextAction(v, withVerifier).detail, /^stop/);
  v = S.addVerification(v, fix(vrun("V2", [], { status: "blocked", blockedReason: "not signed in: /subscription redirected to /login" })));
  const next = S.nextAction(v, withVerifier);
  assert.equal(next.action, "verify");
  assert.match(next.detail, /^stop: 2 verifier runs in a row observed nothing: V1 \(nothing observed\), V2 \(not signed in/);
  assert.match(next.detail, /dispatch again only after they confirm/);
  // A run that saw the state, either way, ends the streak.
  v = S.addVerification(v, fix(vrun("V3", [{ ref: "AC-2", status: "observed", evidence: ev("V3") }])));
  assert.deepEqual(S.unobservingRuns(v), []);
  assert.equal(S.nextAction(v, withVerifier).action, "integrate");
});

test("ref: plain ticket references are accepted, anything unsafe for a branch or a command line is not (ADR-0033)", () => {
  for (const ok of ["SPK-994", "#123", "PROJ-42", "team/ABC-1", "v1.2_fix"]) assert.equal(S.parseRef(` ${ok} `), ok);
  for (const bad of ["", "-f", "--force", "a b", "SPK-1;rm", "a..b", "a//b", "x/", "x.", "$(id)", "a".repeat(65)]) {
    assert.throws(() => S.parseRef(bad), S.StateError, bad);
  }
  const m = S.createWorkflow({ title: "t", request: "r", config, now: T0, ref: "SPK-994", preexisting: ["a.txt", "notes/", "a.txt"] });
  assert.equal(m.ref, "SPK-994");
  assert.deepEqual(m.preexisting, ["a.txt", "notes/"]);
  assert.equal(wf().ref, undefined);
  assert.equal(wf().preexisting, undefined, "absent unless recorded");
  assert.throws(() => S.createWorkflow({ title: "t", request: "r", config, now: T0, ref: "--force" }), S.StateError);
});

test("setRef sets and clears the reference in any status, completed included", () => {
  const done = { ...wf(), status: "completed" };
  const m = S.setRef(done, "SPK-988", T0);
  assert.equal(m.ref, "SPK-988");
  assert.equal(S.setRef(m, null, T0).ref, undefined);
  assert.throws(() => S.setRef(m, "a b"), S.StateError);
  assert.equal(done.ref, undefined, "the input manifest is not changed");
});
