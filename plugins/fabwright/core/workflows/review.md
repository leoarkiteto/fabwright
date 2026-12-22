# Review Procedure

Runs an independent review round while the workflow is `reviewing`. It also covers the FULL-SPEC **plan review** while `planning`.

## Change review (each round)

1. **Pre-review validation.** `fabwright-state run-validation <id> --set preReview` runs and records the configured `validation.preReview` commands in one call, and does not run again a kind that already passed on the same working tree. Failures do not cancel the review: the reviewer receives them as evidence, with the log path. When a lint or typecheck failure is marked as failing the same way before this workflow, say so in the brief: it is not a finding.
   For every criterion `… verified by red-check`, run `fabwright-state red-check <id> --tests <test file>[,<helper the change added>]` once the tests exist. It never touches the working tree. Its result goes in the brief: `passed` (the tests fail without the fix), `failed` (they pass without it, or hang: send the task back with that output), or `not_run` (the scratch copy could not run them, for example without an untracked env file: the test stays unproven, and the final report says so).

   For every criterion `Unchanged (<case>): … verified by running again: <steps>`, repeat those steps now, the way they were done before the change, and write in the brief what happened then and now. If the result differs in any way from the one quoted, do not start the review: record it as an issue, send the task back (or ask the user, when the fix is work they left out), and repeat the steps after the fix. Repeat them also when a later round changes the code the case runs through.

2. **Start the round.** Run `fabwright-state review-start <id>`, as its own call, right before you launch the reviewers. It prints:
   - the round number (the manifest's `review.attempts + 1`; both review kinds in a round use it) and the review kinds this round requires. Code review is required by the policy for this mode; architecture review in FULL-SPEC and when the classification flagged risk; the round after a polish needs the code review only, or none when it prints `no review round needed` (see "Polish");
   - for each required kind, the reviewer's `subagent_type`, `model` and `effort`;
   - whether the code reviewer can test the change with probes (`fabwright-state probe`): tests it writes under `probes/` in the workflow's folder, which run only in a scratch copy. Copy the line into the brief. When a finding rests on a probe, give the worker its path: the probe is the start of the missing test;
   - the implementers to put in the brief's `implementedBy`: every agent in the reviewed tasks' `implementedBy`. `fabwright-state review` rejects a report whose `independence.implementedBy` leaves one out, or whose reviewer ran a reviewed task. **Never send the work to an agent that implemented any of it.** If you (`orchestrator`) implemented a task, the reviewer is still a fresh `fabwright:code-reviewer` context, which counts as independent.

   It also records the working tree, file by file, so that `fabwright-state review` can check the reviewers changed nothing. Do not run `git status` for this yourself. Make no change to the working tree between `review-start` and the last report of the round.

3. **Brief and launch.** Fill the review brief template (`templates/review-brief`; load it with this procedure when you have not). Then launch the required reviewers as **parallel Agent calls** in one message, with `subagent_type`, `model` and `effort` as `review-start` printed them, each omitted when it says so.

4. **If the working tree changed.** `fabwright-state review` (step 5) refuses a report when the working tree differs from what `review-start` recorded, and lists the files. Then:
   - **discard that review**: do not submit it again;
   - record an issue (`--severity high --source "orchestrator: reviewer modified files"`) and tell the user what changed. Do not revert it yourself without asking;
   - run `review-start` again and re-run that reviewer once with a reminder of the read-only rule. If it happens again, escalate.
   If `review-start` said the repository is not under git, the check cannot run: say so in the final report.

5. **Submit each report.** Run `fabwright-state review <id> --file .fabwright/workflows/<id>/inbox/review-<kind>.json`. A hook has already saved the reviewer's report there: do not write or copy it. Only if the command answers `file not found`, write the reviewer's last fenced `json` block there, unchanged, and run it again.
   - The command validates the report and prints the **decision**.
   - It rejects a report that does not match the schema (for example a missing or unknown key), whose outcome contradicts its findings, or that claims independence while the reviewer is also an implementer. With `hooks.reportValidation` on, a hook has already sent the reviewer back once with the same errors. Send that reviewer the errors as printed and ask for a corrected report. Do not edit the report yourself, not even to drop a stray key, and do not correct its judgement. If the corrected report is rejected again, escalate to the user.

6. **Act on the decision.** Use the decision printed after the last required review:

   | Decision | What to do |
   |---|---|
   | `await_reviews` | A required review kind is still missing. Run it now. |
   | `integrate` | Record the follow-ups (below), then `fabwright-state transition <id> integrating --reason "review round <n>: <outcomes>"` |
   | `polish` | Approved, with findings worth fixing now. See "Polish" below |
   | `rework` | See "Rework" below |
   | `escalate` | See "Escalation" below |

## Follow-ups (non-required findings)

A review can pass with findings that were not required, for example in `APPROVED_WITH_WARNINGS`. They must not exist only in the final report's prose. Before moving to `integrating`, record each non-required finding of the **last round** with severity `low` or worse as an open issue, one call each:

`fabwright-state issue <id> --severity <s> --source "<reviewer> round <n> <F-id>" --description "<the finding, with its file:line>"`

Skip `info` findings, and findings that a later round shows as already fixed. The final report lists these issues by ID with a ready-to-use follow-up request (see the final report template).

## Polish

`polish` means every required review approved the change, and `review.fixNonRequired` selected non-required findings to fix before integrating (by default: `medium` or worse, with a `suggestedChange` and a `taskId`). It saves the user a second workflow for a small fix. It happens **once per workflow** and uses one round of `review.maxIterations` (ADR-0024). You do not need to ask the user.

1. Check each listed finding. If its fix needs a file outside the task's `scope.files`, or a decision about behaviour the plan does not settle, it is a follow-up, not a polish. If none is left, go to `integrating` as for `integrate`, and say why in the `--reason`.
2. Record the round's other non-required findings as issues now ("Follow-ups" above): the next round may not repeat them.
3. `fabwright-state transition <id> executing --reason "polish after review round <n>: <finding IDs>"`
4. Follow "Rework" from step 2, with the polished findings in place of the required ones. Send each task to its worker and tell it to make only those changes. Do not make the fix yourself: once a review round has run, `fabwright-state start --orchestrator` refuses a task a worker implemented.
5. When the tasks complete, go to `reviewing`, run the pre-review validation and `review-start` as usual. If the polish only added tests, `review-start` checks that they pass and that they fail without the change, and prints `no review round needed`: go to `integrating`, and say in the final report that the added tests were checked by command, not by a reviewer. Otherwise it says why a review is needed: run the next round with the **code review only** (`next` says `await_reviews` until it is recorded, and `integrating` is refused before it). Brief it as usual, with two differences: under "Change", list only the files in the polish attempts' worker reports; under "Previous review rounds", list the polished findings and say that round <n> approved the rest of the change, so this round checks that the fix resolves those findings and breaks nothing in those files. Whatever that round leaves non-required becomes a follow-up. If it returns `NEEDS_CHANGES`, it is ordinary rework.

## Rework

1. `fabwright-state transition <id> executing --reason "review round <n> NEEDS_CHANGES: <required finding IDs>"`
2. For each task with required findings: `fabwright-state task <id> <T> --status pending`. Its next brief carries those findings verbatim in "Previous attempt feedback". Add the same task's non-required findings of severity `medium` that have a `suggestedChange`, marked as not required: the task runs again anyway. Do not reopen a task only for those.
   - The CLI also reopens the task's completed transitive dependants (for example the integration task that tested it) and prints `reopened dependants: …`. They run again after it, with `reopenedBy` set; brief them as in `execution.md` ("Reopened dependants"). Do not set them back to `completed` without running them.
   - **An `Unchanged (…)` criterion that is `not_met`:** the user left that case out because you said it stayed as it was. If the fix fits the task, it is ordinary rework. If it needs work the user left out, tell them what the case does now, and ask whether to fix it or accept it.
3. Required findings that have no `taskId`: if a fix fits inside an existing task's scope, attach the finding to that task. Otherwise, go to replanning and add a fix task.
4. Continue with `execution.md`. When the tasks complete, a new review round starts. The CLI enforces the limit of `review.maxIterations` rounds (default 3).

## Escalation

This happens when a reviewer returns `BLOCKED`, when the review is not independent where independence is required, or when the iteration limit is reached with changes still required.

1. Record each unresolved required finding with `fabwright-state issue <id> --severity <s> --source "<reviewer> round <n> <F-id>" --description "…"`.
2. Run `fabwright-state block <id> --kind escalation --detail "<one line>"`.
3. Present the open findings, the risks of leaving them, and the options:
   - **Accept the risk and integrate:** `fabwright-state transition <id> integrating --user-approved --reason "user accepted risk: <findings>"`. The final report must list the accepted findings.
   - **Replan:** `transition replanning`.
   - **Stop:** `transition failed`.
4. Wait for the user. Never start a round beyond the limit, and never mark a finding resolved without a fix and a re-review.

## Plan review (FULL-SPEC, while `planning`)

1. Brief `fabwright:architecture-reviewer` in **plan review** mode:
   - the request, the spec and `plan.md`;
   - the planned task IDs as `subject.taskIds`;
   - `attempt: 1` (or `n` on a re-review);
   - `implementedBy: ["orchestrator"]`, because you wrote the plan.
2. Run `fabwright-state plan-review <id> --file .fabwright/workflows/<id>/inbox/plan-review.json`; a hook has saved the report there, as in step 5 of the review round. If it rejects the report, handle that as in step 5 of the review round.
3. Address the required findings by revising the plan, and re-run the plan review. Do this at most `review.maxIterations` times. After that, escalate to the user.
4. Only then ask the user to approve the plan.
