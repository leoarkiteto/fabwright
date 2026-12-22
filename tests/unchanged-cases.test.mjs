// ADR-0041: a case the plan leaves out is checked, not predicted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReviewReport, loadDefaults, unchangedCases } from "../plugins/fabwright/lib/contracts.mjs";
import { createWorkflow, finalReportFailures, validatePlan } from "../plugins/fabwright/lib/state.mjs";

// The case from the urfave/cli runs: the plans said it "still does not complete", and the change made it type "db:db:migrate".
const TAB = "Unchanged (Tab after `db:m` in bash): the line stays `app db:m`, verified by a test that types it in an interactive bash";
const task = (...acceptanceCriteria) => ({ id: "T1", title: "t", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["**"] }, acceptanceCriteria });
const tasks = [task("AC-1 colons are escaped", TAB)];
const report = (coverage, extra = {}) => ({ schemaVersion: 1, workflowId: "wf-20261222-x", kind: "code", reviewer: "fabwright:code-reviewer", attempt: 1, outcome: "APPROVED",
  independence: { independent: true, implementedBy: ["orchestrator"] }, subject: { taskIds: ["T1"] }, findings: [], requirementsCoverage: coverage, validationStatus: { status: "passed" }, ...extra });
const problems = (r, list = tasks) => checkReviewReport(r, { unchanged: unchangedCases(list) }).map((e) => e.message);

test("the cases are read from the criteria, with an ID or nested brackets, each once", () => {
  assert.deepEqual(unchangedCases([task(TAB, "AC-7: Unchanged (GET /x (no auth)): answers 401, verified by a test"), task(TAB)]),
    [{ name: "Tab after `db:m` in bash", id: null, byReading: false }, { name: "GET /x (no auth)", id: "AC-7", byReading: false }]);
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

// Run 1 of 2026-12-22: the plan had run the case, wrote "by reading", and the review and the report said met.
const READ = "Unchanged (Tab after db:m in bash): the script offers no command, verified by reading the script's word handling";

test("a case verified by reading is never met, in the review or in the final report", () => {
  const list = [task(READ)];
  const covered = (status) => problems(report([{ ref: READ, status, evidence: "probe with COMP_WORDS=(app remote db : m)" }]), list);
  assert.match(covered("met")[0], /is verified by reading, so it cannot be met: mark it not_verifiable/);
  assert.deepEqual(covered("not_verifiable"), []);
  const m = { ...createWorkflow({ title: "t", request: "r", config: loadDefaults() }), tasks: list };
  const about = (text) => finalReportFailures(m, text).filter((f) => /nobody ran|left out/.test(f));
  assert.match(about("| Unchanged (Tab after db:m in bash) | met | reviewer probe |\n| AC-5 | not_verifiable | fish |")[0], /nobody ran the case\(s\) "Tab after db:m in bash"/);
  assert.deepEqual(about("| Unchanged (Tab after db:m in bash) | not_verifiable | read only |"), []);
  assert.equal(about("| AC-1 | met | x |").length, 1, "a missing case is reported once, as missing");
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
  // Run 2 of the click task: the cut moved from a hyphen to between two letters, and this was "met".
  assert.match(plan("Unchanged (word longer than the line): it is still split so that lines stay within the width, verified by a test").join(), /must quote in backticks the exact result/);
  assert.match(plan("Unchanged (long word): it is still split, verified by `pytest tests/x.py`").join(), /must quote/, "the command is not the result");
  assert.match(plan("Unchanged (Tab after `db:m`): adds nothing, verified by a test").join(), /must quote/, "nor is the name of the case");
  assert.deepEqual(plan("Unchanged (GET /x (no auth)): answers `401`, verified by running again: curl -i /x"), []);
  assert.deepEqual(plan(READ), [], "a case nobody ran has no result to quote");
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

test("the example in the decomposition rules is a criterion the plan accepts", () => {
  const text = readFileSync(new URL("../plugins/fabwright/core/workflows/decomposition.md", import.meta.url), "utf8");
  const example = text.match(/``(Unchanged \(.+?)``/)[1];
  assert.deepEqual(validatePlan({ ...createWorkflow({ title: "t", request: "r", config: loadDefaults() }), tasks: [task(example)] }, loadDefaults()), []);
});
