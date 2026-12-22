---
status: accepted
---
# QUICK changes to shared code get a code review and a search for siblings

QUICK was reviewed only when `risk`, `regressionRisk` or `architecturalImpact` scored 2 (`on_risk`). In the comparison with plain Claude Code (2026-12-19 to 22), one task fixed `Flush` and 1xx handling in Echo's `response.go`. The two runs classified STANDARD passed 7 of 7 hidden tests. The one classified QUICK passed 4 of 7, as the pilot's QUICK run had: it changed `Response` and missed the wrappers that defeat the fix (the gzip, HEAD and delayed-status writers). It had scored `regressionRisk` 1, "shared code paths", so no review ran. In both STANDARD runs the wrappers were already in the plan, before any review.

## Decision

- **A new policy value, `on_shared_code`,** is `on_risk` or `regressionRisk` 1 or more. It is the default of `review.code.quick`, and `lib/classify.mjs` applies it, so `integrating` is refused without the review.
- **`on_risk` keeps its meaning.** The architecture review in STANDARD uses it, and so may existing configs.
- **QUICK looks for the same behaviour elsewhere before it defines the task:** other implementations and wrappers of the shared code go into the scope, or the report says why not. The review alone was not what caught the wrappers in STANDARD.
- **The reviewer contract asks for the same search,** in every mode.

## Consequences

- Of the comparison's 10 QUICK runs, 3 would now be reviewed: the Echo run and two that were already correct. The other 7 scored `regressionRisk` 0.
- A reviewed QUICK costs a reviewer run (Opus by default, at `medium` effort), and possibly a round of fixes. Neither the cost nor the effect on correctness has been measured.
- The trigger depends on the model's own score. Shared code scored 0 is still not reviewed; the search step asks for a new classification when it finds that.
- The search is an instruction, not something code checks.
- The evidence is one task. The rule was not tuned further on the comparison's tasks.

## Considered Options

- **Change what `on_risk` means.** Rejected: STANDARD would then run the architecture review on most changes.
- **Move changes to shared code to STANDARD.** Rejected: it adds a plan and an approval to small fixes. In the comparison, the median STANDARD run cost $1.95 and the median QUICK run $0.44.
- **Review every QUICK.** Rejected: 9 of the 10 QUICK runs were already correct.
- **Only add the search step.** Rejected: an instruction alone cannot be enforced, and the same model would check its own work.
