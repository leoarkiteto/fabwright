# Plan: Add step support to range

## Summary
Add an optional `step` argument (default 1) to `range(start, end, step)` in `src/range.js` and make the end value inclusive; a step that is not a positive number throws a `RangeError` (T1). A QA task then covers `step` in its own test file, `test/range-step.test.js` (T2), against T1's behaviour.

## Tasks
| ID | Title | Role | Depends on | Files |
|---|---|---|---|---|
| T1 | Add step and inclusive end to range() | backend-worker | none | src/range.js, test/range.test.js |
| T2 | Tests for range() with step | qa-worker | T1 | test/range-step.test.js |
