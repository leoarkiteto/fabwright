---
status: accepted
---
# Reviewers run probes, and hold the plan to the request

In the comparison with plain Claude Code (2026-12-19 to 22), the blind judge preferred plain Claude Code with a fixed "plan, test, review" prompt (arm C) to Fabwright on correctness, 16 pairs against 5. In 12 of those 16 a Fabwright reviewer had approved the change. Reading the transcripts (`docs/plans/baseline-comparison.md`, "Why the judge prefers arm C") showed two causes in the review:

- **The reviewer only read.** None of the 27 first-round code reviews wrote an experiment of its own; 17 of arm C's 37 did, with a smaller model. The contract allowed only the validation commands and read-only inspection. In one lipgloss run the reviewer recommended a test that pins an output the code does not produce.
- **The plan replaced the request.** In two of three runs of one task the request limited a route to two roles, the plan opened it to a third to follow a pattern in the repository, and the reviewers approved it "per plan decision".

## Decision

- **`fabwright-state probe <id> --tests F` runs a test the reviewer wrote, in a scratch copy.** The copy is `red-check`'s (ADR-0027): the base commit plus the workflow's changes, dependency folders linked, automatic installs off. Only the recorded and approved test command runs, limited to the probe. The checkout is not touched.
- **A probe that does not pass runs again at `baseRef`,** so the output says whether the change broke the behaviour or it was already so. The log keeps the probe's source and both outputs. It is not a validation result and blocks nothing: the reviewer turns it into a finding, or not.
- **The code reviewer gets the Write tool, for probes only.** They go to `.fabwright/workflows/<id>/probes/<path>.probe`; a hook denies a reviewer any other write. The `.probe` suffix keeps the project's test runner from picking them up. `init` already allows `fabwright-state` and edits under `.fabwright/`, so probes add no permission prompt there.
- **The contract asks for one to three probes** on cases no test covers, and for claims about behaviour that were not run to be marked "by reading".
- **An explicit decision in the request stands.** Planning copies it into a criterion, and a proposal to change it is a numbered question in the plan approval. A reviewer reports a change that departs from it as a required `requirements` finding, even when the plan was approved. This extends what ADR-0037 says about "Out".

## Consequences

- Run by hand on the comparison's saved changes, a probe of Echo B-1, which two reviewers had approved, failed with the change and passed without it: a `Before` hook that calls `Flush` recurses. One on lipgloss B-2 failed both with and without the change. Both took under ten seconds. These probes were written knowing the defect; they show that the command works, not that a reviewer would find it.
- Two runs of the Echo task on 2026-12-22, before release, used it (section below). What it adds to a review's cost is not established. A reviewer may report more findings outside the request. Arm C's extra work also made it fail hidden tests in some runs.
- The probe is code a model wrote, run without a prompt through a command the user approved, as the workers' tests already are. The copy does not confine it: it has the user's permissions.
- It covers what the test command can run. A project without one, or whose command takes no file, is reviewed by reading.
- Whether a plan departs from the request is judged by a model; no code checks it.
- A reviewer can still write files through Bash. ADR-0036 catches that.

## Considered Options

- **Let the reviewer run any command in a copy.** Rejected: `pnpm test` there can reinstall through the linked `node_modules` into the user's (ADR-0027, amendment), and `cd <copy> && …` needs permissions the user has not granted.
- **Pass the probe on stdin.** Rejected: Claude Code's permission checker refuses heredocs with JSON-like text, which most tests contain.
- **Have a worker write the reviewer's tests.** Rejected: another round trip, and the reviewer would have to say what it suspects before it can check.
- **Require a probe in every review report.** Not done: some changes have nothing to run, and a forced probe would be a token one.

## First measurement (2026-12-22)

Two runs of the comparison's Echo task, both classified STANDARD, on the first version of this change. A third did not fit the $8 cap.

| Echo, STANDARD | Hidden tests | Cost | Time |
|---|---|---|---|
| First version of ADR-0037, 2 runs | 6/7, 7/7 | $3.23, $2.43 | 9, 6 min |
| With probes, 2 runs | 7/7, 7/7 | $2.50, $3.79 | 7, 11 min |

- **Reviewers used it.** All five code reviews wrote and ran probes, against none of 27 in the comparison. No write was denied.
- **It caught what the suite did not.** In run 2, a fix the review had asked for made an auto-HEAD request answer an empty 200 instead of a 500. The suite passed; the probe failed with the change and passed without it, and the bug was fixed before completion. Another probe confirmed a regression that the architecture reviewer had also found by reading. Three more findings, all fixed, rested on probes that showed narrower defects.
- **It did not find everything.** In both runs a `Before` hook that calls `Flush` still recurses, and no reviewer tried it. Run 1 still commits a 200 before it panics on a writer that cannot flush; its plan said so and was approved, automatically in this harness.
- **More findings mean more rounds.** Run 2 used all three review rounds and needed a decision from the user to finish.

Two runs of one task show that reviewers use probes and that these can find real bugs. They do not show a better result or a higher cost.

The runs also showed two rough edges, since fixed: four of the five reviews asked for a guide to `probe` that does not exist (the answer is now the command's usage), and paths separated by a space were dropped silently (now refused, also in `red-check`).

## Later runs (2026-12-22)

Three finished runs of two other tasks (urfave/cli twice, Fiber once): probes ran in all six code reviews and confirmed two defects, both fixed. They also show a limit. In both cli runs the change makes Tab in bash turn `db:m` into `db:db:migrate`, and the probes passed because they called the completion function directly instead of typing in a shell. A probe is only as good as its imitation of real use.

The comparison with "none of 27" above is not a clean one: those reviews ran on Opus 5.5 and every run with probes on 5.6. Details in `docs/plans/baseline-comparison.md`, section 12.
