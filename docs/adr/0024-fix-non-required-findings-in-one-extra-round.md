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
