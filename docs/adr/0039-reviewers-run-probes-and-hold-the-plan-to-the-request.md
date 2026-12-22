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
- No eval or real session has used it. A review will cost more and take longer, by an amount not measured, and a reviewer may report more findings outside the request. Arm C's extra work also made it fail hidden tests in some runs.
- The probe is code a model wrote, run without a prompt through a command the user approved, as the workers' tests already are. The copy does not confine it: it has the user's permissions.
- It covers what the test command can run. A project without one, or whose command takes no file, is reviewed by reading.
- Whether a plan departs from the request is judged by a model; no code checks it.
- A reviewer can still write files through Bash. ADR-0036 catches that.

## Considered Options

- **Let the reviewer run any command in a copy.** Rejected: `pnpm test` there can reinstall through the linked `node_modules` into the user's (ADR-0027, amendment), and `cd <copy> && …` needs permissions the user has not granted.
- **Pass the probe on stdin.** Rejected: Claude Code's permission checker refuses heredocs with JSON-like text, which most tests contain.
- **Have a worker write the reviewer's tests.** Rejected: another round trip, and the reviewer would have to say what it suspects before it can check.
- **Require a probe in every review report.** Not done: some changes have nothing to run, and a forced probe would be a token one.
