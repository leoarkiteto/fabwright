---
status: accepted
---
# `red-check` proves a regression test in a scratch copy of the base commit

A regression test proves something only if it fails without the fix. In a replay of a real bug fix (SPK-988), the qa-worker wrote: "I did not run the tests against the unfixed code … not observed", and the reviewer reasoned that the old code would fail. Running the tests against the old sources later confirmed it (7 of 10 failed, with an assertion). The other plugin in the comparison ran that check itself. Fabwright's worker contract only said "if you check the test against the code without the fix…", and gave no safe way to do it: `git stash` and `git checkout` of the fixed files are forbidden, because they change the user's working tree.

## Decision

- **`fabwright-state red-check <id> --tests F[,F]`**, run by the orchestrator before the review round, for each criterion `Regression: <test file> fails without the fix, verified by red-check` (the decomposition rules add one to bug fixes in a repository with tests).
- **A scratch copy, never the checkout.** `git archive <baseRef>` is extracted into a temporary folder. The workflow's changes are copied over it (tracked and untracked, outside `.fabwright/`, never protected paths). Dependency folders (`node_modules`, `.venv`, `venv`) of the root and of each tracked package are symlinked, not copied. The folder is removed afterwards; `rm` does not follow the links. The checkout, its index and `.git` are only read.
- **Two runs, so a broken copy is not mistaken for a red test.** The recorded `test` command runs with the test files as arguments:
  1. **control**, with the change: it must pass. If it fails, the copy cannot run the tests (an untracked env file, a generated file), and the result is `not_run`;
  2. **red**, with every changed file except the given tests back at `baseRef` (or removed, when it is new): it must fail.
- **Recorded as a validation result of kind `regression`**: `passed` when control passed and red failed; `failed` when red passed (the test does not detect the bug) or timed out (a regression test must fail in bounded time); `not_run` when the control failed. A `failed` result blocks completion like any failing check, until the test is fixed and checked again or the user accepts the risk. The full output of both runs goes to a log.
- **Best-effort, not required.** `not_run` does not block: the regression test is reported as not proven. The reviewer uses the result as evidence. Exit codes cannot tell an assertion failure from a crash in general, so the output says "only an assertion failure proves the test", and the reviewer reads the log.
- Only the command recorded when the workflow started runs (ADR-0026), with the andon command guard applied, and the file arguments are quoted repository paths that must exist.

## Consequences

- A bug fix's regression test is checked against the old code by a command, not by a model's reasoning.
- Each check runs the given tests twice, plus a `git archive` of the base commit. For a large repository (many assets) the archive is the slow part.
- Appending file paths to the test command works for runners that take paths or patterns (Jest, Vitest, `node --test`, pytest, RSpec). It does not for `go test`, which takes packages: the control fails and the result is `not_run`.
- Tests that need untracked files (`.env.local`) fail the control in the copy, since Fabwright never copies them: `not_run`.
- A new helper the test imports must be listed in `--tests`, or the red run fails on a missing module. That still reads as `passed`; the log shows the import error, and the reviewer judges it.

## Considered Options

- **The worker stashes the fix, runs the test and restores.** Rejected: it changes the user's working tree, which the guards forbid, and a crash between the steps loses work.
- **A `git worktree` at `baseRef`.** Rejected: it writes to `.git` (worktree metadata), and leaves state behind if the process dies.
- **One run without the fix only.** Rejected: any setup failure in the copy would look like a red test.
- **A required check.** Rejected for now: too many projects need untracked files or non-path test selection. `failed` blocks; `not_run` is reported.
