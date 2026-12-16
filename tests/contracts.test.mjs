import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SchemaRegistry, SchemaError, formatErrors } from "../plugins/fabwright/lib/schema.mjs";
import {
  schemas, schemaId, SCHEMA_DIR, loadDefaults, resolveConfig, resolveModel, resolveEffort,
  checkReviewReport, checkWorkerReport, criterionIds, deepMerge,
} from "../plugins/fabwright/lib/contracts.mjs";

const FIXTURES = new URL("./fixtures/contracts/", import.meta.url).pathname;
const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const schemaFor = (file) => schemaId(file.split(".")[0]);

test("every schema loads, uses only supported keywords and resolves its $refs", () => {
  const reg = SchemaRegistry.fromDirectory(SCHEMA_DIR);
  const files = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".schema.json"));
  assert.equal(reg.schemas.size, files.length);
});

test("validator rejects unsupported keywords instead of ignoring them", () => {
  const reg = new SchemaRegistry();
  assert.throws(() => reg.add({ $id: "x", type: "object", oneOf: [] }), SchemaError);
  assert.throws(() => reg.add({ $id: "y", type: "string", format: "email" }), SchemaError);
});

for (const file of readdirSync(join(FIXTURES, "valid"))) {
  test(`valid fixture passes: ${file}`, () => {
    const errors = schemas().validate(schemaFor(file), load(join(FIXTURES, "valid", file)));
    assert.deepEqual(errors, [], formatErrors(errors));
  });
}

for (const file of readdirSync(join(FIXTURES, "invalid"))) {
  test(`invalid fixture fails with expected error: ${file}`, () => {
    const { _expect, ...doc } = load(join(FIXTURES, "invalid", file));
    const errors = schemas().validate(schemaFor(file), doc);
    assert.ok(errors.length > 0, "expected validation errors");
    assert.ok(errors.some((e) => e.message.includes(_expect)), `expected "${_expect}" in:\n${formatErrors(errors)}`);
  });
}

test("defaults.json is a valid config and semantically consistent", () => {
  const defaults = loadDefaults();
  const { $schema, ...rest } = defaults;
  assert.deepEqual(schemas().validate(schemaId("config"), defaults), []);
  const { errors } = resolveConfig({ schemaVersion: 1 }, defaults);
  assert.deepEqual(errors, []);
  assert.ok(rest.review.maxIterations === 3, "default review iteration limit is 3");
});

test("repo config deep-merges over defaults; arrays replace", () => {
  const { config, errors, source } = resolveConfig(load(join(FIXTURES, "valid", "config.custom.json")));
  assert.deepEqual(errors, []);
  assert.equal(source, "repo");
  assert.equal(config.models.tiers.efficient, "haiku");
  assert.equal(config.models.tiers.reasoning, "opus", "untouched tier keeps default");
  assert.equal(config.roles["frontend-worker"].enabled, false);
  assert.equal(config.roles["frontend-worker"].agent, "fabwright:frontend-worker");
  assert.deepEqual(config.validation.preReview, ["lint", "test"]);
  assert.equal(config.review.architecture.full_spec, "always");
  assert.equal(config.review.architecture.standard, "always");
  assert.deepEqual(deepMerge({ a: [1, 2] }, { a: [3] }), { a: [3] });
});

test("invalid repo config falls back to defaults and reports errors", () => {
  const { errors, source } = resolveConfig({ schemaVersion: 1, review: { maxIterations: 0 } });
  assert.equal(source, "defaults");
  assert.ok(errors.length > 0);
});

test("validation.env takes string values per known kind and valid variable names", () => {
  const ok = resolveConfig({ schemaVersion: 1, validation: { env: { build: { NEXT_PUBLIC_API: "https://placeholder.example", _X1: "" } } } });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.config.validation.env.build.NEXT_PUBLIC_API, "https://placeholder.example");
  for (const env of [{ deploy: { A: "1" } }, { build: { "BAD-NAME": "1" } }, { build: { A: 1 } }]) {
    assert.ok(resolveConfig({ schemaVersion: 1, validation: { env } }).errors.length > 0, JSON.stringify(env));
  }
});

test("semantic config errors are reported", () => {
  const cases = [
    [{ schemaVersion: 1, classification: { thresholds: { standard: 8, fullSpec: 6 } } }, "fullSpec must be greater"],
    [{ schemaVersion: 1, roles: { "x-worker": { model: "sonnet" } } }, "needs an agent"],
    [{ schemaVersion: 1, roles: { "code-reviewer": { enabled: false }, "architecture-reviewer": { enabled: false } } }, "at least one reviewer"],
  ];
  for (const [raw, expect] of cases) {
    const { errors } = resolveConfig(raw);
    assert.ok(errors.some((e) => e.message.includes(expect)), `${expect}: ${formatErrors(errors)}`);
  }
});

test("model routing resolves tiers, aliases and agent defaults", () => {
  const { config } = resolveConfig(load(join(FIXTURES, "valid", "config.custom.json")));
  assert.equal(resolveModel(config, "backend-worker"), "haiku", "efficient tier overridden to haiku");
  assert.equal(resolveModel(config, "code-reviewer"), "opus");
  assert.equal(resolveModel(config, "api-worker"), "sonnet", "direct alias");
  const { config: c2 } = resolveConfig({ schemaVersion: 1, roles: { "qa-worker": { model: null } } });
  assert.equal(resolveModel(c2, "qa-worker"), null, "null means agent frontmatter default");
  assert.equal(resolveModel(c2, "unknown-role"), null);
});

test("role descriptions: every built-in worker has one, custom roles may, and they are bounded", () => {
  const defaults = loadDefaults();
  for (const [name, role] of Object.entries(defaults.roles)) {
    if (role.kind === "worker") assert.ok(role.description, `${name} needs a description`);
  }
  const custom = (role) => resolveConfig({ schemaVersion: 1, roles: { "data-worker": { agent: "data-worker", kind: "worker", ...role } } });
  const { config, errors } = custom({ description: "dbt models and data pipelines." });
  assert.deepEqual(errors, []);
  assert.equal(config.roles["data-worker"].description, "dbt models and data pipelines.");
  assert.deepEqual(custom({}).errors, [], "optional: configs written before the key stay valid");
  for (const bad of ["", "x".repeat(301), 1]) assert.ok(custom({ description: bad }).errors.length, `rejected: ${bad}`);
  const rerouted = resolveConfig({ schemaVersion: 1, roles: { "backend-worker": { agent: "api-specialist" } } }).config;
  assert.equal(rerouted.roles["backend-worker"].description, defaults.roles["backend-worker"].description, "a rerouted role keeps its description");
});

test("effort routing resolves per kind and mode, with role overrides", () => {
  const defaults = loadDefaults();
  assert.equal(resolveEffort(defaults, "backend-worker", "quick"), "low");
  assert.equal(resolveEffort(defaults, "backend-worker", "full_spec"), "high");
  assert.equal(resolveEffort(defaults, "code-reviewer", "standard"), "high");
  assert.equal(resolveEffort(defaults, "research-worker", "quick"), "low");
  assert.equal(resolveEffort(defaults, "backend-worker", null), null, "no mode yet: agent default");
  assert.equal(resolveEffort(defaults, "unknown-role", "quick"), null);
  const { config, errors } = resolveConfig({
    schemaVersion: 1,
    effort: { worker: { quick: "medium" } },
    roles: { "qa-worker": { effort: { standard: "xhigh" } }, "devops-worker": { effort: null } },
  });
  assert.deepEqual(errors, []);
  assert.equal(resolveEffort(config, "backend-worker", "quick"), "medium", "kind override merges over defaults");
  assert.equal(resolveEffort(config, "backend-worker", "standard"), "medium", "unchanged modes keep defaults");
  assert.equal(resolveEffort(config, "qa-worker", "standard"), "xhigh", "role override wins");
  assert.equal(resolveEffort(config, "qa-worker", "full_spec"), "high", "role falls back to its kind per mode");
  assert.equal(resolveEffort(config, "devops-worker", "full_spec"), null, "null omits the parameter");
  assert.ok(resolveConfig({ schemaVersion: 1, effort: { worker: { quick: "extreme" } } }).errors.length, "unknown level rejected");
  assert.ok(resolveConfig({ schemaVersion: 1, effort: { worker: { fast: "low" } } }).errors.length, "unknown mode rejected");
  assert.equal(resolveEffort(defaults, "backend-worker", "standard", { priorAttempts: 1 }), "high", "retry raises one level");
  assert.equal(resolveEffort(defaults, "backend-worker", "standard", { priorAttempts: 3 }), "high", "only once, whatever the attempt");
  assert.equal(resolveEffort(defaults, "backend-worker", "standard", { priorAttempts: 0 }), "medium");
  assert.equal(resolveEffort(defaults, "backend-worker", "standard", { priorAttempts: 1, recheck: true }), "medium", "a re-check after a dependency changed is not raised");
  assert.equal(resolveEffort(config, "devops-worker", "full_spec", { priorAttempts: 1 }), null, "null stays null on retry");
  assert.equal(resolveEffort({ ...config, effort: { worker: { standard: "max" } }, roles: { "backend-worker": { kind: "worker" } } },
    "backend-worker", "standard", { priorAttempts: 1 }), "max", "max stays max");
  const noRaise = resolveConfig({ schemaVersion: 1, execution: { raiseEffortOnRetry: false } }).config;
  assert.equal(resolveEffort(noRaise, "backend-worker", "standard", { priorAttempts: 1 }), "medium", "raise can be turned off");
  assert.ok(resolveConfig({ schemaVersion: 1, execution: { raiseEffortOnRetry: "yes" } }).errors.length, "boolean only");
});

test("review outcome must agree with findings", () => {
  const base = load(join(FIXTURES, "valid", "review-report.needs-changes.json"));
  assert.deepEqual(checkReviewReport(base), []);
  const approvedWithRequired = { ...base, outcome: "APPROVED" };
  assert.ok(checkReviewReport(approvedWithRequired).some((e) => e.message.includes("required findings")));
  const noRequired = { ...base, findings: base.findings.map((f) => ({ ...f, required: false })) };
  assert.ok(checkReviewReport(noRequired).some((e) => e.message.includes("NEEDS_CHANGES needs")));
  const warnings = { ...noRequired, outcome: "APPROVED_WITH_WARNINGS", findings: [noRequired.findings[1]] };
  assert.deepEqual(checkReviewReport(warnings), []);
  const blocked = { ...base, outcome: "BLOCKED" };
  assert.ok(checkReviewReport(blocked).some((e) => e.message.includes("blockedReason")));
});

test("a correctness finding is at least medium", () => {
  const base = load(join(FIXTURES, "valid", "review-report.needs-changes.json"));
  const report = (category, severity) => ({ ...base, outcome: "APPROVED_WITH_WARNINGS",
    findings: [{ id: "F1", severity, category, description: "state survives logout", evidence: "src/a.js:1", required: false }] });
  for (const s of ["low", "info"]) assert.match(JSON.stringify(checkReviewReport(report("correctness", s))), /F1 is a correctness finding.*at least medium/, s);
  assert.deepEqual(checkReviewReport(report("correctness", "medium")), []);
  assert.deepEqual(checkReviewReport(report("conventions", "low")), []);
});

test("a test finding about a criterion of the workflow is at least medium (ADR-0028)", () => {
  const base = load(join(FIXTURES, "valid", "review-report.needs-changes.json"));
  const tasks = [
    { id: "T1", acceptanceCriteria: ["AC-5 (FR-3): mountedRef is true after a StrictMode remount", "AC-7: /subscription shows no update-depth error, verified by verifier: …"] },
    { id: "T2", acceptanceCriteria: ["Regression: a.test.tsx fails without the fix, verified by red-check"] },
  ];
  const ids = criterionIds(tasks);
  assert.deepEqual([...ids].sort(), ["AC-5", "AC-7", "FR-3"]);
  // F1 of the SPK-988 replay (0.11.0-beta), as recorded.
  const spk988 = { id: "F1", severity: "low", category: "testing", required: false, taskId: "T2",
    description: "AC-5 (StrictMode mount -> unmount -> remount leaves mountedRef true) has no test. Reverting meal-plan-context.tsx:75 would leave every test green because no test renders under React.StrictMode.",
    evidence: "client/src/context/__tests__/meal-plan-context.test.tsx:49-57 renders without StrictMode; no StrictMode usage in the file.",
    suggestedChange: "Add a test that renders `<React.StrictMode>{ui()}</React.StrictMode>` and asserts hasLoaded becomes true." };
  const ac5Met = { ref: "AC-5", status: "met", evidence: "Verified by code only, no StrictMode test (see F1)." };
  const report = (findings, coverage = []) => ({ ...base, outcome: "APPROVED_WITH_WARNINGS", findings, requirementsCoverage: coverage });
  const msgs = (r, opts = { criterionIds: ids }) => checkReviewReport(r, opts).map((e) => `${e.path} ${e.message}`);

  const got = msgs(report([spk988], [ac5Met]));
  assert.ok(got.some((m) => /findings\[0\]\.severity F1 is a testing finding about AC-5 .*at least medium/.test(m)), got.join("\n"));
  assert.ok(got.some((m) => /requirementsCoverage\[0\]\.status AC-5 is met while test finding F1/.test(m)), got.join("\n"));
  assert.deepEqual(msgs(report([{ ...spk988, severity: "medium" }], [{ ...ac5Met, status: "partial" }])), [], "the fixed report passes");

  for (const s of ["low", "info"]) assert.equal(msgs(report([{ ...spk988, category: "test-coverage", severity: s }])).length, 1, `test-coverage ${s}`);
  assert.deepEqual(msgs(report([{ ...spk988, category: "test-coverage", severity: "high" }])), []);
  assert.equal(msgs(report([{ ...spk988, description: "FR-3 is only checked by AC-5's test", evidence: "a.test.tsx:1" }])).length, 1, "an FR named only in the criteria counts");

  // Not this workflow's criterion, not a test category, or no IDs given: the rule does not apply.
  assert.deepEqual(msgs(report([{ ...spk988, description: "AC-9 has no test", evidence: "a.test.tsx:1" }])), [], "AC-9 is not a criterion of the tasks");
  assert.deepEqual(msgs(report([{ ...spk988, description: "AC-50 has no test", evidence: "a.test.tsx:1" }])), [], "AC-50 is not AC-5");
  assert.deepEqual(msgs(report([{ ...spk988, description: "redundant assertion in a.test.tsx", evidence: "a.test.tsx:117" }])), [], "untested behaviour that names no criterion is not covered");
  assert.deepEqual(msgs(report([{ ...spk988, category: "maintainability" }], [ac5Met])), []);
  assert.deepEqual(msgs(report([spk988], [ac5Met]), {}), [], "without criterion IDs the rule is off");
  // A met criterion not named by a test finding is fine; partial with a low finding is still a floor error only.
  assert.deepEqual(msgs(report([{ ...spk988, severity: "medium" }], [{ ref: "AC-7", status: "met" }, { ref: "AC-5: mountedRef …", status: "partial" }])), []);
  assert.equal(msgs(report([{ ...spk988, severity: "medium" }], [{ ref: "AC-5: mountedRef is true after a remount", status: "met" }])).length, 1, "a ref with the criterion text after the ID");

  // Without taskId and suggestedChange the polish round cannot send it back (ADR-0024).
  const { taskId, ...noTask } = { ...spk988, severity: "medium" };
  assert.match(msgs(report([noTask])).join("\n"), /findings\[0\]\.taskId F1 .*without a taskId/);
  assert.match(msgs(report([{ ...spk988, severity: "medium", suggestedChange: " " }])).join("\n"), /findings\[0\]\.suggestedChange F1 .*without a suggestedChange/);
  assert.match(msgs(report([{ ...spk988, severity: "medium", taskId: "T9" }]), { criterionIds: ids, taskIds: ["T1", "T2"] }).join("\n"), /T9, which is not a task of this workflow/);
  assert.deepEqual(msgs(report([{ ...spk988, severity: "medium" }]), { criterionIds: ids, taskIds: ["T1", "T2"] }), []);
  assert.deepEqual(msgs(report([{ ...noTask, description: "no test renders under StrictMode", evidence: "a.test.tsx:1" }])), [], "a finding that names no criterion keeps the old rules");
});

test("criterion IDs include each task's requirementRefs, compared as written (ADR-0028)", () => {
  const base = load(join(FIXTURES, "valid", "review-report.needs-changes.json"));
  const tasks = [
    { id: "T1", requirementRefs: ["FR-001", "NFR-002"], acceptanceCriteria: ["Types exported; route returns 501"] },
    { id: "T2", requirementRefs: ["FR-003"], acceptanceCriteria: ["All AC covered by tests"] },
  ];
  const ids = criterionIds(tasks);
  assert.deepEqual([...ids].sort(), ["FR-001", "FR-003", "NFR-002"]);
  const finding = (description) => ({ id: "F1", severity: "low", category: "test-coverage", description, evidence: "tests/refunds/", required: false, taskId: "T2", suggestedChange: "add a test" });
  const report = (f) => ({ ...base, outcome: "APPROVED_WITH_WARNINGS", findings: [f] });
  assert.equal(checkReviewReport(report(finding("FR-001 has no test")), { criterionIds: ids }).length, 1, "FR-001 is only in requirementRefs");
  assert.equal(checkReviewReport(report(finding("NFR-002 has no test")), { criterionIds: ids }).length, 1);
  assert.deepEqual(checkReviewReport(report(finding("FR-1 has no test")), { criterionIds: ids }), [], "FR-1 is not FR-001");
  assert.deepEqual(checkReviewReport(report(finding("NFR-003 has no test")), { criterionIds: ids }), [], "FR-003 inside NFR-003 is not FR-003");
});

test("a reviewer that also implemented cannot claim independence", () => {
  const base = load(join(FIXTURES, "valid", "review-report.needs-changes.json"));
  const selfReview = { ...base, reviewer: "fabwright:backend-worker" };
  assert.ok(checkReviewReport(selfReview).some((e) => e.message.includes("not independent")));
  const honest = { ...selfReview, independence: { ...selfReview.independence, independent: false } };
  assert.deepEqual(checkReviewReport(honest), []);
});

test("worker report must declare files outside task scope", () => {
  const manifest = load(join(FIXTURES, "valid", "manifest.full-spec-executing.json"));
  const task = manifest.tasks[0];
  const report = load(join(FIXTURES, "valid", "worker-report.completed.json"));
  assert.deepEqual(checkWorkerReport(report, task), []);
  const strayed = { ...report, filesChanged: [...report.filesChanged, { path: "src/ledger/index.ts", change: "modified" }] };
  assert.ok(checkWorkerReport(strayed, task).some((e) => e.message.includes("outside task scope")));
  const declared = { ...strayed, scopeDeviations: [{ path: "src/ledger/index.ts", reason: "export needed helper" }] };
  assert.deepEqual(checkWorkerReport(declared, task), []);
  assert.ok(checkWorkerReport({ ...report, taskId: "T9" }, task).some((e) => e.message.includes("expected T1")));
  // A scope that escapes brackets is named as the cause.
  const escaped = { ...task, scope: { files: ["app/recipes/[[]slug]/page.tsx"] } };
  const page = { ...report, filesChanged: [{ path: "app/recipes/[slug]/page.tsx", change: "modified" }], scopeDeviations: [] };
  assert.ok(checkWorkerReport(page, escaped).some((e) => /escapes brackets/.test(e.message)));
  assert.deepEqual(checkWorkerReport(page, { ...task, scope: { files: ["app/recipes/[slug]/page.tsx"] } }), []);
});

test("requirement IDs accept Fabwright and Spec Kit forms", () => {
  const ok = (id) => schemas().validate(schemaId("task"), { id: "T1", title: "t", role: "qa-worker", dependsOn: [], status: "pending", scope: { files: ["x"] }, acceptanceCriteria: ["x"], requirementRefs: [id] });
  for (const id of ["FR-1", "FR-001", "NFR-2", "AC-10", "SC-004"]) assert.deepEqual(ok(id), [], id);
  for (const id of ["REQ-1", "FR1", "fr-1"]) assert.ok(ok(id).length > 0, id);
});

test("task DAG references in fixtures use known task IDs", () => {
  const manifest = load(join(FIXTURES, "valid", "manifest.full-spec-executing.json"));
  const ids = new Set(manifest.tasks.map((t) => t.id));
  for (const t of manifest.tasks) for (const d of t.dependsOn) assert.ok(ids.has(d), `${t.id} -> ${d}`);
});

// The reviewer contract shows the report as one JSON example (not parseable:
// it holds placeholders). Keep the keys of its requirementsCoverage and
// findings items, and the prose that spells them out, equal to the schema.
test("reviewer contract shows exactly the schema's keys for coverage items and findings", () => {
  const contract = readFileSync(new URL("../plugins/fabwright/core/agents/reviewer-contract.md", import.meta.url), "utf8");
  const props = load(join(SCHEMA_DIR, "review-report.schema.json")).properties;
  const schemaKeys = (name) => Object.keys(props[name].items.properties).sort();
  const exampleKeys = (name) => {
    const line = contract.split("\n").find((l) => l.trim().startsWith(`"${name}": [{`));
    assert.ok(line, `example line for ${name}`);
    return [...line.matchAll(/"(\w+)":/g)].map((m) => m[1]).filter((k) => k !== name).sort();
  };
  const proseKeys = (marker) => {
    const line = contract.split("\n").find((l) => l.startsWith(`- a \`${marker}\` item has`));
    assert.ok(line, `prose line for ${marker}`);
    return [...line.split(". It never")[0].matchAll(/`(\w+)`/g)].map((m) => m[1]).filter((k) => k !== marker).sort();
  };
  for (const name of ["requirementsCoverage", "findings"]) {
    assert.deepEqual(exampleKeys(name), schemaKeys(name), `${name}: example keys`);
    assert.deepEqual(proseKeys(name), schemaKeys(name), `${name}: prose keys`);
  }
});

// The worker contract's report example must show the item shape of each
// object array, so a worker never has to guess it (an empty `[]` left
// scopeDeviations undocumented and workers sent strings or extra keys).
test("worker contract shows exactly the schema's keys for object array items", () => {
  const contract = readFileSync(new URL("../plugins/fabwright/core/agents/worker-contract.md", import.meta.url), "utf8");
  const props = load(join(SCHEMA_DIR, "worker-report.schema.json")).properties;
  const exampleKeys = (name) => {
    const line = contract.split("\n").find((l) => l.trim().startsWith(`"${name}": [{`));
    assert.ok(line, `example line for ${name}`);
    return [...line.matchAll(/"(\w+)":/g)].map((m) => m[1]).filter((k) => k !== name).sort();
  };
  for (const name of ["filesChanged", "acceptanceCriteria", "scopeDeviations"]) {
    assert.deepEqual(exampleKeys(name), Object.keys(props[name].items.properties).sort(), `${name}: example keys`);
  }
  const prose = contract.split("\n").find((l) => l.startsWith("- a `scopeDeviations` item has"));
  assert.ok(prose, "prose line for scopeDeviations");
  assert.deepEqual([...prose.split(". It is never")[0].matchAll(/`(\w+)`/g)].map((m) => m[1]).filter((k) => k !== "scopeDeviations").sort(),
    Object.keys(props.scopeDeviations.items.properties).sort(), "scopeDeviations: prose keys");
});

test("the research-worker is a read-only researcher on the light tier", () => {
  const defaults = loadDefaults();
  const role = defaults.roles["research-worker"];
  assert.deepEqual(role, { agent: "fabwright:research-worker", kind: "researcher", model: "light", enabled: true });
  assert.equal(resolveModel(defaults, "research-worker"), "haiku");
  const { errors } = resolveConfig({ schemaVersion: 1, roles: { "docs-researcher": { agent: "docs-researcher", kind: "researcher" } } });
  assert.deepEqual(errors, [], "custom researcher roles validate");

  const agent = readFileSync(new URL("../plugins/fabwright/agents/research-worker.md", import.meta.url), "utf8");
  const tools = agent.match(/^tools: (.+)$/m)[1].split(/,\s*/);
  assert.deepEqual(tools.sort(), ["Glob", "Grep", "Read", "WebFetch", "WebSearch", "mcp__claude_ai_Context7__*", "mcp__context7__*"], "web tools and optional Context7, no write or shell tools");
  assert.match(agent, /^model: haiku$/m);
});

test("the design-worker is a read-only researcher on the efficient tier, with Figma tools only", () => {
  const defaults = loadDefaults();
  assert.deepEqual(defaults.roles["design-worker"], { agent: "fabwright:design-worker", kind: "researcher", model: "efficient", enabled: true,
    effort: { quick: "low", standard: "medium", full_spec: "medium" } });
  // Its own effort map: changing the researcher kind's levels does not move it.
  const moved = resolveConfig({ schemaVersion: 1, effort: { researcher: { quick: "high" } } }).config;
  assert.equal(resolveEffort(moved, "design-worker", "quick"), "low");
  assert.equal(resolveEffort(moved, "research-worker", "quick"), "high");
  assert.equal(resolveModel(defaults, "design-worker"), "sonnet");

  const agent = readFileSync(new URL("../plugins/fabwright/agents/design-worker.md", import.meta.url), "utf8");
  const tools = agent.match(/^tools: (.+)$/m)[1].split(/,\s*/);
  assert.deepEqual(tools.sort(), ["Glob", "Grep", "Read", "mcp__claude_ai_Figma__*", "mcp__figma-desktop__*", "mcp__figma__*", "mcp__plugin_figma_figma__*"], "Figma MCP wildcards, no web, write or shell tools");
  assert.match(agent, /^model: sonnet$/m);
});

test("e2e is a validation kind: in final by default, allowed in preReview, recordable with evidence", () => {
  const defaults = loadDefaults();
  assert.equal(defaults.validation.commands.e2e, null, "unconfigured by default");
  assert.ok(defaults.validation.final.includes("e2e"));
  assert.ok(!defaults.validation.preReview.includes("e2e"), "slow suites stay out of every review round");
  const { config, errors } = resolveConfig({ schemaVersion: 1, validation: { commands: { e2e: "npm run test:e2e" }, preReview: ["test", "e2e"] } });
  assert.deepEqual(errors, []);
  assert.equal(config.validation.commands.e2e, "npm run test:e2e");
  const reg = schemas();
  reg.add({ $id: "test/command-result", $ref: `${schemaId("common")}#/$defs/commandResult` });
  const result = { kind: "e2e", command: "npm run test:e2e", status: "failed", exitCode: 1, artifacts: ["playwright-report"] };
  assert.deepEqual(reg.validate("test/command-result", result), []);
  assert.notDeepEqual(reg.validate("test/command-result", { ...result, artifacts: [""] }), []);
});

test("verification config: the verifier is on by default, and baseUrl must be an allowed origin", () => {
  const defaults = loadDefaults();
  assert.equal(defaults.roles.verifier.enabled, true, "the orchestrator decides when to use it");
  assert.equal(defaults.roles.verifier.kind, "researcher");
  assert.deepEqual(defaults.verification.allowedOrigins, ["http://localhost:*", "http://127.0.0.1:*"]);
  const on = (verification) => resolveConfig({ schemaVersion: 1, roles: { verifier: { enabled: true } }, verification });
  assert.deepEqual(on({ baseUrl: "http://localhost:3000/" }).errors, []);
  assert.match(JSON.stringify(on({ baseUrl: "https://staging.example.com/" }).errors), /outside verification.allowedOrigins/);
  assert.deepEqual(resolveConfig({ schemaVersion: 1, roles: { verifier: { enabled: false } }, verification: { baseUrl: "https://staging.example.com/" } }).errors, [], "role off: not checked");
  assert.match(JSON.stringify(resolveConfig({ schemaVersion: 1, verification: { baseUrl: "https://staging.example.com/" } }).errors), /outside/, "on by default: checked");
  assert.deepEqual(on({ baseUrl: "https://staging.example.com/", allowedOrigins: ["https://staging.example.com"] }).errors, []);
  assert.notDeepEqual(resolveConfig({ schemaVersion: 1, verification: { allowedOrigins: ["staging.example.com"] } }).errors, []);
  assert.notDeepEqual(resolveConfig({ schemaVersion: 1, verification: { allowedOrigins: [] } }).errors, []);
  assert.notDeepEqual(resolveConfig({ schemaVersion: 1, verification: { baseUrl: "file:///x" } }).errors, []);
});

test("verification config: secretNames are dotenv-style names, never values (ADR-0029)", () => {
  assert.deepEqual(loadDefaults().verification.secretNames, []);
  const names = (secretNames) => resolveConfig({ schemaVersion: 1, verification: { secretNames } }).errors;
  assert.deepEqual(names(["TEST_USER_EMAIL", "TEST_USER_PASSWORD"]), []);
  for (const bad of [["password"], ["Hunter22-test"], ["AB"], ["TEST USER"], ["1PASSWORD"], ["X_X", "X_X"]]) {
    assert.notDeepEqual(names(bad), [], JSON.stringify(bad));
  }
});

test("delivery config: defaults, and templates, remote and branches that are safe on a command line (ADR-0033)", () => {
  assert.deepEqual(loadDefaults().delivery, {
    branchName: { withRef: "{ref}-{slug}", withoutRef: "fabwright/{slug}" },
    protectedBranches: [],
    remote: "origin",
    pullRequest: "auto",
    draft: true,
  });
  const errors = (delivery) => resolveConfig({ schemaVersion: 1, delivery }).errors;
  assert.deepEqual(errors({ branchName: { withRef: "feat/{ref}/{slug}", withoutRef: "wf/{id}" }, protectedBranches: ["develop", "release/*"], remote: "upstream", pullRequest: "glab", draft: false }), []);
  const merged = resolveConfig({ schemaVersion: 1, delivery: { branchName: { withRef: "{ref}" } } });
  assert.equal(merged.config.delivery.branchName.withoutRef, "fabwright/{slug}", "objects merge key by key");
  for (const bad of [
    { branchName: { withRef: "{slug}" } },               // no {ref}: the tracker would not link the PR
    { branchName: { withoutRef: "{ref}-{slug}" } },      // {ref} without a ref
    { branchName: { withoutRef: "fabwright" } },         // every workflow on one branch
    { branchName: { withRef: "{ref} {slug}" } },
    { branchName: { withRef: "{ref}-{title}" } },        // unknown placeholder
    { remote: "--force" },
    { remote: "origin;id" },
    { protectedBranches: ["-x"] },
    { pullRequest: "github" },
    { draft: "yes" },
    { push: true },
  ]) assert.notDeepEqual(errors(bad), [], JSON.stringify(bad));
});
