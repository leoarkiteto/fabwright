---
status: accepted
---
# Check the cases a plan leaves out instead of predicting them

In both urfave/cli runs of 2026-12-22 (`docs/plans/baseline-comparison.md`, section 12) the plan left out one case, completing a name after a typed colon in bash, and told the user that it "still won't complete". That was a prediction from reading the code. After the change, `db:m` and Tab typed `db:db:migrate`; before it, nothing happened. Both final reports repeated the prediction. Tests and probes had called the completion function with a word that bash would have split, so none of them saw it.

The user had approved leaving out a case that stays as it is, and got one that became worse.

## Decision

- **A case the plan leaves out, and that runs through changed code, gets an acceptance criterion:** `Unchanged (<case>): <what it does today>, verified by <test or check>`. The plan approval says what the case does today and whether that was run or only read. It does not state what the case will do.
- **The case is checked the way a user reaches it:** typed in the shell, sent as a request, clicked. The reviewer contract asks the same of every probe.
- **`fabwright-state` enforces the rest.** A code review is rejected without a coverage item, with evidence, for each such criterion. It is also rejected when the case is `not_met` and no finding is required. `transition completed` is refused until the final report names each case. A criterion that starts with `Unchanged:` or `Unchanged (` but does not have the full form is refused with the plan.
- **`not_verifiable` is allowed, and is reported.** Some cases cannot be run where the workflow runs. The user then reads that nobody checked it.

This reuses the form of `Security (<area>): …` (ADR-0020), so there is no new config key, schema or command.

## Consequences

- The CLI cannot tell that a plan left a case out without a criterion. Writing it is still up to the model.
- It checks that there is evidence, not that the evidence is good.
- A reviewer that forgets the item is sent back once, which costs a second report (ADR-0040). The match ignores quotes, case and spacing, and accepts the criterion's ID, to keep that rare.
- QUICK runs without a review get only the check on the final report.
- To fit the reviewer contract's size limit, some of its explanations were shortened.
- **Not measured.** The rule was tested offline, and replayed on the saved state of one of the two runs with the criterion added by hand. No model has worked with it yet.

## Considered Options

- **Require every out-of-scope line to have a check.** Rejected: most name things the change does not touch, and the plan would fill with empty criteria.
- **Read the "Out" list from `plan.md` and demand a criterion.** Rejected: plans are written in the user's language and in free text, so the CLI would guess.
- **Only add an instruction.** Rejected: the final report already had to separate what was verified from what was assumed, and both runs had that instruction.
- **Fix the case instead of leaving it out.** It is the user's choice. With the case checked, they can make it on what really happens.
