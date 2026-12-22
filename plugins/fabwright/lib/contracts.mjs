// Semantic contract rules that JSON Schema cannot express, plus config loading.
// Every check returns an array of { path, message }; empty means valid.

import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SchemaRegistry } from "./schema.mjs";
import { matchesAny } from "./glob.mjs";
import { originAllowed } from "./verification.mjs";

export const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SCHEMA_DIR = join(PLUGIN_ROOT, "core", "schemas");
export const DEFAULTS_PATH = join(PLUGIN_ROOT, "core", "defaults.json");

let registry;
export function schemas() {
  registry ??= SchemaRegistry.fromDirectory(SCHEMA_DIR);
  return registry;
}

export const schemaId = (name) => `fabwright/${name}.schema.json`;

// ---------------------------------------------------------------- config

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep-merge plain objects; arrays and scalars from `override` replace. */
export function deepMerge(base, override) {
  if (!isPlainObject(base) || !isPlainObject(override)) return structuredClone(override);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(override)) {
    out[k] = k in out && isPlainObject(out[k]) && isPlainObject(v) ? deepMerge(out[k], v) : structuredClone(v);
  }
  return out;
}

export function loadDefaults() {
  return JSON.parse(readFileSync(DEFAULTS_PATH, "utf8"));
}

/**
 * Resolve the effective config for a repository.
 * Returns { config, errors, source } where errors cover both the repo file
 * (schema) and the merged result (semantics).
 */
export function loadConfig(repoRoot) {
  const path = join(repoRoot, ".fabwright", "config.json");
  const defaults = loadDefaults();
  if (!existsSync(path)) {
    return { config: defaults, errors: checkConfigSemantics(defaults), source: "defaults" };
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return { config: defaults, errors: [{ path: ".fabwright/config.json", message: `invalid JSON: ${e.message}` }], source: "defaults" };
  }
  return resolveConfig(raw, defaults);
}

export function resolveConfig(raw, defaults = loadDefaults()) {
  const errors = schemas().validate(schemaId("config"), raw);
  if (errors.length) return { config: defaults, errors, source: "defaults" };
  const config = deepMerge(defaults, raw);
  return { config, errors: checkConfigSemantics(config), source: "repo" };
}

export function checkConfigSemantics(config) {
  const errors = [];
  const t = config.classification?.thresholds ?? {};
  if (t.standard !== undefined && t.fullSpec !== undefined && t.fullSpec <= t.standard) {
    errors.push({ path: "$.classification.thresholds", message: "fullSpec must be greater than standard" });
  }
  for (const [name, role] of Object.entries(config.roles ?? {})) {
    if (role.enabled === false) continue;
    if (!role.agent) errors.push({ path: `$.roles.${name}`, message: "enabled role needs an agent" });
    if (!role.kind) errors.push({ path: `$.roles.${name}`, message: "enabled role needs a kind (worker|reviewer|researcher)" });
  }
  const enabledReviewers = Object.values(config.roles ?? {}).filter((r) => r.enabled !== false && r.kind === "reviewer");
  if (enabledReviewers.length === 0) {
    errors.push({ path: "$.roles", message: "at least one reviewer role must be enabled" });
  }
  const verification = config.verification ?? {};
  if (config.roles?.verifier?.enabled && verification.baseUrl && !originAllowed(verification.baseUrl, verification.allowedOrigins)) {
    errors.push({ path: "$.verification.baseUrl", message: `${verification.baseUrl} is outside verification.allowedOrigins; the verifier could not open it` });
  }
  for (const kind of [...(config.validation?.preReview ?? []), ...(config.validation?.final ?? [])]) {
    if (!(kind in (config.validation?.commands ?? {}))) {
      errors.push({ path: "$.validation", message: `unknown command kind "${kind}"` });
    }
  }
  return errors;
}

const TIERS = new Set(["reasoning", "efficient", "light"]);

/**
 * Model alias to pass as the Agent tool's `model` parameter for a role,
 * or null to let the agent's frontmatter default apply.
 */
export function resolveModel(config, roleName) {
  const ref = config.roles?.[roleName]?.model ?? null;
  if (ref === null) return null;
  return TIERS.has(ref) ? config.models?.tiers?.[ref] ?? null : ref;
}

/** Effort levels, lowest first (common.schema.json#/$defs/effortLevel). */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"];

/** The next effort level up, or the same level at `max`. */
export function raiseEffort(level) {
  const i = EFFORT_LEVELS.indexOf(level);
  if (i < 0) throw new Error(`unknown effort level ${level}`);
  return EFFORT_LEVELS[Math.min(i + 1, EFFORT_LEVELS.length - 1)];
}

/**
 * Effort level to pass as the Agent tool's `effort` parameter for a role in
 * a workflow mode, or null to let the agent's frontmatter default apply.
 * The role's own per-mode value wins over its kind's; `effort: null` on the
 * role, an unknown role or no mode yet (unclassified workflow) give null.
 * With `priorAttempts > 0` (a task retried after a failure or sent back by a
 * review) the level goes up one step, once, unless
 * `execution.raiseEffortOnRetry` is false. See ADR-0018. A `recheck` run (a
 * dependant reopened because a task it depends on changed) neither failed nor
 * was sent back, so it keeps the mode's level (ADR-0018, amendment).
 */
export function resolveEffort(config, roleName, mode, { priorAttempts = 0, recheck = false } = {}) {
  const role = config.roles?.[roleName];
  if (!role || !mode) return null;
  if (role.effort === null) return null;
  const base = role.effort?.[mode] ?? config.effort?.[role.kind]?.[mode] ?? null;
  if (base === null || priorAttempts < 1 || recheck || config.execution?.raiseEffortOnRetry === false) return base;
  return raiseEffort(base);
}

// --------------------------------------------------------------- reports

const CRITERION_ID = /\b(?:N?FR|AC|SC)-[0-9]+\b/g;
const TEST_CATEGORIES = new Set(["testing", "test-coverage"]);

/**
 * Requirement and criterion IDs of the workflow: each task's `requirementRefs`,
 * and the IDs (AC-n, FR-n, NFR-n, SC-n) named in its acceptance criteria.
 * IDs are compared as written: FR-1 and FR-001 are different IDs.
 */
export function criterionIds(tasks) {
  const ids = new Set();
  for (const t of tasks ?? []) {
    for (const r of t.requirementRefs ?? []) ids.add(r);
    for (const c of t.acceptanceCriteria ?? []) for (const id of String(c).match(CRITERION_ID) ?? []) ids.add(id);
  }
  return ids;
}

const UNCHANGED = /^(?:([A-Z]+-[0-9]+)[:.]?\s+)?Unchanged \((.+?)\):\s*\S/;
const flat = (s) => String(s ?? "").toLowerCase().replace(/[`*"'“”]/g, "").replace(/\s+/g, " ").trim();

/** Whether `text` names the case of an `Unchanged (<case>)` criterion, whatever its quotes and spacing. */
export const namesCase = (text, name) => flat(text).includes(flat(name));

/**
 * The cases the plan leaves out and says stay as they are: the acceptance criteria
 * `Unchanged (<case>): <what it does today>, verified by …` (ADR-0041), as { name, id, byReading }.
 * `byReading`: the criterion says nobody runs the case, so nothing can show it is met.
 */
export function unchangedCases(tasks) {
  const cases = new Map();
  for (const t of tasks ?? []) for (const c of t.acceptanceCriteria ?? []) {
    const hit = String(c).match(UNCHANGED);
    if (hit && !cases.has(flat(hit[2]))) cases.set(flat(hit[2]), { name: hit[2], id: hit[1] ?? null, byReading: /verified by reading/i.test(c) });
  }
  return [...cases.values()];
}

/**
 * Criteria that start like an `Unchanged` one and would not be recognised, so nothing would check
 * them, and those that do not quote today's result: "it is still split" also holds for a worse split.
 */
export function unchangedCriteriaErrors(tasks) {
  return (tasks ?? []).flatMap((t, i) => (t.acceptanceCriteria ?? []).flatMap((c) => {
    if (!/^(?:[A-Z]+-[0-9]+[:.]?\s+)?Unchanged\s*[:(]/.test(c)) return [];
    const error = (message) => [{ path: `$.tasks[${i}].acceptanceCriteria`, message: `"${c.slice(0, 60)}" ${message}` }];
    const hit = c.match(UNCHANGED);
    if (!hit) return error('must read "Unchanged (<short name of the case>): <what it does today>, verified by <test or check>"');
    const today = c.slice(hit[0].length - 1).split(/verified by/i)[0];
    if (/verified by reading/i.test(c) || /`[^`]+`/.test(today)) return [];
    return error("must quote in backticks the exact result the case gives today (the output, the status code, the line on the screen), so that a different result cannot pass");
  }));
}

/** The workflow's criterion IDs that `text` names. */
const namedIds = (text, ids) => (String(text ?? "").match(CRITERION_ID) ?? []).filter((id) => ids.has(id));

/**
 * A report whose `validationStatus.commands[].kind` is a name of the agent's own
 * ("vet", "race") gets "custom" there: the command itself says what ran, and
 * sending the report back for the label costs a whole reply (ADR-0040).
 */
export function normalizeReport(report) {
  const commands = report?.validationStatus?.commands;
  if (!Array.isArray(commands)) return report;
  const known = schemas().schemas.get(schemaId("common")).$defs.commandResult.properties.kind.enum;
  const named = (c) => typeof c?.kind === "string" && !known.includes(c.kind);
  if (!commands.some(named)) return report;
  return { ...report, validationStatus: { ...report.validationStatus, commands: commands.map((c) => (named(c) ? { ...c, kind: "custom" } : c)) } };
}

/**
 * Rules tying the review outcome to its findings. `criterionIds` (from
 * `criterionIds(m.tasks)`) enables the rules for test findings about a
 * named criterion (ADR-0028); without it they do not run. `taskIds`, when
 * given, is the set such a finding's `taskId` must belong to. `unchanged` (from
 * `unchangedCases(m.tasks)`) lists the cases a code review must check (ADR-0041).
 */
export function checkReviewReport(report, { criterionIds: ids = new Set(), taskIds = null, unchanged = [] } = {}) {
  const errors = schemas().validate(schemaId("review-report"), report);
  if (errors.length) return errors;
  const testedIds = new Map(); // criterion ID -> finding IDs of test findings that name it
  report.findings.forEach((f, i) => {
    const low = f.severity === "low" || f.severity === "info";
    if (f.category === "correctness" && low) {
      errors.push({ path: `$.findings[${i}].severity`, message: `${f.id} is a correctness finding with severity ${f.severity}: wrong behaviour on any path, however narrow, is at least medium. If no behaviour is wrong, use the category that fits` });
    }
    if (!TEST_CATEGORIES.has(f.category)) return;
    const named = [...new Set([...namedIds(f.description, ids), ...namedIds(f.evidence, ids)])];
    for (const id of named) testedIds.set(id, [...(testedIds.get(id) ?? []), f.id]);
    if (named.length && low) {
      errors.push({ path: `$.findings[${i}].severity`, message: `${f.id} is a ${f.category} finding about ${named.join(", ")} with severity ${f.severity}: a gap in the tests of a criterion of this workflow is at least medium (missing required coverage is high)` });
    }
    // Without both, the polish round cannot send it back (ADR-0024), and the gap ends up a follow-up.
    if (named.length && !f.taskId) {
      errors.push({ path: `$.findings[${i}].taskId`, message: `${f.id} is a ${f.category} finding about ${named.join(", ")} without a taskId: name the task whose scope holds the test, so the gap can be sent back to it` });
    } else if (named.length && taskIds && !new Set(taskIds).has(f.taskId)) {
      errors.push({ path: `$.findings[${i}].taskId`, message: `${f.id} names task ${f.taskId}, which is not a task of this workflow (${[...taskIds].join(", ")})` });
    }
    if (named.length && !f.suggestedChange?.trim()) {
      errors.push({ path: `$.findings[${i}].suggestedChange`, message: `${f.id} is a ${f.category} finding about ${named.join(", ")} without a suggestedChange: describe the test to add, so the gap can be sent back to its task` });
    }
  });
  (report.requirementsCoverage ?? []).forEach((c, i) => {
    if (c.status !== "met") return;
    for (const id of namedIds(c.ref, ids)) {
      const by = testedIds.get(id);
      if (by) errors.push({ path: `$.requirementsCoverage[${i}].status`, message: `${id} is met while test finding ${by.join(", ")} names it: a criterion whose test is missing or does not check it is partial` });
    }
  });
  const required = report.findings.filter((f) => f.required);
  if (report.kind === "code" && report.outcome !== "BLOCKED") {
    for (const u of unchanged) {
      const items = (report.requirementsCoverage ?? []).filter((c) => (u.id && namedIds(c.ref, new Set([u.id])).length) || (/unchanged/i.test(c.ref) && namesCase(c.ref, u.name)));
      if (!items.some((c) => c.evidence?.trim())) {
        errors.push({ path: "$.requirementsCoverage", message: `no item with evidence for "Unchanged (${u.name})": the user was told this case stays as it is. Run it with the change, or mark it not_verifiable and say why` });
      } else if (u.byReading && items.some((c) => c.status === "met")) {
        errors.push({ path: "$.requirementsCoverage", message: `"Unchanged (${u.name})" is verified by reading, so it cannot be met: mark it not_verifiable, with what you read or ran as evidence` });
      } else if (items.some((c) => c.status === "not_met") && !required.length) {
        errors.push({ path: "$.findings", message: `"Unchanged (${u.name})" is not_met and no finding is required: the change alters a case the user was told stays as it is` });
      }
    }
  }
  const severe = report.findings.filter((f) => f.severity === "critical" || f.severity === "high");
  switch (report.outcome) {
    case "APPROVED":
      if (required.length) errors.push({ path: "$.outcome", message: "APPROVED cannot have required findings" });
      if (severe.length) errors.push({ path: "$.outcome", message: "APPROVED cannot have critical/high findings" });
      break;
    case "APPROVED_WITH_WARNINGS":
      if (required.length) errors.push({ path: "$.outcome", message: "APPROVED_WITH_WARNINGS cannot have required findings" });
      if (report.findings.length === 0) errors.push({ path: "$.outcome", message: "APPROVED_WITH_WARNINGS needs at least one finding" });
      break;
    case "NEEDS_CHANGES":
      if (!required.length) errors.push({ path: "$.outcome", message: "NEEDS_CHANGES needs at least one required finding" });
      break;
    case "BLOCKED":
      if (!report.blockedReason) errors.push({ path: "$.blockedReason", message: "BLOCKED needs a blockedReason" });
      break;
  }
  const { independent, implementedBy } = report.independence;
  if (independent && implementedBy.includes(report.reviewer)) {
    errors.push({ path: "$.independence", message: "reviewer is also an implementer; review is not independent" });
  }
  return errors;
}

/** Rules tying a worker report to the task it answers. */
export function checkWorkerReport(report, task) {
  const errors = schemas().validate(schemaId("worker-report"), report);
  if (errors.length) return errors;
  if (task && report.taskId !== task.id) {
    errors.push({ path: "$.taskId", message: `report is for ${report.taskId}, expected ${task.id}` });
  }
  if (report.status === "blocked" && !report.blockedReason) {
    errors.push({ path: "$.blockedReason", message: "blocked report needs a blockedReason" });
  }
  if (task) {
    const declared = new Set(report.scopeDeviations.map((d) => d.path));
    for (const f of report.filesChanged) {
      if (!matchesAny(f.path, task.scope.files) && !declared.has(f.path)) {
        // A scope written with glob escapes ("[[]slug]") matches nothing: say so, since the worker did nothing wrong.
        const unescaped = task.scope.files.map((p) => p.replace(/\[\[\]/g, "[").replace(/\[\]\]/g, "]"));
        const hint = matchesAny(f.path, unescaped) ? " (the task scope escapes brackets, which are literal in scope patterns: fix the scope, not the report)" : "";
        errors.push({ path: "$.filesChanged", message: `${f.path} is outside task scope and not declared in scopeDeviations${hint}` });
      }
    }
  }
  return errors;
}
