// The autonomy policy (ADR-0042): what may go on without the user in a
// workflow that was started while autonomy was enabled in this checkout.
// Pure checks; the switch itself is in lib/approvals.mjs.

const WEIGHT = { quick: 0, standard: 1, full_spec: 2 };

/** Why the user, and not the policy, must approve before this workflow's code is written. Empty: the policy may. */
export function policyStops(m) {
  const c = m.classification;
  const stops = [];
  if (m.mode === "full_spec") stops.push("FULL-SPEC always waits for the user");
  if (!c) return [...stops, "no classification is recorded"];
  if (c.confidence === "low") stops.push("the classification has low confidence");
  if (WEIGHT[c.suggestedMode ?? c.mode] > WEIGHT[m.mode]) stops.push(`the rubric suggested ${c.suggestedMode}, and the workflow runs as ${m.mode}`);
  if (c.securityAreas?.length) stops.push(`the change touches security areas (${c.securityAreas.join(", ")})`);
  return stops;
}

/** A transition the user approved to get past a guard. Approving the plan is not one. */
const isWaiver = (h) => h.approvedBy === "user" && (h.to !== "executing" || h.from === "failed");

/** Why the policy may not run this delivery plan (lib/delivery.mjs). Empty: it may. */
export function deliveryPolicyErrors(m, plan, input = {}) {
  const errors = [];
  if (!m.autonomy) errors.push("the workflow was not started with autonomy enabled");
  if (m.mode === "full_spec") errors.push("FULL-SPEC always waits for the user");
  const waived = m.history.filter(isWaiver).map((h) => h.to);
  if (waived.length) errors.push(`the user waived a guard (--user-approved: ${waived.join(", ")})`);
  const risky = m.issues.filter((i) => i.status === "accepted_risk" || i.status === "escalated").map((i) => i.id);
  if (risky.length) errors.push(`issue(s) ${risky.join(", ")} were accepted as a risk or escalated`);
  if (!["gh", "glab"].includes(plan.pullRequest.provider)) errors.push("no pull request can be opened (no gh or glab for this remote)");
  else if (!plan.pullRequest.draft) errors.push("the pull request would not be a draft (delivery.draft)");
  if (plan.pullRequest.existing) errors.push(`it would push to the open pull request ${plan.pullRequest.existing}`);
  if (plan.undeclared.length) errors.push(`no task declared ${plan.undeclared.join(", ")}`);
  if (plan.preexistingTouched.length) errors.push(`${plan.preexistingTouched.join(", ")} had changes from before the workflow`);
  if (input.include?.length) errors.push(`files were added by hand (--include ${input.include.join(", ")})`);
  return errors;
}

/** What the pull request says when nobody approved the work before the code was written, or null. */
export function unattendedNotice(m) {
  if (!m.autonomy || m.planApproval?.by === "user") return null;
  return m.planApproval?.by === "policy"
    ? "> **Unattended run.** The plan was approved by policy: nobody read it before the code was written (ADR-0042)."
    : "> **Unattended run.** Nobody saw this change while it was made (ADR-0042).";
}
