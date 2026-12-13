# Plan: Stop polling failed jobs

## Summary
`waitForJob` in `src/jobs.js` only returns on `done`, so a failed job is polled for ever. Return on `failed` too (T1), and add a regression test in `test/jobs.test.js` (T2).

## Tasks
| ID | Title | Role | Depends on | Scope |
|---|---|---|---|---|
| T1 | Stop polling when the job fails | backend-worker | none | src/jobs.js |
| T2 | Regression test for waitForJob on a failed job | qa-worker | T1 | test/jobs.test.js |
