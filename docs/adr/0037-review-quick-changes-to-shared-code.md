---
status: accepted
---
# Changes to shared code cover its wrappers, and QUICK reviews them

QUICK was reviewed only when `risk`, `regressionRisk` or `architecturalImpact` scored 2 (`on_risk`). In the comparison with plain Claude Code (2026-12-19 to 22), one task fixed `Flush` and 1xx handling in Echo's `response.go`. The two runs classified STANDARD passed 7 of 7 hidden tests. The one classified QUICK passed 4 of 7, as the pilot's QUICK run had: it changed `Response` and missed the wrappers that defeat the fix (the gzip, HEAD and delayed-status writers). It had scored `regressionRisk` 1, "shared code paths", so no review ran. In both STANDARD runs the wrappers were already in the plan, before any review.

## Decision

- **A new policy value, `on_shared_code`,** is `on_risk` or `regressionRisk` 1 or more. It is the default of `review.code.quick`, and `lib/classify.mjs` applies it, so `integrating` is refused without the review.
- **`on_risk` keeps its meaning.** The architecture review in STANDARD uses it, and so may existing configs.
- **QUICK looks for the same behaviour elsewhere before it defines the task:** other implementations and wrappers of the shared code go into the scope, or the report says why not. The review alone was not what caught the wrappers in STANDARD.
- **STANDARD and FULL-SPEC plan with the same rule.** A wrapper or sibling that would defeat the change is part of the request. To leave it out, the orchestrator asks a numbered question in the plan approval; a line under "Out" is not enough. Two runs of the Echo task on the first version of this change (2026-12-22, both STANDARD) showed why: one passed 7 of 7, the other 6 of 7, because its plan had found the gzip wrapper and listed it as out of scope. The plan was approved, automatically in that harness, and the reviewers kept to it.
- **The reviewer contract asks for the same search,** in every mode, and does not accept the plan's "Out" as the user's decision.

## Consequences

- Of the comparison's 10 QUICK runs, 3 would now be reviewed: the Echo run and two that were already correct. The other 7 scored `regressionRisk` 0.
- A reviewed QUICK costs a reviewer run (Opus by default, at `medium` effort), and possibly a round of fixes. On the Echo task with QUICK forced (2026-12-22, three runs), all three passed 7 of 7 for $1.30 to $1.56, against 4 of 7 for about $0.40 before. They scored `regressionRisk` 2, so they show the search and the review working, not the new trigger. The `shared-code-wrapper-quick` eval, added the same day, exercised it: all four runs scored 1, were reviewed and fixed the wrapper. Two runs on 0.15 fixed it too, without a review and for about half the cost or less, so that eval shows the trigger and not a better result. A harder case, `shared-code-hidden-wrapper-quick`, gives no hint in the request; 0.15 fixed its wrapper in both of its runs too, and it was not run on 0.16. The evidence that the search helps is still the Echo task alone. The planning rule for STANDARD has not been measured.
- The trigger depends on the model's own score. Shared code scored 0 is still not reviewed; the search step asks for a new classification when it finds that.
- The search is an instruction, not something code checks.
- The evidence is one task. The rule was not tuned further on the comparison's tasks.

## Considered Options

- **Change what `on_risk` means.** Rejected: STANDARD would then run the architecture review on most changes.
- **Move changes to shared code to STANDARD.** Rejected: it adds a plan and an approval to small fixes. In the comparison, the median STANDARD run cost $1.95 and the median QUICK run $0.44.
- **Review every QUICK.** Rejected: 9 of the 10 QUICK runs were already correct.
- **Only add the search step.** Rejected: an instruction alone cannot be enforced, and the same model would check its own work.
