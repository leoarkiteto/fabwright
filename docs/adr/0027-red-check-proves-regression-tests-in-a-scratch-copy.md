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
- Appending file paths to the test command works for runners that take paths or patterns (Jest, Vitest, `node --test`, pytest, RSpec). It does not for `go test`, which takes packages (handled since the 2026-12-22 amendment).
- Tests that need untracked files (`.env.local`) fail the control in the copy, since Fabwright never copies them: `not_run`.
- A new helper the test imports must be listed in `--tests`, or the red run fails on a missing module. That still reads as `passed`; the log shows the import error, and the reviewer judges it.

## Considered Options

- **The worker stashes the fix, runs the test and restores.** Rejected: it changes the user's working tree, which the guards forbid, and a crash between the steps loses work.
- **A `git worktree` at `baseRef`.** Rejected: it writes to `.git` (worktree metadata), and leaves state behind if the process dies.
- **One run without the fix only.** Rejected: any setup failure in the copy would look like a red test.
- **A required check.** Rejected for now: too many projects need untracked files or non-path test selection. `failed` blocks; `not_run` is reported.

## Amendment (2026-12-22): Go tests, and no automatic install through the links

In the comparison with plain Claude Code (2026-12-19 to 22), the automatic check was `not_run` 12 out of 12 times on Go and pnpm repositories; it worked only on the Jest one. There were two causes:

- **Go (7 checks).** `go test ./... 'x_test.go'` is an error. A plain `[cd DIR &&] [VAR=x] go test [flags] [packages]` is now rewritten: the packages become those of the given `_test.go` files, and `-run` selects the tests those files declare (the whole package when a file declares none, or has suite methods). Any other form (`make test`, pipes, `-args`, quoted flags) still gets the files appended, and ends as `not_run`. A control in which Go reports that no test ran is `not_run` too, since Go exits 0.
- **pnpm (5 checks).** Recent pnpm versions check the dependencies before running a script and install when the project looks out of date, as the copy does. The install failed in those runs, but in a small reproduction with pnpm 12 it succeeded, followed the symlink and rewrote the checkout's `node_modules` to point into the copy, which is then deleted. That broke this ADR's rule that the checkout is only read. Both runs now set `pnpm_config_verify_deps_before_run=false` (and the `npm_config_` spelling for older versions), and `UV_NO_SYNC=1`, because `uv run` syncs the linked `.venv` in the same way.

Replayed on clones of the same repositories, with the agents' own test files, all 12 checks gave `passed`. The uv setting was not reproduced. A test command that installs explicitly (`pnpm install && pnpm test`) can still write through the links, and tools may write their caches inside `node_modules` (Vite does).

## Amendment (2026-12-22): Python projects installed in editable mode

In a run of the click comparison task, `red-check` recorded `failed` ("without the fix the tests pass") for tests that do fail without it. The linked `.venv` held the project in editable mode, so the tests in the copy imported the checkout's sources, with the fix. The model noticed and ran the check again with `PYTHONPATH=src`, against the workflow's rules. `probe` (ADR-0039) compares with the old code in the same copy and had the same fault: it called a defect the change had introduced an old one.

- **The copy's folders come first.** The folders of the checkout that the environment names (`.pth` files, and the finder that setuptools writes) are put in `PYTHONPATH` as folders of the copy, which Python reads before the environment.
- **If they cannot be found, nothing is claimed.** When an editable project of the checkout has no folder that Fabwright can read, tests that pass without the fix give `not_run`, and a probe says that the earlier behaviour is not known.
- **Python writes no compiled files in the copy.** It reuses one when the source has the same size and second of change, which a file put back between the two runs can have. This was seen in a small example.

Checked with real installs by hatchling, flit and setuptools (with and without `src/`), and on the click run: `failed` before, `passed` after. Not covered: an environment outside the repository (Poetry's default, Conda), which Fabwright does not look into; projects with compiled extensions; and commands that ignore `PYTHONPATH` (`python -I`, tox).

## Amendment (2027-01-02): `go -C DIR test`

The rewrite for Go did not know `go -C DIR test`, the form the monorepo guide recommends, so the files were appended and the command failed. In the first real unattended run on a monorepo, a reviewer's `probe` (ADR-0039) failed this way with and without the change. That form is now rewritten too, with the packages relative to `DIR`. `go test -C DIR` is still not understood.
