// Workflow state machine, task DAG and review accounting
// (docs/contracts/workflow-state.md). Pure functions: every operation takes a
// manifest and returns a new one, or throws StateError. No I/O here.

import { policyStops } from "./autonomy.mjs";
import { schemas, schemaId, namesCase, unchangedCases, unchangedCriteriaErrors } from "./contracts.mjs";
import { globsMayOverlap } from "./glob.mjs";
import { reviewRequired } from "./classify.mjs";
import { unexplainedTestChanges } from "./test-changes.mjs";
import { verifierCriteria, refMatchesCriterion, DESIGN_REF } from "./verification.mjs";

export class StateError extends Error {
  constructor(message, errors = []) {
    super(message);
    this.errors = errors;
  }
}

// `cancelled` (the user abandoned the workflow) is reachable from every
// non-terminal status, needs user approval, and is final. `failed` means the
// work could not be done, and can be resumed with approval.
export const TRANSITIONS = {
  classifying: ["discovering", "planning", "executing", "failed", "cancelled"],
  discovering: ["specifying", "failed", "cancelled"],
  specifying: ["planning", "discovering", "failed", "cancelled"],
  planning: ["executing", "specifying", "failed", "cancelled"],
  executing: ["reviewing", "integrating", "replanning", "failed", "cancelled"],
  reviewing: ["executing", "replanning", "integrating", "failed", "cancelled"],
  replanning: ["discovering", "planning", "executing", "failed", "cancelled"],
  integrating: ["completed", "executing", "replanning", "failed", "cancelled"],
  completed: [],
  failed: ["replanning", "cancelled"],
  cancelled: [],
};

const COMMON = ["classifying", "executing", "reviewing", "replanning", "integrating", "completed", "failed", "cancelled"];
export const MODE_STATUSES = {
  quick: new Set(COMMON),
  standard: new Set([...COMMON, "planning"]),
  full_spec: new Set([...COMMON, "planning", "discovering", "specifying"]),
};

export const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const APPROVED = new Set(["APPROVED", "APPROVED_WITH_WARNINGS"]);

const nowIso = () => new Date().toISOString();
const clone = (m) => structuredClone(m);

// ------------------------------------------------------------- creation

export function slugify(text) {
  return text
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 40).replace(/-+$/, "") || "workflow";
}

export function workflowId(title, now = nowIso(), existing = []) {
  const base = `wf-${now.slice(0, 10).replace(/-/g, "")}-${slugify(title)}`;
  if (!existing.includes(base)) return base;
  for (let n = 2; ; n++) if (!existing.includes(`${base}-${n}`)) return `${base}-${n}`;
}

export function createWorkflow({ title, request, config, now = nowIso(), existingIds = [], baseRef, branch, followsUp, ref, preexisting, autonomy = false }) {
  const m = {
    schemaVersion: 1,
    id: workflowId(title, now, existingIds),
    title: title.slice(0, 120),
    request,
    mode: "quick",
    status: "classifying",
    blockedOn: null,
    createdAt: now,
    updatedAt: now,
    providers: {
      discovery: { requested: null, used: null, status: "not_applicable" },
      specification: { requested: null, used: null, status: "not_applicable" },
    },
    tasks: [],
    review: { attempts: 0, maxIterations: config.review.maxIterations, history: [] },
    validation: [],
    issues: [],
    artifacts: {},
    history: [{ at: now, to: "classifying", reason: "workflow created" }],
  };
  // The request, verbatim, also lives in a file that briefs can point to (fabwright-state new writes it).
  m.artifacts.request = `.fabwright/workflows/${m.id}/request.md`;
  // The commands run-validation may run, fixed when the workflow starts (ADR-0026).
  m.validationCommands = Object.fromEntries(Object.entries(config.validation?.commands ?? {}).filter(([, c]) => typeof c === "string" && c.trim()));
  if (Object.keys(config.validation?.env ?? {}).length) m.validationEnv = structuredClone(config.validation.env);
  if (baseRef) m.baseRef = baseRef;
  if (branch) m.branch = branch;
  if (followsUp?.length) m.followsUp = structuredClone(followsUp);
  if (ref !== undefined) m.ref = parseRef(ref);
  if (preexisting) m.preexisting = [...new Set(preexisting)];
  if (autonomy) m.autonomy = true;
  return assertValid(m);
}

// ----------------------------------------------------------- validation

export function validateManifest(m) {
  const errors = schemas().validate(schemaId("manifest"), m);
  if (errors.length) return errors;
  errors.push(...validateDag(m.tasks));
  if (!MODE_STATUSES[m.mode].has(m.status)) {
    errors.push({ path: "$.status", message: `status ${m.status} is not visited in mode ${m.mode}` });
  }
  if (m.review.attempts > m.review.maxIterations) {
    errors.push({ path: "$.review.attempts", message: "attempts exceed maxIterations" });
  }
  return errors;
}

function assertValid(m) {
  const errors = validateManifest(m);
  if (errors.length) throw new StateError("manifest invalid", errors);
  return m;
}

/** Duplicate IDs, unknown/self dependencies and cycles. */
export function validateDag(tasks) {
  const errors = [];
  const ids = new Map();
  tasks.forEach((t, i) => {
    if (ids.has(t.id)) errors.push({ path: `$.tasks[${i}].id`, message: `duplicate task id ${t.id}` });
    ids.set(t.id, t);
  });
  tasks.forEach((t, i) => {
    for (const d of t.dependsOn) {
      if (d === t.id) errors.push({ path: `$.tasks[${i}].dependsOn`, message: `${t.id} depends on itself` });
      else if (!ids.has(d)) errors.push({ path: `$.tasks[${i}].dependsOn`, message: `${t.id} depends on unknown task ${d}` });
    }
  });
  if (errors.length) return errors;

  const state = new Map(); // id -> "visiting" | "done"
  const stack = [];
  const visit = (id) => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "visiting") return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, "visiting");
    stack.push(id);
    for (const d of ids.get(id).dependsOn) {
      const cycle = visit(d);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, "done");
    return null;
  };
  for (const t of tasks) {
    const cycle = visit(t.id);
    if (cycle) {
      errors.push({ path: "$.tasks", message: `dependency cycle: ${cycle.join(" -> ")}` });
      break;
    }
  }
  return errors;
}

/** Plan-level checks used before planning -> executing. */
export function validatePlan(m, config, { requirementIds = [] } = {}) {
  const errors = validateDag(m.tasks);
  if (m.tasks.length === 0) errors.push({ path: "$.tasks", message: "plan has no tasks" });
  for (const [i, t] of m.tasks.entries()) {
    const role = config.roles?.[t.role];
    if (!role) errors.push({ path: `$.tasks[${i}].role`, message: `unknown role ${t.role}` });
    else if (role.enabled === false) errors.push({ path: `$.tasks[${i}].role`, message: `role ${t.role} is disabled` });
    else if (role.kind !== "worker") errors.push({ path: `$.tasks[${i}].role`, message: `role ${t.role} is not a worker` });
    if (t.isolation === "worktree" && config.execution.worktreeIsolation === "never") {
      errors.push({ path: `$.tasks[${i}].isolation`, message: "worktree isolation is disabled by config" });
    }
  }
  errors.push(...securityCriteriaErrors(m), ...unchangedCriteriaErrors(m.tasks));
  const referenced = new Set(m.tasks.flatMap((t) => t.requirementRefs ?? []));
  for (const r of requirementIds.filter((r) => r.startsWith("FR-"))) {
    if (!referenced.has(r)) errors.push({ path: "$.tasks", message: `${r} is not referenced by any task` });
  }
  return errors;
}

const SECURITY_CRITERION = /^Security \(([^)]*)\):\s*\S/;

/**
 * Every security area recorded at classification needs at least one task
 * acceptance criterion "Security (<area>): …", so the reviewers check it and
 * the final report traces it. Criteria naming an unrecorded area are refused.
 */
export function securityCriteriaErrors(m) {
  const areas = m.classification?.securityAreas ?? [];
  const covered = new Set();
  const errors = [];
  for (const [i, t] of m.tasks.entries()) {
    for (const c of t.acceptanceCriteria) {
      const hit = c.match(SECURITY_CRITERION);
      if (!hit) continue;
      if (areas.includes(hit[1])) covered.add(hit[1]);
      else errors.push({ path: `$.tasks[${i}].acceptanceCriteria`, message: `"${c.slice(0, 60)}" names security area "${hit[1]}", which the classification does not record (${areas.join(", ") || "none"}); reclassify or fix the area` });
    }
  }
  for (const a of areas.filter((x) => !covered.has(x))) {
    errors.push({ path: "$.tasks", message: `security area ${a} has no acceptance criterion "Security (${a}): <testable requirement>"` });
  }
  return errors;
}

// ---------------------------------------------------------- transitions

function latestRound(m) {
  return m.review.history.filter((h) => h.attempt === m.review.attempts);
}

/** The workflow went back to fix an approved round's findings, and no round has reviewed the fix yet (ADR-0024). */
export function polishUnreviewed(m) {
  return m.review.polishedRound != null && m.review.polishedRound === m.review.attempts && !m.review.polishChecked;
}

/** The polish only added tests, and they passed the checks that stand in for its review (ADR-0040). */
export function setPolishChecked(m, tests, now = nowIso()) {
  if (m.status !== "reviewing" || !polishUnreviewed(m)) throw new StateError("no polish is waiting for a review");
  const next = clone(m);
  next.review.polishChecked = { at: now, tests };
  next.updatedAt = now;
  return assertValid(next);
}

/**
 * Review kinds a round must have: the current one, or the one about to start. The round after a polish reviews
 * only the polished findings, so it needs the code review alone, unless the
 * policy requires no code review (ADR-0024, amendment).
 */
export function requiredReviewKinds(m, config, round = m.review.attempts) {
  const needed = ["code", "architecture"].filter((k) => reviewRequired(k, m.mode, m.classification, config));
  const afterPolish = m.review.polishedRound != null && round === m.review.polishedRound + 1;
  return afterPolish && needed.includes("code") ? ["code"] : needed;
}

/** The workflow left `specifying` for `planning`: discovery and the spec passed their checks. */
const specGatePassed = (m) => m.history.some((h) => h.from === "specifying" && h.to === "planning");

/** Guards beyond the transition table. Returns a list of reasons it is not allowed. */
function guardFailures(m, to, config, { userApproved = false, reportText, testChanges } = {}) {
  const failures = [];
  const tasks = m.tasks;
  const allDone = tasks.length > 0 && tasks.every((t) => t.status === "completed");
  const from = m.status;

  if (to === "specifying" && from === "discovering" && m.providers.discovery.status !== "completed") {
    failures.push("discovery is not completed (providers.discovery.status)");
  }
  // Also covers escalation: a workflow that becomes full_spec in replanning still owes both stages.
  if (m.mode === "full_spec" && (from === "classifying" || from === "replanning") && (to === "planning" || to === "executing") && !specGatePassed(m)) {
    failures.push(`full_spec goes through discovery and specification first (transition ${m.id} discovering)`);
  }
  if (to === "planning" && from === "specifying" && !m.artifacts.spec) {
    failures.push("no spec artifact recorded");
  }
  if (to === "executing" && (from === "planning" || from === "replanning" || from === "classifying")) {
    if (from === "classifying" && m.mode !== "quick") failures.push("only quick workflows execute without planning");
    if (tasks.length === 0) failures.push("no tasks defined");
    const dag = validateDag(tasks);
    if (dag.length) failures.push(...dag.map((e) => e.message));
    // Nobody is watching: the approval must be on record, the policy's or the user's (ADR-0042).
    if (m.autonomy && !m.planApproval && !userApproved) {
      const stops = policyStops(m);
      if (stops.length) failures.push(`the user must approve this one: ${stops.join("; ")}. Ask them (block --kind user_approval); when they agree, repeat with --user-approved`);
      else if (m.mode !== "quick") failures.push(`the plan is not approved: run fabwright-state policy-approve ${m.id} plan`);
    }
  }
  if (to === "executing" && from === "reviewing") {
    const round = latestRound(m);
    const polish = config && reviewDecision(m, config).action === "polish";
    if (!polish && !round.some((h) => h.outcome === "NEEDS_CHANGES")) failures.push("latest review round has no NEEDS_CHANGES outcome and no findings to polish");
    if (m.review.attempts >= m.review.maxIterations) failures.push(`review iteration limit reached (${m.review.maxIterations}); escalate instead`);
  }
  if (to === "reviewing" && !allDone) failures.push("not all tasks are completed");
  if (to === "integrating") {
    if (!allDone) failures.push("not all tasks are completed");
    // The code delivered must be the code reviewed: a polish is followed by a round (ADR-0024).
    if (polishUnreviewed(m) && !userApproved) {
      failures.push(`the polish of review round ${m.review.attempts} has not been reviewed: record a code review as round ${m.review.attempts + 1} first`);
    }
    // The user may accept the risk of unapproved reviews after an escalation.
    if (config && !userApproved) {
      const needed = requiredReviewKinds(m, config);
      const round = latestRound(m);
      for (const kind of needed) {
        const reviews = round.filter((h) => h.kind === kind);
        if (!reviews.length) failures.push(`${kind} review required but not performed in the current round`);
        else if (!reviews.every((h) => APPROVED.has(h.outcome))) failures.push(`${kind} review not approved`);
        else if (config.review.requireIndependentReviewer && m.mode !== "quick" && reviews.some((h) => h.independent === false)) {
          failures.push(`${kind} review was not independent`);
        }
      }
    }
  }
  if (to === "completed") {
    if (!m.artifacts.finalReport) failures.push("no final report recorded");
    else failures.push(...finalReportFailures(m, reportText, testChanges));
    failures.push(...verificationFailures(m, config, { userApproved }));
    // One that failed the same way before the change is an open issue instead (ADR-0040).
    const failed = latestValidation(m).filter((v) => v.status === "failed" && !v.predates);
    // A failure that predates the workflow may be accepted by the user, but
    // only explicitly: with --user-approved and an issue recorded as accepted_risk.
    if (failed.length && !userApproved) {
      failures.push(`validation failing: ${failed.map((v) => v.command).join(", ")}; if it predates this workflow and the user accepts it, record an issue with status accepted_risk and repeat with --user-approved`);
    } else if (failed.length && !m.issues.some((i) => i.status === "accepted_risk")) {
      failures.push(`validation failing: ${failed.map((v) => v.command).join(", ")}; record the accepted failure as an issue with status accepted_risk (fabwright-state issue-status) before completing`);
    }
  }
  return failures;
}

/**
 * Move the workflow to `to`.
 * opts: { reason (required), now, mode (mode change), userApproved, blockedOn,
 *         reportText (the final report's content, checked on completion),
 *         testChanges (existing tests the workflow changed, which that report must explain) }
 */
export function transition(m, to, opts = {}, config) {
  const { reason, now = nowIso(), mode, userApproved = false } = opts;
  if (!reason || !reason.trim()) throw new StateError("a transition needs a specific reason");
  const from = m.status;
  if (!(to in TRANSITIONS)) throw new StateError(`unknown status ${to}`);
  if (!TRANSITIONS[from].includes(to)) throw new StateError(`transition ${from} -> ${to} is not allowed`);
  if (from === "failed" && !userApproved) throw new StateError("resuming a failed workflow requires user approval");
  if (to === "cancelled" && !userApproved) throw new StateError("cancelling a workflow requires user approval (--user-approved)");

  let targetMode = m.mode;
  if (mode && mode !== m.mode) {
    if (from !== "classifying" && from !== "replanning") {
      throw new StateError(`mode can only change from classifying or replanning (current: ${from})`);
    }
    targetMode = mode;
  }
  if (!MODE_STATUSES[targetMode].has(to)) throw new StateError(`status ${to} is not visited in mode ${targetMode}`);

  const next = clone(m);
  next.mode = targetMode;
  const failures = guardFailures(next, to, config, { userApproved, reportText: opts.reportText, testChanges: opts.testChanges });
  if (failures.length) throw new StateError(`cannot move ${from} -> ${to}: ${failures.join("; ")}`, failures.map((message) => ({ path: "$", message })));

  // An approved round sent back to fix non-required findings: allowed once (ADR-0024).
  if (from === "reviewing" && to === "executing" && !latestRound(m).some((h) => h.outcome === "NEEDS_CHANGES")) {
    next.review.polishedRound = m.review.attempts;
  }
  // More work after the check: what it covered is no longer the whole polish.
  if (to === "executing") delete next.review.polishChecked;
  next.status = to;
  next.blockedOn = opts.blockedOn ?? null;
  next.updatedAt = now;
  const entry = { at: now, from, to, reason };
  if (userApproved) entry.approvedBy = "user";
  if (m.autonomy && to === "executing" && from !== "reviewing") {
    if (userApproved) next.planApproval = { by: "user", at: now };
    else if (next.planApproval) entry.approvedBy = next.planApproval.by;
  }
  if (targetMode !== m.mode) entry.modeChange = { from: m.mode, to: targetMode };
  next.history.push(entry);
  return assertValid(next);
}

export function block(m, kind, detail, now = nowIso()) {
  const next = clone(m);
  next.blockedOn = { kind, detail, since: now };
  next.updatedAt = now;
  return assertValid(next);
}

export function unblock(m, now = nowIso()) {
  const next = clone(m);
  next.blockedOn = null;
  next.updatedAt = now;
  return assertValid(next);
}

// --------------------------------------------------------- task updates

export function setTasks(m, tasks, now = nowIso()) {
  if (!["planning", "replanning", "classifying"].includes(m.status)) {
    throw new StateError(`tasks can only be (re)defined while planning, replanning or classifying (current: ${m.status})`);
  }
  const previous = new Map(m.tasks.map((t) => [t.id, t]));
  const next = clone(m);
  // Completed work is preserved across replanning unless the task is redefined as pending explicitly.
  next.tasks = tasks.map((t) => ({ attempts: previous.get(t.id)?.attempts ?? 0, failures: previous.get(t.id)?.failures ?? 0, ...t }));
  delete next.planApproval; // it covered the earlier plan (ADR-0042)
  next.updatedAt = now;
  return assertValid(next);
}

/** Record that the policy, not the user, approved the plan (ADR-0042). The caller checks that autonomy is still enabled. */
export function policyApprovePlan(m, now = nowIso()) {
  const why = [];
  if (!m.autonomy) why.push("the workflow was not started with autonomy enabled");
  if (m.mode === "quick") why.push("a QUICK workflow has no plan to approve");
  if (m.status !== "planning" && m.status !== "replanning") why.push(`the workflow is ${m.status}, not planning`);
  if (m.blockedOn) why.push(`it waits for ${m.blockedOn.kind}: ${m.blockedOn.detail}`);
  if (!m.tasks.length || !m.artifacts.plan) why.push("the plan and its tasks are not recorded");
  why.push(...policyStops(m));
  if (why.length) throw new StateError(`the policy cannot approve this plan: ${why.join("; ")}`);
  const next = clone(m);
  next.planApproval = { by: "policy", at: now };
  next.updatedAt = now;
  return assertValid(next);
}

const TASK_TRANSITIONS = {
  pending: ["running", "blocked"],
  running: ["completed", "failed", "blocked", "pending"],
  failed: ["pending"],
  blocked: ["pending"],
  completed: ["pending"],
};

/**
 * Every agent that has run a task, in order of first run. `assignment` holds
 * only the latest one; manifests written before `implementedBy` existed fall
 * back to it.
 */
export function taskImplementers(task) {
  return task.implementedBy ?? (task.assignment ? [task.assignment.agent] : []);
}

/**
 * Independence of a schema-valid review report, checked against who actually
 * ran the reviewed tasks rather than only the report's own claim.
 */
export function reviewIndependenceErrors(m, report) {
  if (!report.independence?.independent) return [];
  const ids = report.subject?.taskIds ?? [];
  const ran = new Set(m.tasks.filter((t) => ids.includes(t.id)).flatMap(taskImplementers));
  const errors = [];
  if (ran.has(report.reviewer)) {
    errors.push({ path: "$.independence", message: `reviewer ${report.reviewer} ran a reviewed task; review is not independent` });
  }
  const missing = [...ran].filter((a) => !report.independence.implementedBy.includes(a));
  if (missing.length) {
    errors.push({ path: "$.independence.implementedBy", message: `missing implementers recorded in the manifest: ${missing.join(", ")}` });
  }
  return errors;
}

/**
 * Update one task. patch: { status, result, report, agent, model, effort, blockedReason }
 * Starting a task (-> running) increments attempts and requires its deps completed.
 * A failed task with exhausted attempts blocks its transitive dependants.
 * Reopening a completed task (-> pending) reopens its completed transitive
 * dependants too, recording `reopenedBy` and `recheck`; it is refused while one is running.
 */
export function updateTask(m, taskId, patch, config, now = nowIso()) {
  const next = clone(m);
  const task = next.tasks.find((t) => t.id === taskId);
  if (!task) throw new StateError(`unknown task ${taskId}`);
  const maxAttempts = config?.execution?.maxTaskAttempts ?? 2;

  // A task sent back on purpose (rework, polish, a retry) is no longer only a re-check,
  // even when a dependency's reopening had already set it to pending.
  if (patch.status === "pending") delete task.recheck;
  if (patch.status && patch.status !== task.status) {
    if (!TASK_TRANSITIONS[task.status].includes(patch.status)) {
      throw new StateError(`task ${taskId}: ${task.status} -> ${patch.status} is not allowed`);
    }
    if (patch.status === "running") {
      if (next.status !== "executing") throw new StateError(`tasks run only while executing (current: ${next.status})`);
      const unmet = task.dependsOn.filter((d) => next.tasks.find((t) => t.id === d).status !== "completed");
      if (unmet.length) throw new StateError(`task ${taskId} has unmet dependencies: ${unmet.join(", ")}`);
      if ((task.failures ?? 0) >= maxAttempts) throw new StateError(`task ${taskId} exhausted ${maxAttempts} failed attempts`);
      // After a review, a worker's task goes back to a worker: the orchestrator's
      // small fixes come before the review round (ADR-0024, amendment).
      const workers = taskImplementers(task).filter((a) => a !== "orchestrator");
      if (patch.agent === "orchestrator" && next.review.attempts > 0 && workers.length) {
        throw new StateError(`task ${taskId} was implemented by ${workers.join(", ")} and review round ${next.review.attempts} has run since: send it back to its worker (start without --orchestrator)`);
      }
      task.attempts = (task.attempts ?? 0) + 1;
    }
    if (patch.status === "failed") task.failures = (task.failures ?? 0) + 1;
    if (patch.status === "pending" && task.status === "failed" && (task.failures ?? 0) >= maxAttempts) {
      throw new StateError(`task ${taskId} exhausted ${maxAttempts} failed attempts; replan instead`);
    }
    if (patch.status === "pending" && task.status === "completed") {
      if (!["executing", "replanning"].includes(next.status)) {
        throw new StateError("reopening a completed task requires executing or replanning");
      }
      const running = dependantsOf(next.tasks, taskId).filter((id) => next.tasks.find((t) => t.id === id).status === "running");
      if (running.length) {
        throw new StateError(`task ${taskId} has running dependants (${running.join(", ")}); record their results before reopening it`);
      }
    }
    if (patch.status === "blocked" && !patch.blockedReason && !task.blockedReason) {
      throw new StateError(`task ${taskId}: blocking requires a blockedReason`);
    }
    const reopening = patch.status === "pending" && task.status === "completed";
    task.status = patch.status;
    if (patch.status !== "blocked") delete task.blockedReason;
    if (patch.status === "completed") delete task.reopenedBy;
    if (patch.status === "completed" || patch.status === "failed") delete task.recheck;
    // Completed dependants were built on the output being reopened: they run
    // again after it, as a new attempt, so their work is re-checked against it.
    if (reopening) {
      for (const id of dependantsOf(next.tasks, taskId)) {
        const d = next.tasks.find((t) => t.id === id);
        if (d.status === "completed") {
          d.status = "pending";
          d.reopenedBy = taskId;
          d.recheck = true;
        }
      }
    }
  }
  if (patch.result !== undefined) task.result = patch.result;
  if (patch.blockedReason !== undefined) task.blockedReason = patch.blockedReason;
  if (patch.report) task.reports = [...(task.reports ?? []), patch.report];
  if (patch.agent) {
    const before = taskImplementers(task);
    task.assignment = { agent: patch.agent, model: patch.model ?? null, effort: patch.effort ?? null };
    task.implementedBy = before.includes(patch.agent) ? before : [...before, patch.agent];
  }

  if (task.status === "failed" && (task.failures ?? 0) >= maxAttempts) {
    for (const id of dependantsOf(next.tasks, taskId)) {
      const d = next.tasks.find((t) => t.id === id);
      if (d.status === "pending") {
        d.status = "blocked";
        d.blockedReason = `dependency ${taskId} failed ${task.failures} time(s)`;
      }
    }
  }
  next.updatedAt = now;
  return assertValid(next);
}

/** Transitive dependants of a task. */
export function dependantsOf(tasks, taskId) {
  const out = new Set();
  const queue = [taskId];
  while (queue.length) {
    const id = queue.shift();
    for (const t of tasks) {
      if (t.dependsOn.includes(id) && !out.has(t.id)) {
        out.add(t.id);
        queue.push(t.id);
      }
    }
  }
  return [...out];
}

// ------------------------------------------------------------ scheduling

export function readyTasks(m) {
  const status = new Map(m.tasks.map((t) => [t.id, t.status]));
  return m.tasks.filter((t) => t.status === "pending" && t.dependsOn.every((d) => status.get(d) === "completed"));
}

/**
 * Choose which ready tasks to start now.
 * Returns { start: [taskId], deferred: [{ id, reason }] }.
 */
export function schedule(m, config) {
  const running = m.tasks.filter((t) => t.status === "running");
  const ready = readyTasks(m);
  const { parallel, maxConcurrentTasks } = config.execution;
  const limit = parallel ? maxConcurrentTasks : 1;
  const start = [];
  const deferred = [];
  const active = [...running];

  for (const t of ready) {
    if (active.length >= limit) {
      deferred.push({ id: t.id, reason: parallel ? `concurrency limit ${limit} reached` : "parallel execution disabled" });
      continue;
    }
    const conflict = active.find((a) => globsMayOverlap(a.scope.files, t.scope.files));
    if (conflict) {
      deferred.push({ id: t.id, reason: `file scope may overlap with ${conflict.id}` });
      continue;
    }
    start.push(t.id);
    active.push(t);
  }
  return { start, deferred };
}

// --------------------------------------------------------------- reviews

/**
 * Non-required findings of a valid review report that are worth fixing before
 * integrating (ADR-0024), as [{ finding, taskId }]. `review.fixNonRequired`:
 * never: none; with_suggested_change: medium or worse, with a suggestedChange;
 * always: low or worse. A finding that names no task of the workflow cannot be
 * sent back to one, so it stays a follow-up.
 */
export function polishableFindings(m, report, config) {
  const policy = config.review.fixNonRequired;
  if (policy === "never") return [];
  const ids = new Set(m.tasks.map((t) => t.id));
  return report.findings
    .filter((f) => !f.required && ids.has(f.taskId) && f.severity !== "info")
    .filter((f) => policy === "always" || (f.severity !== "low" && f.suggestedChange?.trim()))
    .map((f) => ({ finding: f.id, taskId: f.taskId }));
}

/**
 * Record one review report in the current or a new round.
 * entry: { attempt, kind, reviewer, outcome, independent, report, polish? }
 */
export function addReview(m, entry, now = nowIso()) {
  // Plan reviews (FULL-SPEC) are recorded as the planReview artifact, not as review rounds.
  if (m.status !== "reviewing") throw new StateError(`reviews are recorded while reviewing (current: ${m.status})`);
  const next = clone(m);
  const { attempts, maxIterations } = next.review;
  if (entry.attempt === attempts + 1) {
    if (attempts >= maxIterations) throw new StateError(`review iteration limit reached (${maxIterations})`);
    next.review.attempts = entry.attempt;
  } else if (entry.attempt !== attempts || attempts === 0) {
    throw new StateError(`review attempt must be ${attempts === 0 ? 1 : `${attempts} or ${attempts + 1}`}, got ${entry.attempt}`);
  }
  if (next.review.history.some((h) => h.attempt === entry.attempt && h.kind === entry.kind && h.reviewer === entry.reviewer)) {
    throw new StateError(`${entry.reviewer} already reported a ${entry.kind} review for attempt ${entry.attempt}`);
  }
  next.review.history.push(entry);
  next.updatedAt = now;
  return assertValid(next);
}

/**
 * What to do after the current review round.
 * Returns { action: "integrate" | "polish" | "rework" | "escalate" | "await_reviews", detail }.
 * `polish` happens at most once per workflow and never past the round limit,
 * so an approved change cannot loop on optional findings (ADR-0024).
 */
export function reviewDecision(m, config) {
  if (polishUnreviewed(m)) {
    return { action: "await_reviews", detail: `review the polish of round ${m.review.attempts} as round ${m.review.attempts + 1}: a code review of the polished findings only` };
  }
  const round = latestRound(m);
  const needed = requiredReviewKinds(m, config);
  const missing = needed.filter((k) => !round.some((h) => h.kind === k));
  if (round.some((h) => h.outcome === "BLOCKED")) return { action: "escalate", detail: "a reviewer returned BLOCKED" };
  if (round.some((h) => h.outcome === "NEEDS_CHANGES")) {
    return m.review.attempts < m.review.maxIterations
      ? { action: "rework", detail: `review round ${m.review.attempts} of ${m.review.maxIterations} needs changes` }
      : { action: "escalate", detail: `review iteration limit (${m.review.maxIterations}) reached with changes still required` };
  }
  if (missing.length) return { action: "await_reviews", detail: `missing ${missing.join(", ")} review` };
  if (config.review.requireIndependentReviewer && m.mode !== "quick" && round.some((h) => h.independent === false)) {
    return { action: "escalate", detail: "review was not independent" };
  }
  const polish = round.flatMap((h) => h.polish ?? []);
  if (polish.length && !m.review.polishedRound && m.review.attempts < m.review.maxIterations) {
    return { action: "polish", findings: polish, detail: `approved; fix ${polish.map((p) => `${p.finding} (${p.taskId})`).join(", ")} in one more round before integrating` };
  }
  if (m.review.polishChecked) return { action: "integrate", detail: "all required reviews approved; the polish only added tests, which passed and fail without the change, so it needs no review" };
  return { action: "integrate", detail: "all required reviews approved" };
}

// ------------------------------------------------------------ validation

/** Adopt new validation commands mid-workflow (run-validation --user-approved). */
export function setValidationCommands(m, commands, env = {}, now = nowIso()) {
  const next = clone(m);
  next.validationCommands = { ...commands };
  if (Object.keys(env).length) next.validationEnv = structuredClone(env);
  else delete next.validationEnv;
  next.updatedAt = now;
  return assertValid(next);
}

export function addValidation(m, result, now = nowIso()) {
  const next = clone(m);
  next.validation.push({ at: now, ...result });
  next.updatedAt = now;
  return assertValid(next);
}

/** Latest result per command. */
export function latestValidation(m) {
  const latest = new Map();
  for (const v of m.validation) latest.set(v.command, v);
  return [...latest.values()];
}

/**
 * Record a failure that baseRef has too: the result, and an open issue the final
 * report must name (one per kind, while it is unresolved). See ADR-0040.
 */
export function addOldFailure(m, result, now = nowIso()) {
  const next = addValidation(m, { ...result, predates: true }, now);
  const source = `run-validation ${result.kind}`;
  if (next.issues.some((i) => i.source === source && i.status !== "resolved")) return next;
  return addIssue(next, { severity: "low", source, description: `${result.command} already failed before this workflow, with the same output (${result.log})` }, now);
}

// ------------------------------------------------------------ verification

/** Design notes recorded for the workflow, by id: "D1" -> path. */
function designNoteIds(m) {
  const ids = new Set();
  for (const path of [].concat(m.artifacts.design ?? [])) {
    const match = /(?:^|\/)(D[1-9][0-9]*)\.md$/.exec(path);
    if (match) ids.add(match[1]);
  }
  return ids;
}

/**
 * What the verifier owes this workflow (ADR-0023): a run is required when the
 * role is enabled and the plan marked criteria "verified by verifier" (the
 * orchestrator's decision; design states are planned as such criteria), and
 * also once any run was recorded, so a recorded not_observed is never ignored.
 * A run counts only if it was recorded after the workflow last entered integrating.
 */
export function verificationStatus(m, config) {
  const enabled = Boolean(config?.roles?.verifier?.enabled);
  const criteria = verifierCriteria(m);
  const designs = designNoteIds(m);
  const runs = m.verification ?? [];
  const required = (enabled && criteria.length > 0) || runs.length > 0;
  const entered = [...m.history].reverse().find((h) => h.to === "integrating")?.at;
  const latest = runs.at(-1) ?? null;
  const current = latest && entered && latest.at >= entered ? latest : null;
  const notObserved = (current?.outcomes ?? []).filter((o) => o.status === "not_observed");
  return { enabled, required, criteria, designs, latest, current, notObserved };
}

// Validation kinds that write build output. A dev server running from the same
// checkout serves that output, so they run after the verifier (ADR-0023, amendment).
export const OUTPUT_KINDS = new Set(["build", "e2e"]);

/**
 * The order of the final validation in integrating. With a verifier run owed,
 * kinds that write build output come after it; the code is the same either way.
 */
export function finalValidationOrder(config, verifierRequired) {
  const kinds = config?.validation?.final ?? [];
  if (!verifierRequired) return { beforeVerifier: [...kinds], afterVerifier: [] };
  return { beforeVerifier: kinds.filter((k) => !OUTPUT_KINDS.has(k)), afterVerifier: kinds.filter((k) => OUTPUT_KINDS.has(k)) };
}

/** True when a verifier outcome saw the criterion's state, either way. */
const sawSomething = (run) => run.outcomes.some((o) => o.status === "observed" || o.status === "not_observed");

const enteredIntegrating = (m) => [...m.history].reverse().find((h) => h.to === "integrating")?.at;

/**
 * The latest verifier runs, in a row and since the workflow last entered
 * integrating, that observed nothing (blocked, or only not_verifiable).
 */
export function unobservingRuns(m) {
  const entered = enteredIntegrating(m);
  const runs = (m.verification ?? []).filter((r) => entered && r.at >= entered);
  const out = [];
  for (let i = runs.length - 1; i >= 0 && !sawSomething(runs[i]); i--) out.unshift(runs[i]);
  return out;
}

/** After this many runs in a row that observed nothing, the orchestrator stops and asks. */
export const MAX_UNOBSERVING_RUNS = 2;

/** Output kinds recorded since the workflow last entered integrating: they may have replaced a dev server's output. */
export function outputKindsSinceIntegrating(m) {
  const entered = enteredIntegrating(m);
  if (!entered) return [];
  return [...new Set(m.validation.filter((v) => v.at >= entered && OUTPUT_KINDS.has(v.kind) && v.status !== "skipped").map((v) => v.kind))];
}

function verificationFailures(m, config, { userApproved }) {
  const v = verificationStatus(m, config);
  if (!v.required) return [];
  if (!v.current) return ["the verifier has not run since the workflow entered integrating (fabwright-state guide workflows/verification)"];
  // Going on without verification is the user's choice, never the orchestrator's.
  if (v.current.status === "blocked" && !userApproved) {
    return [`verifier ${v.current.id} was blocked (${v.current.blockedReason}); run it again once the user fixes that, or complete with --user-approved if the user chose to go on without it`];
  }
  const issueOf = (o) => m.issues.find((i) => i.id === o.issue);
  const unaccepted = v.notObserved.filter((o) => issueOf(o)?.status !== "accepted_risk");
  if (unaccepted.length) {
    const ids = unaccepted.map((o) => o.issue).join(", ");
    return [`verifier ${v.current.id} did not observe ${unaccepted.length} criteria (${ids}); fix them and run the verifier again, or record the user's acceptance with issue-status --status accepted_risk`];
  }
  if (v.notObserved.length && !userApproved) {
    return [`verifier ${v.current.id} has accepted not_observed outcomes; complete with --user-approved`];
  }
  return [];
}

/**
 * Record a verifier run. Checks the id sequence, the note and evidence paths,
 * and that every outcome names a verifier criterion or a design-note state.
 * Each not_observed outcome opens an issue (source "verifier V<n>").
 */
export function addVerification(m, run, now = nowIso()) {
  if (m.status !== "integrating") throw new StateError(`verifier runs are recorded while integrating (current: ${m.status})`);
  const runs = m.verification ?? [];
  const expectedId = `V${runs.length + 1}`;
  const errors = [];
  if (run.id !== expectedId) errors.push({ path: "$.id", message: `expected ${expectedId}, the next verifier run` });
  const dir = `.fabwright/workflows/${m.id}/evidence/${run.id}/`;
  if (run.note !== `.fabwright/workflows/${m.id}/evidence/${run.id}.md`) {
    errors.push({ path: "$.note", message: `the note goes to .fabwright/workflows/${m.id}/evidence/${run.id}.md` });
  }
  if (run.status === "blocked" && !run.blockedReason) errors.push({ path: "$.blockedReason", message: "a blocked run needs blockedReason" });
  if (run.status !== "blocked" && run.outcomes.length === 0) errors.push({ path: "$.outcomes", message: "a run that was not blocked needs at least one outcome" });
  const criteria = verifierCriteria(m);
  const designs = designNoteIds(m);
  const seen = new Set();
  run.outcomes.forEach((o, i) => {
    const ref = o.ref.trim();
    const design = DESIGN_REF.test(ref) ? ref.slice(0, ref.indexOf(":")) : null;
    if (design ? !designs.has(design) : !refMatchesCriterion(ref, criteria)) {
      errors.push({ path: `$.outcomes[${i}].ref`, message: design ? `no design note ${design} recorded` : `"${ref}" is not a criterion marked "verified by verifier"` });
    }
    if (seen.has(ref)) errors.push({ path: `$.outcomes[${i}].ref`, message: `"${ref}" appears twice` });
    seen.add(ref);
    if (o.status !== "not_verifiable" && !(o.evidence ?? []).length) errors.push({ path: `$.outcomes[${i}].evidence`, message: `${o.status} needs evidence files` });
    for (const path of o.evidence ?? []) {
      if (!path.startsWith(dir)) errors.push({ path: `$.outcomes[${i}].evidence`, message: `${path} is outside ${dir}` });
    }
    if (o.issue) errors.push({ path: `$.outcomes[${i}].issue`, message: "issue is set by fabwright-state, not by the run" });
  });
  if (run.at) errors.push({ path: "$.at", message: "at is set by fabwright-state" });
  if (errors.length) throw new StateError("verifier run rejected", errors);

  let next = clone(m);
  const recorded = { ...clone(run), at: now };
  for (const o of recorded.outcomes) {
    if (o.status !== "not_observed") continue;
    const id = `I${next.issues.length + 1}`;
    next.issues.push({ id, severity: "high", status: "open", source: `verifier ${run.id}`, description: `not observed in the running app: ${o.ref}${o.detail ? ` (${o.detail})` : ""}` });
    o.issue = id;
  }
  next.verification = [...runs, recorded];
  next.artifacts.verification = [...new Set([...(next.artifacts.verification ?? []), run.note])];
  next.updatedAt = now;
  return assertValid(next);
}

// ---------------------------------------------------- misc record keeping

export function setProvider(m, which, value, now = nowIso()) {
  const next = clone(m);
  next.providers[which] = { ...next.providers[which], ...value };
  next.updatedAt = now;
  return assertValid(next);
}

// Artifact kinds that accumulate several paths instead of being replaced.
const LIST_ARTIFACTS = new Set(["adrs", "research", "design", "verification"]);

export function setArtifact(m, kind, path, now = nowIso()) {
  const next = clone(m);
  if (LIST_ARTIFACTS.has(kind)) next.artifacts[kind] = [...new Set([...(next.artifacts[kind] ?? []), ...[].concat(path)])];
  else next.artifacts[kind] = path;
  if (kind === "finalReport") next.reportBasis = reportBasis(m);
  next.updatedAt = now;
  return assertValid(next);
}

export function setClassification(m, classification, now = nowIso()) {
  if (m.status !== "classifying" && m.status !== "replanning") {
    throw new StateError(`classification can only be set while classifying or replanning (current: ${m.status})`);
  }
  const next = clone(m);
  next.classification = classification;
  if (m.status === "classifying") next.mode = classification.mode;
  delete next.planApproval;
  next.updatedAt = now;
  return assertValid(next);
}

const ISSUE_STATUSES = new Set(["open", "resolved", "accepted_risk", "escalated"]);

/** Change an issue's status. Anything but reopening needs a resolution (what fixed it, or who accepted it). */
export function setIssueStatus(m, issueId, status, resolution, now = nowIso()) {
  if (!ISSUE_STATUSES.has(status)) throw new StateError(`unknown issue status ${status} (open, resolved, accepted_risk, escalated)`);
  const next = clone(m);
  const issue = next.issues.find((i) => i.id === issueId);
  if (!issue) throw new StateError(`unknown issue ${issueId}`);
  if (status !== "open" && !(resolution && String(resolution).trim())) {
    throw new StateError(`setting ${issueId} to ${status} needs --resolution: the fix (task, file) or the user's decision`);
  }
  issue.status = status;
  if (resolution && String(resolution).trim()) issue.resolution = String(resolution).trim();
  next.updatedAt = now;
  return assertValid(next);
}

export function addIssue(m, issue, now = nowIso()) {
  const next = clone(m);
  const n = next.issues.length + 1;
  next.issues.push({ id: `I${n}`, status: "open", ...issue });
  next.updatedAt = now;
  return assertValid(next);
}

// ------------------------------------------- archive and follow-ups (ADR-0030)

/** Statuses a workflow can be archived or deleted in. `failed` can still be resumed. */
export const ARCHIVABLE = new Set(["completed", "cancelled"]);
// Issues nobody has settled: no fix and no accepted risk.
const PENDING_ISSUE = new Set(["open", "escalated"]);

/** Why `m` cannot be archived (or deleted); [] when it can. */
export function archiveCheck(m, { userApproved = false } = {}) {
  const reasons = [];
  if (!ARCHIVABLE.has(m.status)) {
    reasons.push(m.status === "failed"
      ? "status failed: it can still be resumed; cancel it first (transition <id> cancelled --user-approved)"
      : `status ${m.status}: only completed or cancelled workflows are archived`);
  }
  const pending = m.issues.filter((i) => PENDING_ISSUE.has(i.status));
  const taken = pending.filter((i) => i.followUp);
  if (taken.length) reasons.push(`${taken.map((i) => `${i.id} is being fixed in ${i.followUp}`).join(", ")}; archive after that workflow ends`);
  const loose = pending.filter((i) => !i.followUp);
  if (loose.length && !userApproved) {
    reasons.push(`unresolved issue(s) ${loose.map((i) => i.id).join(", ")}; start a follow-up for them, or repeat with --user-approved if the user accepts (fabwright-state issues still lists them)`);
  }
  return reasons;
}

/**
 * Parse `wf-…:I1,I2` (the --follows and --drop argument) into { workflow, issues }.
 */
export function parseFollowRef(text) {
  const match = /^(wf-[0-9]{8}-[a-z0-9][a-z0-9-]{0,47}):(I[0-9]{1,3}(?:,I[0-9]{1,3})*)$/.exec(String(text).trim());
  if (!match) throw new StateError(`"${text}" is not <workflow>:<issues>, for example wf-20261214-login:I1,I3`);
  return { workflow: match[1], issues: [...new Set(match[2].split(","))] };
}

// A ticket reference is plain text (ADR-0033): delivery puts it in a branch
// name, a commit subject and a command line, so only a safe set of characters
// is accepted, and it cannot start like an option.
export const REF_PATTERN = /^[A-Za-z0-9#][A-Za-z0-9._#/-]{0,63}$/;

/** A ticket reference such as SPK-994, #123 or PROJ-42, trimmed and checked. */
export function parseRef(text) {
  const ref = String(text).trim();
  if (!REF_PATTERN.test(ref) || ref.includes("..") || ref.includes("//") || /[./]$/.test(ref)) {
    throw new StateError(`"${text}" is not a ticket reference: use letters, digits and . _ # / - (up to 64 characters), for example SPK-994 or #123`);
  }
  return ref;
}

/** Set or clear the ticket reference. Allowed in any status: delivery runs after completion. */
export function setRef(m, ref, now = nowIso()) {
  const next = clone(m);
  if (ref === null) delete next.ref;
  else next.ref = parseRef(ref);
  next.updatedAt = now;
  return assertValid(next);
}

/**
 * Merge a delivery step into `delivery` (ADR-0033). Only a completed workflow
 * is delivered. A key set to null or undefined is removed (a rerun clears the
 * last error this way).
 */
export function recordDelivery(m, patch, now = nowIso()) {
  if (m.status !== "completed") throw new StateError(`${m.id} is ${m.status}; only a completed workflow can be delivered`);
  const next = clone(m);
  const d = { ...(next.delivery ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete d[k];
    else d[k] = structuredClone(v);
  }
  d.at = now;
  next.delivery = d;
  next.updatedAt = now;
  return assertValid(next);
}

/** Merge refs that name the same workflow. */
export function mergeFollowRefs(refs) {
  const byWorkflow = new Map();
  for (const r of refs) byWorkflow.set(r.workflow, [...new Set([...(byWorkflow.get(r.workflow) ?? []), ...r.issues])]);
  return [...byWorkflow].map(([workflow, issues]) => ({ workflow, issues }));
}

/**
 * Mark `issueIds` of the origin workflow as taken on by `followId`. Each must
 * exist and be unresolved. One already taken by another workflow is refused
 * while that workflow is active (`activeIds`); a link to a finished one is stale.
 */
export function linkFollowUp(origin, issueIds, followId, { activeIds = [], now = nowIso() } = {}) {
  if (origin.id === followId) throw new StateError("a workflow cannot follow up its own issues");
  const next = clone(origin);
  for (const id of issueIds) {
    const issue = next.issues.find((i) => i.id === id);
    if (!issue) throw new StateError(`${origin.id} has no issue ${id}`);
    if (!PENDING_ISSUE.has(issue.status)) throw new StateError(`${origin.id} ${id} is ${issue.status}${issue.resolution ? ` (${issue.resolution})` : ""}; only open or escalated issues can be followed up`);
    if (issue.followUp && issue.followUp !== followId && activeIds.includes(issue.followUp)) {
      throw new StateError(`${origin.id} ${id} is already being fixed in ${issue.followUp}`);
    }
    issue.followUp = followId;
  }
  next.updatedAt = now;
  return assertValid(next);
}

/** Take `issueIds` of the origin back from `followId` (it did not fix them, or it was cancelled). */
export function unlinkFollowUp(origin, issueIds, followId, now = nowIso()) {
  const next = clone(origin);
  const changed = [];
  for (const issue of next.issues) {
    if (issueIds.includes(issue.id) && issue.followUp === followId && PENDING_ISSUE.has(issue.status)) {
      delete issue.followUp;
      changed.push(issue.id);
    }
  }
  if (changed.length) next.updatedAt = now;
  return { manifest: changed.length ? assertValid(next) : origin, changed };
}

/**
 * Resolve the origin's issues that `followId` fixed. An issue another workflow
 * has taken over since, or that is no longer pending, is left alone.
 */
export function resolveFollowUp(origin, issueIds, followId, now = nowIso()) {
  const next = clone(origin);
  const resolved = [];
  const skipped = [];
  for (const id of issueIds) {
    const issue = next.issues.find((i) => i.id === id);
    if (!issue || !PENDING_ISSUE.has(issue.status) || (issue.followUp && issue.followUp !== followId)) {
      skipped.push(id);
      continue;
    }
    issue.status = "resolved";
    issue.resolution = `fixed in ${followId}`;
    issue.followUp = followId;
    resolved.push(id);
  }
  if (resolved.length) next.updatedAt = now;
  return { manifest: resolved.length ? assertValid(next) : origin, resolved, skipped };
}

/** Remove issues from the workflow's own followsUp list (follows --drop). */
export function dropFollowsUp(m, workflow, issueIds, now = nowIso()) {
  if (TERMINAL.has(m.status)) throw new StateError(`${m.id} is ${m.status}; its follow-up links can no longer change`);
  const entry = (m.followsUp ?? []).find((f) => f.workflow === workflow);
  const missing = issueIds.filter((i) => !entry?.issues.includes(i));
  if (missing.length) throw new StateError(`${m.id} does not follow up ${workflow} ${missing.join(", ")}`);
  const next = clone(m);
  next.followsUp = next.followsUp
    .map((f) => (f.workflow === workflow ? { ...f, issues: f.issues.filter((i) => !issueIds.includes(i)) } : f))
    .filter((f) => f.issues.length);
  if (!next.followsUp.length) delete next.followsUp;
  next.updatedAt = now;
  return assertValid(next);
}

export const FOLLOW_UP_MARKER = "<!-- fabwright:follow-up-status -->";

/**
 * The origin's final report with `lines` appended under "Follow-up status".
 * The section is created once, at the end, and later lines extend it.
 */
export function withFollowUpStatus(text, lines) {
  const body = lines.map((l) => `- ${l}`).join("\n");
  const trimmed = text.replace(/\s*$/, "");
  if (trimmed.includes(FOLLOW_UP_MARKER)) return `${trimmed}\n${body}\n`;
  return `${trimmed}\n\n## Follow-up status\n${FOLLOW_UP_MARKER}\n\nUpdated by Fabwright when a later workflow fixes an issue listed above.\n\n${body}\n`;
}

// --------------------------------------------------------- final report

// Issues the final report must name: anything not resolved.
const UNRESOLVED = new Set(["open", "accepted_risk", "escalated"]);

/** What a final report is written from; recorded with the finalReport artifact. */
export function reportBasis(m) {
  return {
    issues: m.issues.map((i) => `${i.id}:${i.status}`),
    validations: m.validation.length,
    verifications: (m.verification ?? []).length,
  };
}

/** How the workflow changed since the final report was recorded, or [] when it did not. */
export function reportStaleness(m) {
  const basis = m.reportBasis;
  if (!m.artifacts.finalReport || !basis) return [];
  const now = reportBasis(m);
  const changes = [];
  const before = new Map(basis.issues.map((s) => s.split(":")));
  const issues = now.issues.map((s) => s.split(":")).filter(([id, status]) => before.get(id) !== status).map(([id, status]) => `${id} ${before.has(id) ? `now ${status}` : "added"}`);
  if (issues.length) changes.push(`issues changed (${issues.join(", ")})`);
  if (now.validations !== basis.validations) changes.push(`${now.validations - basis.validations} new validation result(s)`);
  if (now.verifications !== basis.verifications) changes.push(`${now.verifications - basis.verifications} new verifier run(s)`);
  return changes;
}

/**
 * Why the recorded final report cannot close the workflow: it predates later
 * issues, validation results or verifier runs, or it leaves out an unresolved
 * issue, an existing test that changed (ADR-0038) or a case the plan said stays
 * as it is (ADR-0041). `reportText` is the
 * file's content (undefined: not checked here; null: the file is missing).
 */
export function finalReportFailures(m, reportText, testChanges = []) {
  const failures = [];
  const stale = reportStaleness(m);
  if (stale.length) failures.push(`the final report predates later changes: ${stale.join("; ")}. Rewrite it from fabwright-state show and record it again (fabwright-state artifact ${m.id} finalReport <path>)`);
  if (reportText === null) failures.push(`final report ${m.artifacts.finalReport} not found`);
  else if (typeof reportText === "string") {
    const missing = m.issues.filter((i) => UNRESOLVED.has(i.status) && !new RegExp(`\\b${i.id}\\b`).test(reportText)).map((i) => i.id);
    if (missing.length) failures.push(`the final report does not mention unresolved issue(s) ${missing.join(", ")}; list them under Open issues and record the report again`);
    const unnamed = (m.followsUp ?? []).filter((f) => !reportText.includes(f.workflow) || f.issues.some((i) => !new RegExp(`\\b${i}\\b`).test(reportText)));
    if (unnamed.length) failures.push(`the final report does not name the follow-up issues this workflow fixes (${unnamed.map((f) => `${f.workflow} ${f.issues.join(", ")}`).join("; ")}); name them, or take back one it did not fix with fabwright-state follows ${m.id} --drop <workflow>:<issue>`);
    if (m.planApproval?.by === "policy" && !/approved by policy/i.test(reportText)) failures.push('the final report does not say that nobody read the plan before the code was written: add a line with the words "approved by policy" under Outcome and record the report again');
    const cases = unchangedCases(m.tasks);
    const unnamedCases = cases.filter((u) => !namesCase(reportText, u.name)).map((u) => `"${u.name}"`);
    if (unnamedCases.length) failures.push(`the final report does not say whether the case(s) left out stayed as they were: ${unnamedCases.join(", ")}. Give each its row under Requirements and acceptance, with the name as the criterion writes it, and record the report again`);
    const claimed = cases.filter((u) => u.byReading && namesCase(reportText, u.name) && !reportText.split("\n").some((l) => namesCase(l, u.name) && /\b(not_verifiable|not_met|partial)\b/.test(l))).map((u) => `"${u.name}"`);
    if (claimed.length) failures.push(`the final report does not say that nobody ran the case(s) ${claimed.join(", ")}: their criterion is verified by reading, so the row that names each one has the status not_verifiable. Correct it and record the report again`);
    const unexplained = unexplainedTestChanges(testChanges, reportText);
    if (unexplained.length) failures.push(`the final report does not explain why existing tests changed: ${unexplained.map((c) => `${c.path} (${c.change})`).join(", ")}. Under "Existing tests changed", add a list item for each, with the path in backticks, what it asserted before and why that is no longer right; or restore the test. Then record the report again`);
  }
  return failures;
}

// ------------------------------------------------------------- summaries

function planApprovalHint(m) {
  if (!m.autonomy) return "get plan approval, then execute";
  if (m.planApproval) return `plan approved by ${m.planApproval.by}; execute`;
  const stops = policyStops(m);
  return stops.length
    ? `get the user's approval of the plan, then execute with --user-approved (${stops.join("; ")})`
    : `unattended: if no question is open for the user, run policy-approve ${m.id} plan, then execute; otherwise block and ask`;
}

/** Deterministic next-step hint for the orchestrator skill and resume hook. */
export function nextAction(m, config) {
  if (m.blockedOn) return { action: "wait", detail: `${m.blockedOn.kind}: ${m.blockedOn.detail}` };
  switch (m.status) {
    case "classifying": {
      if (!m.classification) return { action: "classify", detail: "score the rubric" };
      const stops = m.autonomy && m.mode === "quick" ? policyStops(m) : [];
      return { action: "classify", detail: `classification recorded; transition to the first stage${stops.length ? `. Before executing, the user must approve: ${stops.join("; ")}` : ""}` };
    }
    case "discovering": return { action: "discover", detail: `discovery provider ${m.providers.discovery.requested ?? "?"} status ${m.providers.discovery.status}` };
    case "specifying": return { action: "specify", detail: m.artifacts.spec ? "run the spec completeness check" : "write the specification" };
    case "planning": return { action: "plan", detail: m.tasks.length ? planApprovalHint(m) : "produce plan and task DAG" };
    case "replanning": return { action: "replan", detail: "revise plan or tasks" };
    case "executing": {
      const interrupted = m.tasks.filter((t) => t.status === "running");
      const blocked = m.tasks.filter((t) => t.status === "blocked");
      const failed = m.tasks.filter((t) => t.status === "failed");
      if (m.tasks.length && m.tasks.every((t) => t.status === "completed")) {
        const needsReview = ["code", "architecture"].some((k) => reviewRequired(k, m.mode, m.classification, config));
        return { action: needsReview ? "review" : "integrate", detail: needsReview ? `all tasks completed; go on now: transition ${m.id} reviewing, then follow workflows/review` : `all tasks completed; go on now: transition ${m.id} integrating` };
      }
      const { start, deferred } = schedule(m, config);
      if (start.length) {
        const reopened = start.map((id) => m.tasks.find((t) => t.id === id)).filter((t) => t.reopenedBy);
        const note = reopened.map((t) => `; ${t.id} reopened because ${t.reopenedBy} changed: brief it with that change`).join("");
        return { action: "run_tasks", tasks: start, deferred, detail: `start ${start.join(", ")}${note}` };
      }
      if (interrupted.length) return { action: "await_tasks", tasks: interrupted.map((t) => t.id), detail: "tasks running (or interrupted: inspect git status before retrying)" };
      const maxAttempts = config?.execution?.maxTaskAttempts ?? 2;
      const retryable = failed.filter((t) => (t.failures ?? 0) < maxAttempts);
      if (retryable.length) return { action: "retry_tasks", tasks: retryable.map((t) => t.id), detail: `set ${retryable.map((t) => t.id).join(", ")} to pending and re-run with the failure feedback` };
      if (failed.length || blocked.length) return { action: "replan", detail: `failed: ${failed.map((t) => t.id).join(", ") || "none"}; blocked: ${blocked.map((t) => t.id).join(", ") || "none"}` };
      return { action: "await_tasks", detail: "nothing ready" };
    }
    case "reviewing": return { action: "review", ...reviewDecision(m, config) };
    case "integrating": {
      const v = verificationStatus(m, config);
      const order = finalValidationOrder(config, v.required);
      const streak = unobservingRuns(m);
      if (v.required && streak.length >= MAX_UNOBSERVING_RUNS) {
        const ids = streak.map((r) => `${r.id} (${r.blockedReason ?? "nothing observed"})`).join(", ");
        return { action: "verify", detail: `stop: ${streak.length} verifier runs in a row observed nothing: ${ids}. Ask the user whether to go on without verification (complete with --user-approved) or what they changed; dispatch again only after they confirm it is done` };
      }
      if (v.required && !v.current) {
        const after = order.afterVerifier.length ? `, then ${order.afterVerifier.join(" and ")} (they write build output, which a dev server running from this checkout serves)` : "";
        return { action: "verify", detail: `run final validation (${order.beforeVerifier.join(", ") || "none configured"}), then the verifier (fabwright-state guide workflows/verification)${after}, before the final report` };
      }
      if (v.current?.status === "blocked") return { action: "verify", detail: `verifier ${v.current.id} was blocked (${v.current.blockedReason}): ask the user to fix it (a new run) or to go on without verification (complete with --user-approved)` };
      const open = v.notObserved.filter((o) => m.issues.find((i) => i.id === o.issue)?.status === "open");
      if (open.length) return { action: "verify", detail: `verifier ${v.current.id} did not observe ${open.map((o) => o.issue).join(", ")}: ask the user to fix them (rework, then a new run) or accept the risk` };
      if (v.current && order.afterVerifier.length && !m.artifacts.finalReport) {
        const pending = order.afterVerifier.filter((k) => !m.validation.some((r) => r.kind === k && r.at >= v.current.at));
        if (pending.length) return { action: "integrate", detail: `run ${pending.join(" and ")} now that the verifier is done, then write the final report` };
      }
      const stale = reportStaleness(m);
      if (stale.length) return { action: "integrate", detail: `final report is out of date (${stale.join("; ")}): rewrite it and record it again before completing` };
      return { action: "integrate", detail: m.artifacts.finalReport ? "final report written; complete" : "run final validation and write the final report" };
    }
    case "completed": return { action: "none", detail: "workflow completed" };
    case "failed": return { action: "none", detail: "workflow failed; resume only with user approval" };
    case "cancelled": return { action: "none", detail: "workflow cancelled by the user" };
  }
  return { action: "none", detail: "" };
}

export function summary(m) {
  const counts = {};
  for (const t of m.tasks) counts[t.status] = (counts[t.status] ?? 0) + 1;
  const tasks = Object.entries(counts).map(([s, n]) => `${n} ${s}`).join(", ") || "no tasks";
  const blocked = m.blockedOn ? ` | waiting on ${m.blockedOn.kind}: ${m.blockedOn.detail}` : "";
  return `${m.id} [${m.mode.toUpperCase().replace("_", "-")}] ${m.status.toUpperCase()} | tasks: ${tasks} | reviews: ${m.review.attempts}/${m.review.maxIterations}${blocked}`;
}
