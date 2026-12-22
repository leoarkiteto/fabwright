---
status: accepted
---
# Do not spend a review, or a question, on what a command can settle

STANDARD costs several times what QUICK does. We read the 26 STANDARD runs of the 0.15 comparison (`docs/plans/baseline-comparison.md`), $2.41 each on average against $0.48 for the 10 QUICK ones, to see where the money and the interruptions go:

- Reviewers are 45% of the cost. The extra round after an approval (ADR-0024) is 13%, counting the fix, the second review and the orchestrator.
- The orchestrator wrote out every reviewer's report again, to pass it to `fabwright-state review`: an estimated 2% of the cost, and 23 seconds a run.
- The SubagentStop hook sent 8 reports back in these runs and 4 later Echo runs. In 5 the only fault was a command labelled `vet` or `race`, which the schema does not list, all in the Echo runs. Each cost a full second report.
- In 8 of the 17 extra rounds the fix changed only tests. The review that followed found nothing required in any of them.
- There were 29 stops: 26 plan approvals, 2 questions about a `go vet` failure that was there before the change, and 1 that came from the test harness.

## Decision

- **The hook saves the reviewer's report** to the workflow's inbox, and the orchestrator only runs the command. `review` still checks it. `review-start` clears what an earlier round left, so a discarded report cannot be submitted for a new one.
- **An unknown command `kind` in a report is read as `custom`.** The command says what ran. Nothing else in a report is corrected: a criterion marked `met` against the reviewer's own finding is a judgement, and still goes back.
- **A polish that only adds tests is checked, not reviewed.** `review-start` requires that every changed file is a test file which kept all its lines and gained no `skip` or `only`, that the pre-review checks passed on this tree, and that the tests fail without the change. Anything else gets the code review, with the reason printed.
- **A lint or typecheck failure that `baseRef` has too opens an issue and does not block.** The check runs again in a scratch copy of `baseRef`, and the output must be the same and point into a file there.
- **`review-start` asks for the code review only after a polish.** ADR-0024 already said so, but the command computed the kinds for the round before.

## Consequences

- The saving is small: about 4% of the 26 runs by our estimate (copying the reports 2%, reviews of added tests 1%, architecture reviews after a polish under 1%). The label fix would have saved nothing there, and a second report in 5 of the 17 reviews of the later Echo runs. No run has used the new version.
- Of the 8 extra rounds that changed only tests, about 5 only added lines, so about 5 in 17 skip the review.
- Nobody independent reads the tests added in such a polish. A weak one can pass: the check runs the files together, so one test that fails without the change covers for another that does not, and it compares lines without parsing them. The final report says a command checked them.
- A test for behaviour that was already right passes without the change, so it is not proven and gets the review.
- A failing lint or typecheck runs twice.
- An old failure whose line numbers moved, because the workflow edited that file, still asks the user.
- The `go vet` rule was replayed on the two real cases, and both were recognised.

## Considered Options

- **Skip the plan approval when the plan has no open question.** Not done: of 12 plans read, 9 held a choice or an addition the request did not have.
- **Drop the architecture review from STANDARD.** Rejected: it found nothing required in 12 runs, but did in 2 of the 4 later Echo runs.
- **Skip the review of every polish.** Rejected: in one Echo run that review caught a regression the polish had introduced (ADR-0039).
- **Send more tasks to QUICK.** Rejected: in one of the lowest-scored STANDARD tasks, only the review caught a critical defect.
- **Lower the reviewer's effort.** Open: it is the only larger saving in sight and may let bugs through. It needs a paid comparison.
- **Compare failing tests with `baseRef` too.** Rejected: a suite that cannot reach its database fails the same way twice and has checked nothing.
- **Skip the review when a polish rewrites tests.** Rejected: a test the reviewer approved could be weakened unseen.

## First runs (2026-12-22)

Three finished runs (urfave/cli twice, Fiber once). The hook saved all six reports, none was copied out or sent back, one polish of added tests skipped its review, and one that touched code was reviewed. An old lint failure and an architecture review after a polish did not occur. The saving was not measured: these runs used models 5.6 and the ones above 5.5. Details in `docs/plans/baseline-comparison.md`, section 12.
