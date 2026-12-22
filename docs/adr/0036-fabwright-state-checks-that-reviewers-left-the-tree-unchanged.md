---
status: accepted
---
# fabwright-state checks that reviewers left the working tree unchanged

Reviewers have Bash, so they can run tests, and their prompt forbids changing files. Until now the review procedure asked the orchestrator to run `git status --porcelain` before and after each review round and to compare the two outputs itself. That had two problems:

- **It missed edits to files that already had changes.** A file the workers changed is ` M file` before the review and still ` M file` after the reviewer edits it again. In a review round that is most of the change.
- **It cost turns.** In the STANDARD run of the baseline pilot (Fiber, 2026-12-17, one run) each of the three review rounds spent two `git status` calls and a `route` call before and after the reviewer, 9 of the orchestrator's 66 turns. Each turn re-reads the orchestrator's context, which reached 155k tokens.

## Decision

- **`fabwright-state review-start <id>` begins each review round.** It records HEAD and a content hash of every changed tracked file and every untracked file that is not ignored, outside `.fabwright/`, in `reviews/snapshot-<round>.json`. In the same call it prints the round, the review kinds the round requires, each reviewer's `subagent_type`, model and effort, the implementers for the brief, and the untracked files the brief lists.
- **`fabwright-state review` refuses a report when the tree changed** since the snapshot of its round, and names the files. The orchestrator then discards that review, records an issue and re-runs the reviewer once, as before.
- **Report folders of end-to-end runners are ignored** (`playwright-report/`, `test-results/` and the others in `E2E_EVIDENCE`): any test run rewrites them, and they are not the change.
- **The hooks deny edits to the snapshot**, like the manifest.

## Consequences

- One call replaces about three per round, and the orchestrator no longer compares outputs by eye.
- A reviewer that edits an already modified file is now caught.
- A test run by the reviewer that rewrites a tracked or unignored file (a snapshot test with `-u`, a coverage file that is not ignored) discards the review, as the contract always said. The old check missed such a rewrite when the file already existed.
- Outside git there is no snapshot and no check; `review-start` says so, and the final report must too.
- The plan review in FULL-SPEC does not use it: the reviewer reads the plan, and nothing in the tree is under review.
- No eval or real session has run with it yet. The unit tests cover the snapshot, the refusal and the e2e folders.

> Amended by ADR-0039: the code reviewer has the Write tool, for its probes only; a hook denies its other writes.

## Considered Options

- **Keep the `git status` comparison in the prompt.** Rejected: weaker, and paid for in turns.
- **Hash the whole working tree into one value, like `run-validation`'s fingerprint.** Rejected: it says that something changed but not what, and the user must be told which files.
- **Take the snapshot at `transition reviewing`.** Rejected: pre-review validation runs after that transition and may legitimately write files.
