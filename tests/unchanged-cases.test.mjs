// ADR-0041: a case the plan leaves out is checked, not predicted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReviewReport, loadDefaults, unchangedCases } from "../plugins/fabwright/lib/contracts.mjs";
import { createWorkflow, finalReportFailures, validatePlan } from "../plugins/fabwright/lib/state.mjs";

// The case from the urfave/cli runs: the plans said it "still does not complete", and the change made it type "db:db:migrate".
const TAB = "Unchanged (Tab after `db:m` in bash): adds nothing, verified by a test that types it in an interactive bash";
const task = (...acceptanceCriteria) => ({ id: "T1", title: "t", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["**"] }, acceptanceCriteria });
const tasks = [task("AC-1 colons are escaped", TAB)];
const report = (coverage, extra = {}) => ({ schemaVersion: 1, workflowId: "wf-20261222-x", kind: "code", reviewer: "fabwright:code-reviewer", attempt: 1, outcome: "APPROVED",
  independence: { independent: true, implementedBy: ["orchestrator"] }, subject: { taskIds: ["T1"] }, findings: [], requirementsCoverage: coverage, validationStatus: { status: "passed" }, ...extra });
const problems = (r, list = tasks) => checkReviewReport(r, { unchanged: unchangedCases(list) }).map((e) => e.message);

test("the cases are read from the criteria, with an ID or nested brackets, each once", () => {
  assert.deepEqual(unchangedCases([task(TAB, "AC-7: Unchanged (GET /x (no auth)): answers 401, verified by a test"), task(TAB)]),
    [{ name: "Tab after `db:m` in bash", id: null }, { name: "GET /x (no auth)", id: "AC-7" }]);
  assert.deepEqual(unchangedCases([task("Unchanged behaviour for other names", "Security (web): x")]), []);
});

test("a code review must cover the case with evidence; the wording of the reference may vary", () => {
  assert.match(problems(report([{ ref: "AC-1", status: "met", evidence: "x" }]))[0], /no item with evidence for "Unchanged \(Tab after `db:m` in bash\)"/);
  assert.equal(problems(report([{ ref: TAB, status: "met" }])).length, 1, "evidence is needed");
  assert.deepEqual(problems(report([{ ref: "Unchanged (tab after db:m  in bash)", status: "met", evidence: "typed in bash -i" }])), []);
  assert.deepEqual(problems(report([{ ref: TAB, status: "not_verifiable", evidence: "no interactive shell here" }])), []);
  assert.deepEqual(problems(report([{ ref: "AC-7", status: "met", evidence: "test" }]), [task("AC-7 Unchanged (GET /x): answers 401")]), []);
  assert.equal(problems(report([{ ref: "AC-71", status: "met", evidence: "test" }]), [task("AC-7 Unchanged (GET /x): answers 401")]).length, 1);
});

test("a case the change altered cannot be approved", () => {
  const coverage = [{ ref: TAB, status: "not_met", evidence: "db:m became db:db:migrate" }];
  assert.match(problems(report(coverage))[0], /is not_met and no finding is required/);
  const finding = { id: "F1", severity: "high", category: "regression", description: "Tab corrupts the line", evidence: "bash -i", required: true };
  assert.deepEqual(problems(report(coverage, { outcome: "NEEDS_CHANGES", findings: [finding] })), []);
});

test("architecture reviews, blocked reviews and workflows without such a case are not affected", () => {
  assert.deepEqual(problems(report([], { kind: "architecture" })), []);
  assert.deepEqual(problems(report([], { outcome: "BLOCKED", blockedReason: "code missing" })), []);
  assert.deepEqual(problems(report([]), [task("AC-1 x")]), []);
});

test("a criterion that looks like one but would not be recognised is refused with the plan", () => {
  const plan = (c) => validatePlan({ ...createWorkflow({ title: "t", request: "r", config: loadDefaults() }), tasks: [task(c)] }, loadDefaults()).map((e) => e.message);
  assert.match(plan("Unchanged: Tab adds nothing").join(), /must read "Unchanged \(<short name of the case>\)/);
  assert.match(plan("Unchanged (Tab)").join(), /must read/);
  assert.deepEqual(plan(TAB), []);
  assert.deepEqual(plan("Unchanged names print as before"), []);
});

test("the final report must name the case", () => {
  const m = { ...createWorkflow({ title: "t", request: "r", config: loadDefaults() }), tasks };
  const about = (text) => finalReportFailures(m, text).filter((f) => /left out/.test(f));
  assert.match(about("| AC-1 | met | test |")[0], /"Tab after `db:m` in bash"/);
  assert.deepEqual(about("| Unchanged (Tab after db:m in bash) | not_verifiable | no shell |"), []);
});

test("the plan, the review and the report all tell the model about the rule", () => {
  for (const f of ["workflows/decomposition", "workflows/quick", "workflows/review", "templates/plan", "templates/review-brief", "templates/final-report", "agents/reviewer-contract"]) {
    assert.match(readFileSync(new URL(`../plugins/fabwright/core/${f}.md`, import.meta.url), "utf8"), /\bUnchanged`? ?\(/, f);
  }
});
