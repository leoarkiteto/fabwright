---
status: accepted
---
# Fix an approved review's non-required findings in one extra round

A review can approve a change with findings that are not required. Until now each became an open issue, the workflow completed, and, because a completed workflow cannot be reopened, the user had to start a second one to apply a fix the reviewer had already written out. In a side-by-side run against another harness, this shipped a real defect: the reviewer found that a state was not reset on logout, reported it as `correctness` / `low`, and the workflow completed with it.

Two rules were missing. Nothing stopped a wrong behaviour from being rated `low`, against the contract's own table. And nothing used the round budget (`review.maxIterations`) that was left after an approval.

## Decision

- **Severity floor.** `checkReviewReport` rejects a `correctness` finding with severity `low` or `info`. The SubagentStop hook sends the report back to the reviewer with that message. It does not make the finding required: that stays the reviewer's judgement.
- **`review.fixNonRequired`** selects non-required findings when a report is recorded: `with_suggested_change` (default: `medium` or worse, with a `suggestedChange`), `always` (`low` or worse) or `never`. A finding must name a task of the workflow, because the fix goes back to that task.
- **A `polish` decision.** When every required review approved and findings were selected, `reviewDecision` returns `polish` instead of `integrate`. The workflow goes `reviewing → executing`, the tasks run again with the findings in their brief, and a normal review round follows.
- **At most once per workflow**, recorded as `review.polishedRound`, and never past `review.maxIterations`. At the limit the decision is `integrate`, not `escalate`: the change was approved.
- **Dependants are reopened**, as in any rework (ADR-0019).
- `polish` is a recommendation, not a gate. `integrating` stays allowed, so the orchestrator can leave out a finding whose fix does not fit the task's scope.

## Consequences

- A workflow approved with a qualifying finding costs one more worker run per reopened task and one more review. Reviewers often fill in `suggestedChange`, so this may be common. `never` restores the old behaviour. The added cost has not been measured.
- The extra round can find a new required problem in the fix. It is then handled as ordinary rework, and can escalate if the limit is reached.
- The floor can be dodged by filing wrong behaviour under another category. The contract forbids it; no code can check it.
- Workflows recorded before this change have no selected findings and go on as before.

## Considered Options

- Make every `correctness` finding required. Rejected: it takes the judgement away from the reviewer, and an extreme edge case could then escalate to the user.
- Reopen only the named task, not its dependants, to save cost. Rejected: the dependant is usually the QA task, and a behaviour fix is exactly when its tests have to be checked again. It would also make ADR-0019 depend on why a task was reopened.
- No limit other than `maxIterations`. Rejected: each review can bring new optional findings, so an approved change would routinely use every round.
- Let the orchestrator apply the fix without a review. Rejected: the code delivered would not be the code reviewed.

## Amendment (2026-12-16): the fix goes to the worker and is reviewed

The "normal review round" after a polish lived only in the procedure, and the CLI did not enforce it. In a STANDARD workflow on a real project (2026-12-16), both reviewers approved round 1 with one polishable finding: a missing test for AC-8 in T1. The orchestrator added the test itself with `start --orchestrator`, citing the small-fix rule in `execution.md`, which only applies before the review. It then moved to `integrating` ten seconds after leaving `executing`, with no round 2. `integrating` checked only that the latest round was approved, and round 1 still was. The delivered code was not the code reviewed, which is the option this ADR rejected. The edit also ran on the orchestrator's model (Opus) instead of the worker's (Sonnet). The validation commands ran again after the fix, and the change was tests only, so the practical harm was small. This is one workflow; how often it happens was not measured. The `review-polish-nonrequired` eval passed 2/2 on 2026-12-11, because its orchestrator did dispatch the worker.

- **A worker's task goes back to its worker after a review.** `updateTask` refuses to start a task as `orchestrator` once a review round has run, if a worker is among its `implementedBy`. This covers polish and rework. Before the first round, the orchestrator's small fixes stay allowed, and so does a task the orchestrator implemented alone.
- **`integrating` waits for the round after the polish.** While `review.polishedRound` equals `review.attempts`, `reviewDecision` returns `await_reviews` and `transition integrating` is refused unless `--user-approved`.
- **That round needs the code review only.** The architecture review approved the whole change in the previous round, and a polish only fixes findings inside a task's scope; a fix that needs a decision the plan does not settle is a follow-up. If the policy requires no code review, the round needs the kinds the policy requires. The brief lists only the files of the polish attempts and the polished findings.

Consequences: a polish now always costs a worker run per reopened task, plus one code review. In this workflow that is one Sonnet run and one Opus review in place of an unreviewed Opus edit. The cost was not measured. Rejected: requiring every review kind in the polish round (it adds an architecture review of a change that kind already approved), and requiring the architecture review only when a polished finding came from it (in the workflow above both reviewers raised the same finding, so both would have run again). The guard on `--orchestrator` cannot stop an orchestrator that edits files without recording an attempt; the read-only check around reviews and the worker report checks do not cover that either.

> Amended by ADR-0040: a polish that only added tests is checked by command instead of reviewed.
