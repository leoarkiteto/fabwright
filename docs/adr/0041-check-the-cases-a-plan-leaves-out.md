---
status: accepted
---
# Check the cases a plan leaves out instead of predicting them

In both urfave/cli runs of 2026-12-22 (`docs/plans/baseline-comparison.md`, section 12) the plan left out one case, completing a name after a typed colon in bash, and told the user that it "still won't complete". That was a prediction from reading the code. After the change, `db:m` and Tab typed `db:db:migrate`; before it, nothing happened. Both final reports repeated the prediction. Tests and probes had called the completion function with a word that bash would have split, so none of them saw it.

The user had approved leaving out a case that stays as it is, and got one that became worse.

## Decision

- **A case the plan leaves out, and that runs through changed code, gets an acceptance criterion:** `Unchanged (<case>): <what it does today>, verified by <test or check>`. The plan approval says what the case does today and whether that was run or only read. It does not state what the case will do.
- **The criterion quotes today's exact result, in backticks.** `fabwright-state` refuses the plan otherwise, except for a case `verified by reading`. Any other result after the change is `not_met`, also when a decision explains it. A case the plan already knows will change is not `Unchanged`: it goes in scope, or the user sees the result before and after and decides.
- **The case is checked the way a user reaches it:** typed in the shell, sent as a request, clicked. The reviewer contract asks the same of every probe.
- **`fabwright-state` enforces the rest.** A code review is rejected without a coverage item, with evidence, for each such criterion. It is also rejected when the case is `not_met` and no finding is required. `transition completed` is refused until the final report names each case. A criterion that starts with `Unchanged:` or `Unchanged (` but does not have the full form is refused with the plan.
- **A case that was run before the change is run again after it,** with the same steps, before each review whose code it runs through. The steps are in the criterion.
- **`verified by reading` is for a case that cannot be run here, and is never `met`.** `fabwright-state` rejects a code review that says so, and a final report whose row for the case does not say `not_verifiable` (or `not_met` or `partial`).
- **`not_verifiable` is allowed, and is reported.** Some cases cannot be run where the workflow runs. The user then reads that nobody checked it.

This reuses the form of `Security (<area>): …` (ADR-0020), so there is no new config key, schema or command.

## Consequences

- The CLI cannot tell that a plan left a case out without a criterion. Writing it is still up to the model.
- It checks that there is evidence, not that the evidence is good.
- A reviewer that forgets the item is sent back once, which costs a second report (ADR-0040). The match ignores quotes, case and spacing, and accepts the criterion's ID, to keep that rare.
- QUICK runs without a review get only the check on the final report.
- To fit the reviewer contract's size limit, some of its explanations were shortened.
- The CLI recognises the words "verified by reading" and nothing else. It cannot tell a real run from a direct call to an inner function when the criterion names a test.
- It checks that something is quoted, not that it is the right thing or complete.
- **Little evidence.** See the runs below. The rules about reading, repeating and quoting came out of them. The first two were in place in the click runs but nothing there triggered them; the last acted in one of two later runs.

## Considered Options

- **Require every out-of-scope line to have a check.** Rejected: most name things the change does not touch, and the plan would fill with empty criteria.
- **Read the "Out" list from `plan.md` and demand a criterion.** Rejected: plans are written in the user's language and in free text, so the CLI would guess.
- **Only add an instruction.** Rejected: the final report already had to separate what was verified from what was assumed, and both runs had that instruction.
- **Fix the case instead of leaving it out.** It is the user's choice. With the case checked, they can make it on what really happens.

## First runs (2026-12-22)

Two runs of the same urfave/cli task on the first version of this decision, which did not have the rules about reading and repeating ($1.93 and $1.75). Both plans wrote the criterion, and both ran the case in an interactive bash before the approval and told the user what it did.

- **Run 2** repeated the case after the change, found that `db:m` and Tab typed `db:db:migrate`, and fixed it before the review.
- **Run 1** wrote "verified by reading", though it had run the case. Its reviewer called the completion function with split words, which bash 3.2 does not pass, noted that this was not an interactive Tab, and marked the case `met`. The final report repeated that, and the defect shipped.

Run 1 is why reading no longer counts as `met`. Replayed on the saved files of both runs, the new checks reject both reviews and the final report of run 1, and accept those of run 2. Details in `docs/plans/baseline-comparison.md`, section 13.

## Runs on another task (2026-12-22)

Two runs of `click-hyphen-wrap` with the rules about reading and repeating in place, on a task whose obvious fix makes a neighbouring case worse. Both shipped the worse case and both told the user.

- **Run 1** (STANDARD) ran the case and showed the result before and after in the plan approval.
- **Run 2** (QUICK) wrote `Unchanged (word longer than the line): it is still split so that lines stay within the width`. The word was still split, but between two letters instead of at a hyphen, so the case was `met`. The user read about the difference only in the final message.

Run 2 is why the criterion must quote the exact result. There was no run without these rules, so this does not show that they caused the warnings. Details in `docs/plans/baseline-comparison.md`, section 14.

## Runs with the exact-result rule (2026-12-22)

Two more runs of `click-hyphen-wrap`, on 0.18.0-beta, both QUICK.

- **Run 3** quoted the old wrapping in the criterion. The reviewer got another result and refused the change, and the user was asked. This is what the decision is meant to do.
- **Run 4** described the case in an ordinary criterion ("still cut to fit the width"), so none of the checks applied. The user was told at the end.

The first limit under Consequences is therefore the main one left: in four runs of this task, two did not write the criterion. Details in `docs/plans/baseline-comparison.md`, section 14.
