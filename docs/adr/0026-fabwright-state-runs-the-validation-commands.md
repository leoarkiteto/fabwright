---
status: accepted
---
# `fabwright-state` runs the validation commands recorded when the workflow started

Until now the orchestrator ran each configured validation command in its own Bash call and recorded each result with another call (`fabwright-state validation`). In two replays of real tickets (SPK-994 and SPK-988), Fabwright cost 18–43% more than another plugin for the same work up to an approved review. The workers were not the difference. The orchestrator (Opus) made about 80 requests per workflow against about 33, with 2.5–3× more cache reads. Each request re-reads the whole conversation, so the number of orchestrator turns is what costs.

Counted from the two transcripts (orchestrator tool calls, SPK-994 / SPK-988): `fabwright-state` 78 / 92, of which `validation` records 11 / 7, `guide` 11 / 13, `task` + `route` + `next` 24 / 20; validation runs 8 / 9; file writes 13 / 19; git and other shell 17 / 25. Validation (runs plus records) was the largest single group, about 17–19 calls per workflow. It also re-ran suites whose input had not changed.

## Decision

- **`fabwright-state run-validation <id> (--set preReview|final | --kinds K,K)`** runs the kinds in one call, records each result (`kind`, `command`, `status`, `exitCode`, a `summary` with the time taken, `durationMs`), writes the full output to `.fabwright/workflows/<id>/validation/<kind>-<n>.log` and prints the end of a failing command's output. Unconfigured kinds are recorded as skipped, once. For `e2e`, the usual report folders the suite wrote during the run (`playwright-report`, `e2e-report`, `test-results`, `blob-report`, Cypress screenshots and videos) are recorded as evidence, with any `--artifact` given. `--set final` follows the verifier's order (ADR-0023, amendment): with a verifier run owed, it runs the kinds before the verifier and says which wait.
- **A pass on the same tree is reused.** Each result records `treeHash`, a hash of `HEAD`, the diff against `HEAD` and the untracked files that are not ignored, all outside `.fabwright/`. A kind whose latest result passed with the same command on the same hash is not run again. A command that changed the working tree while it ran (a formatter, a build that writes tracked files) gets no hash, so it is never reused.
- **It runs only the commands recorded when the workflow started.** `fabwright-state new` copies the configured `validation.commands` into the manifest (`validationCommands`). If `.fabwright/config.json` has different commands later, `run-validation` refuses until it is repeated with `--user-approved`, which adopts the current ones. The procedures say to ask the user first.
- **Placeholder variables, by kind.** `validation.env.<kind>` declares variables `run-validation` sets for that kind's command, for the dummy values CI uses (a build that needs `NEXT_PUBLIC_…` set). They are copied into the manifest with the commands (`validationEnv`), a change needs `--user-approved` like a changed command, and a pass is reused only with the same variables. Fabwright still never reads `.env` files. In SPK-994 a missing `client/.env.local` blocked completion for six minutes although the same build passed with CI's placeholders.
- **The andon rules still apply.** These commands do not pass through Claude Code's Bash tool, so neither its permission check nor the PreToolUse hook sees them. `run-validation` applies the same command guard (`guardCommand`) to each command, and refuses one the hook would deny (`git push`, a deployment, `curl | sh`…).
- **`.fabwright/config.json` cannot be written by the model during a workflow.** The file guard and the command guard deny writes to it while a workflow is active. It holds the commands above and the hook toggles; the user edits it.
- **Results are results.** `run-validation` exits 0 when it ran, whatever the checks returned. Exit 1 is kept for a refusal (changed commands, a denied command), as for every other `fabwright-state` command.

Two smaller changes for the same reason:
- **`fabwright-state start <id> <T> [--orchestrator]`** routes the task's role and marks it running in one call (it replaces `route --task` followed by `task --status running`).
- **`fabwright-state guide A B C`** prints several guides in one call. The procedures load the guides of a stage together, not all of them up front: a guide loaded early is re-read by every later request.
- `transition`, `task` and `report` print the next action, so a separate `next` is rarely needed. In the eval suite that line first read as a place to stop: after "next: review — all tasks completed" the orchestrator ended its turn in 3 of 5 runs of two cases. The detail now says "go on now", and the operating rules say a `next:` line is a step, not a stopping point.

## Consequences

- Fewer orchestrator turns per workflow. Estimated from the two transcripts, before any eval: about 30 fewer tool calls, which should mean 15–25 fewer requests (several calls already shared a request). The eval suite measures it with `scripts/eval-usage.mjs`.
- The configured commands run without a Bash permission prompt, because `Bash(fabwright-state *)` is a durable allow rule (ADR-0010). They are commands the user wrote in the config, the same ones the orchestrator ran before, and the user had usually allowed them already. The guard on the config file and the copy in the manifest keep the model from changing them in the middle of a workflow. A command changed in the config before the workflow started is the user's.
- A long suite runs inside one Bash call. The procedures give that call a 10-minute timeout and split the kinds when they may take longer. Kinds run one after another, not in parallel, so a set may take longer in wall time than three parallel Bash calls did.
- The orchestrator can still run a command itself (a targeted test, an unconfigured kind) and record it with `fabwright-state validation`. A workflow created before this change has no recorded commands; on first use, `run-validation` records the current ones and says so. An earlier draft refused such a workflow, and in the eval suite the orchestrator then ran only the unit tests by hand, decided that no e2e suite was configured, and completed a workflow whose e2e check was failing.

## Considered Options

- **Keep the orchestrator running commands, and only skip unchanged ones.** Halves the gain: it removes reruns, not the record calls.
- **Run the current config's commands, with no copy in the manifest.** Rejected: the model could change a command and run it without any prompt.
- **Run the kinds in parallel.** Deferred: some projects share caches or build folders between lint, typecheck and test, and a parallel run could fail for reasons that have nothing to do with the change.
- **Fewer `issue` calls (one call for several issues).** Not done: a JSON file costs a `Write` call, so two issues cost the same either way. The transcripts had 2 and 5 `issue` calls.

> Amended by ADR-0034: the commands also need the user's approval once per checkout, because a committed config can come from someone else.
