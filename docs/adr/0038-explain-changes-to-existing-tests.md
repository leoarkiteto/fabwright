---
status: accepted
---
# The final report explains every existing test the workflow changed

An agent that changes behaviour can also change the test that pinned it, and the suite passes. In the comparison with plain Claude Code (12 tasks, 2026-12-19), 8 of the 9 runs of the urfave/cli task rewrote an existing assertion in the same change, two of them Fabwright runs. Those assertions checked the text of a script and not its behaviour, so the edits were defensible, but nothing drew the user's attention to them. The reviewer contract already asks for a look at rewritten tests, with no list to start from, and most QUICK runs have no reviewer.

## Decision

- **`fabwright-state` finds the changed tests itself.** It compares test files with `baseRef` and lists those whose existing lines were changed or removed, those that were deleted, and those that got a skip or `only` marker. Added tests, moved lines, imports, comments and whitespace do not count. Test files are recognised by path, with no configuration.
- **The list is shown twice before the end:** by `review-start`, for the reviewer's brief, and by `run-validation --set final`, before the report is written.
- **`transition completed` is refused until the report explains each one,** in a list item with the path and a reason. A row in the Changes table is not enough, because that table names every file. The check does not depend on a heading, since reports may be in the user's language.
- **Changing a test is not forbidden.** A request that changes behaviour has to change its tests. Workers are told to suspect their code first.

## Consequences

- It works in every mode, with or without a reviewer.
- The CLI checks that a reason exists, not that it is true. A model can still write a bad one; the user and the reviewer now see it.
- Replayed on the saved diffs of the comparison's 36 Fabwright runs: 9 would have to explain a test and 27 would see nothing new. Across all arms of the urfave/cli task it lists the 8 runs that rewrote an assertion and not the ninth. The rules were adjusted once on this data (a new test that skips itself was listed at first). No new run has used it, so its effect on cost and on what agents do is not measured.
- A changed signature lists every test that calls it. The reason is one line and files may share it.
- It misses tests inside source files (Rust's `mod tests`), tests in unusual paths, and a test weakened only by changes to a helper outside the test folders.
- A test file that already had uncommitted changes when the workflow started is compared with the commit, so the user's own edits can be listed.

## Considered Options

- **Deny edits to existing tests with the andon hook.** Rejected: legitimate changes need them, and Bash can write files anyway.
- **Ask the user to approve each one.** Rejected: one more interruption, often for a changed signature.
- **Leave it to the reviewer contract.** Rejected: QUICK is often not reviewed, and an instruction gives no guarantee that the user hears about it.
- **Run the original tests against the change and report which fail.** Not done now: more precise, but it needs a second test run and the same scratch copy as `red-check`. It can build on this list.
