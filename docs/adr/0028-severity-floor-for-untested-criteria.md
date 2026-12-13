---
status: accepted
---
# Severity floor for test findings about a named criterion

In a replay of a real bug fix (SPK-988, 0.11.0-beta), the code reviewer wrote "AC-5 (StrictMode mount → unmount → remount leaves mountedRef true) has no test" as a `testing` finding with severity `low`. It marked AC-5 `met` with the evidence "verified by code only, no StrictMode test". The reviewer contract's own table says missing required test coverage is `high`. A `low` finding is not selected for the polish round (ADR-0024), so the gap became a follow-up and the workflow completed without the test.

ADR-0024 added a floor for `correctness` findings. Nothing similar covered a criterion with no test.

## Decision

- **A structural rule, not text matching.** `checkReviewReport` receives the workflow's criterion IDs (`criterionIds(m.tasks)`): each task's `requirementRefs`, where FR IDs usually are, and every `AC-n`, `FR-n`, `NFR-n` and `SC-n` that appears in the tasks' acceptance criteria. IDs are compared as written: `FR-1` and `FR-001` (Spec Kit numbering) are different IDs, so a reviewer who writes `FR-1` for `FR-001` is not caught. A finding with category `testing` or `test-coverage` whose `description` or `evidence` names one of those IDs is rejected when its severity is `low` or `info`. The ID is matched as a whole token, so `AC-50` does not name `AC-5`, and an ID that is not in the tasks does not count.
- **The finding can be sent back.** A floor alone does not get the gap fixed: the polish round (ADR-0024) selects only findings with a `taskId` of the workflow and a `suggestedChange`, so a `medium` finding without them becomes a follow-up, which is what happened in SPK-988. Such a finding is therefore also rejected without a `taskId` that names a task of the workflow, or without a `suggestedChange`. With `review.fixNonRequired: never` it still becomes a follow-up: that is the user's setting.
- **Coverage agrees with the finding.** A `requirementsCoverage` item whose `ref` names such an ID cannot be `met` while a `testing` or `test-coverage` finding names the same ID. The contract asks for `partial`. It is a rejection, so the reviewer chooses the status.
- **A new category, `test-coverage`**, for a requirement or criterion that no test checks. The contract rates it `high`. The code floor is `medium`, like the `correctness` floor, so the reviewer keeps the choice between `medium` and `high`.
- The rule applies wherever review reports are checked: `fabwright-state review`, `fabwright-state plan-review` and the SubagentStop hook. Without a manifest (no active workflow) the set is empty and the rule does not run.
- The SPK-988 finding would have been rejected: it was already `testing` and named AC-5, which is in T1's criteria.

## What this does not cover

- **Untested behaviour that is not a named criterion.** A `testing` finding that names no ID of the workflow ("no test renders under StrictMode", "the error path has no test") keeps whatever severity the reviewer gives it. The contract table still says `high` for missing required coverage, but no code checks it.
- **A finding that names the criterion only in words** ("the StrictMode criterion has no test") or in another category (`maintainability`, `requirements`). The contract asks reviewers to name the requirement in `description` or `evidence` (it already did, to tie findings to requirements). A reviewer can still avoid the rule this way.
- **Criteria without IDs.** Tasks with no `requirementRefs` and criteria written without `AC-n` labels give an empty set. The decomposition guide asks for both, so this should be rare.
- **The polish round is still capped.** It runs at most once and never past `review.maxIterations` (ADR-0024). If it was already used, or the round limit is reached, the finding becomes an issue.
- A `testing` finding about a named criterion that is about the quality of an existing test (a redundant assertion), not a gap, is also raised to at least `medium` and makes the criterion `partial`. We accept that: a weak test of a criterion is a gap in its proof. The reviewer can leave such a remark in `recommendations` instead.

## Considered Options

- Match phrases such as "no test", "not covered" or "untested" in the description. Rejected: wording varies, matches would be noisy and misses silent, and a rule in `lib/` should not depend on prose.
- A separate `refs` field on findings. Rejected for now: it adds a schema field that reviewers must fill in, and the contract already asks them to name the requirement in the text. The ID token in the text is enough for the check.
- Require the floor only for `test-coverage`. Rejected: in the replay the reviewer used `testing`, so the new category alone would not have caught it.
