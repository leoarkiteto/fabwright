# Contract: Workflow State and Artifacts

Schema: `plugins/fabwright/core/schemas/manifest.schema.json` (with `task.schema.json`, `classification.schema.json`).
Enforcement: schema validation in `lib/schema.mjs`; transition rules in `lib/state.mjs` (Phase 3).

## 1. Layout in the target repository

```
.fabwright/
├── config.json                  # optional; see configuration.md
├── install.json                 # install receipt; see installation.md
├── state.lock                   # present only while a fabwright-state command writes (ADR-0035)
└── workflows/
    └── wf-YYYYMMDD-<slug>/
        ├── manifest.json        # machine state (single source of truth)
        ├── request.md           # the request verbatim, written once by `new`; briefs point here
        ├── classification.md    # human-readable rationale
        ├── discovery-brief.md   # FULL-SPEC only: input to discovery
        ├── discovery-summary.md # FULL-SPEC only: Fabwright's digest of discovery
        ├── spec.md              # local provider; or a pointer to specs/<feature>/spec.md
        ├── plan.md
        ├── reports/T<n>-<attempt>.json        # worker reports
        ├── reviews/<attempt>-<kind>.json      # review reports
        ├── probes/<path>.probe, probe-<n>.log # a reviewer's tests and their output (ADR-0039)
        ├── reviews/snapshot-<round>.json      # the working tree as review-start recorded it (ADR-0036)
        ├── evidence/V<n>.md                   # verifier notes; V<n>/ holds snapshots and screenshots
        ├── validation/<kind>-<n>.log          # full output of a run-validation command
        ├── final-report.md
        └── delivery/                          # input.json, commit-message.txt, pr-body.md (ADR-0033)
    └── .archive/
        └── wf-YYYYMMDD-<slug>/  # an archived workflow, moved whole (ADR-0030)
```

Durable domain knowledge (`GLOSSARY.md`, `docs/adr/`) follows the repository's conventions and is only *referenced* from `manifest.artifacts`, never copied into `.fabwright/`.

Rules:

- `manifest.json` is the only state that skills and hooks read. Markdown artifacts are for humans and reviewers.
- Every write goes through `fabwright-state` (plugin `bin/`, on the Bash tool's `PATH`), which validates before it writes, stamps `updatedAt`, and writes atomically. Run `fabwright-state help` for commands. Exit codes: `0` ok, `1` rejected by a rule (message explains why), `2` usage error.
- Only the orchestrator (main thread) writes manifests; workers return reports in their reply and never call `fabwright-state`. The orchestrator may still run several `fabwright-state` calls in parallel, so every command that changes state holds `.fabwright/state.lock` while it reads, changes and writes (ADR-0035). A second call waits up to 60 seconds, then fails with the command and process that hold the lock; a lock whose process is gone is taken over. The long commands (`run-validation`, `red-check`, `deliver`, `fetch-design-image`) take the lock only around each write, and apply their change to the manifest as it is at that moment.
- Artifact paths are repo-relative. Absolute paths and `..` are rejected by the schema.
- Never write secrets, tokens or the contents of `security.protectedPaths` into any artifact.

## 2. Status model

Statuses are stored lowercase (`full_spec`, `executing`) and displayed uppercase (`FULL-SPEC`, `EXECUTING`).

| Status | Meaning |
|---|---|
| `classifying` | Rubric being scored; mode not final |
| `discovering` | Discovery provider running (FULL-SPEC) |
| `specifying` | Formal specification being consolidated and checked |
| `planning` | Technical plan and task DAG being produced (STANDARD includes brief clarification here) |
| `executing` | Workers running ready tasks |
| `reviewing` | Independent review in progress |
| `replanning` | Plan or DAG being revised after failure or review |
| `integrating` | Final validation commands and acceptance check against the original request |
| `completed` | Terminal: final report written |
| `failed` | Terminal unless explicitly resumed into `replanning`: the work could not be done |
| `cancelled` | Terminal and final: the user abandoned the workflow (needs `--user-approved`) |

### Waiting is not a status

When the workflow is waiting for something outside the agent's control, it keeps its status and sets `blockedOn` (`user_input`, `user_approval`, `discovery_session`, `external_dependency`, `escalation`). For example, a FULL-SPEC workflow waiting for the user to type `/grill-with-docs` is `status: discovering` with `blockedOn.kind: discovery_session`. Resuming clears `blockedOn`.

### Allowed transitions

```
classifying  → discovering | planning | executing | failed
discovering  → specifying | failed
specifying   → planning | discovering | failed
planning     → executing | specifying | failed
executing    → reviewing | integrating | replanning | failed
reviewing    → executing | replanning | integrating | failed
replanning   → discovering | planning | executing | failed
integrating  → completed | executing | replanning | failed
failed       → replanning              (explicit user-approved resume only)
any non-terminal status, or failed → cancelled   (user-approved only; final)
```

### Stages per mode

| Mode | Stages visited | Notes |
|---|---|---|
| `quick` | classifying → executing → [reviewing if `review.code.quick` triggers] → integrating → completed | Usually a single task done in the main thread, with no delegation |
| `standard` | classifying → planning → executing ⇄ reviewing → integrating → completed | Brief clarification happens inside `planning` |
| `full_spec` | classifying → discovering → specifying → planning → executing ⇄ reviewing → integrating → completed | `discovering → specifying` requires discovery completion (discovery-provider.md). `planning` and `executing` are refused until the workflow has gone `specifying → planning` once, whether it starts as `full_spec` or escalates to it |

`lib/state.mjs` rejects transitions into stages the current mode does not visit. A mode change (escalation, for example quick → standard when the task turns out bigger) is only allowed through `replanning` or from `classifying`. It is recorded as `history[].modeChange` and as `classification.override.by = "escalation"`.

### Every transition records

`history[]` gets `{ at, from, to, reason }`. The reason is mandatory and must be specific ("review attempt 2 returned NEEDS_CHANGES: F1"), not "continuing".

### Where the workflow started

`fabwright-state new` records `baseRef` (the commit) and `branch` (absent on a detached HEAD or outside git), and writes the request, verbatim, to `request.md` (`artifacts.request`). Worker and review briefs point to that file instead of repeating the request; hooks deny edits to it as they do for the manifest. It warns on stderr when tracked files outside `.fabwright/` already have uncommitted changes, because reviews read the diff against `baseRef`. `transition completed` prints a note when the checkout is on another branch by then. Neither blocks: Fabwright does not switch branches itself.

It also records `preexisting`: the paths outside `.fabwright/` that already had uncommitted changes or were untracked (untracked folders as `dir/`, both paths of a rename). Delivery never stages them (ADR-0033). An empty list means a clean checkout; the field is absent outside git, in older manifests, and when there were more than 1000 such paths (`new` then warns that delivery will ask about every file outside the tasks' scopes).

### Ticket reference

`new --ref R` stores `ref`, a ticket reference in plain text (`SPK-994`, `#123`). `ref ID` prints it, `ref ID R` sets it and `ref ID --clear` removes it, in any status, completed included, because delivery may ask for it after completion. Delivery puts it in the branch name and the PR title, so trackers link the PR through their own git integration; Fabwright never calls a tracker (ADR-0033). Because it goes into a branch name and a command line, it is 1–64 characters of letters, digits and `. _ # / -`, starts with a letter, digit or `#`, and has no `..`, `//` or trailing `.` or `/`. `show` prints it.

### The final report must be current

Recording the `finalReport` artifact also records `reportBasis`: each issue's status and the number of validation results and verifier runs at that moment. `transition completed` is refused when:

- anything in that basis changed since (an issue added or its status changed, a new validation result, a new verifier run): the report was written before the last decision, so it is rewritten and recorded again. `next` says so too;
- the report file is missing;
- the report does not mention an unresolved issue (`open`, `accepted_risk` or `escalated`) by its ID;
- the report does not name the case of an `Unchanged (<case>): …` acceptance criterion (ADR-0041; quotes, case and spacing are ignored), or the criterion is `verified by reading` and no line that names the case says `not_verifiable`, `not_met` or `partial`;
- the report does not explain an existing test the workflow changed (below).

**Existing tests changed (ADR-0038).** `review-start`, `run-validation --set final` and `transition completed` compare test files with `baseRef` (`lib/test-changes.mjs`). A file is listed when it existed there and lines of it were changed or removed, it was deleted, or a skip or `only` marker was added. Moved lines, imports, comments, punctuation and whitespace do not count, and neither do added tests. Test files are recognised by path: `test/`, `tests/`, `spec/`, `__tests__/`, `testdata/`, `e2e/` and the like, and names such as `x_test.go`, `x.spec.ts`, `test_x.py`, `XTest.java`, `x.snap`; Markdown is left out. The report explains each one in a list item with the path in backticks and a reason; a table row does not count. The CLI checks that a reason is there, not that it is right. Without a `baseRef` there is no check.

The header and the tables stay the model's text; these checks catch a report written before a refused completion (for example "Status: COMPLETED" while a failing build waits for the user).

## 3. Task DAG

- `tasks[].dependsOn` must reference existing task IDs, and the graph must be acyclic (validated on every write).
- A task is **ready** when it is `pending` and every dependency is `completed`.
- Two ready tasks may run in parallel only when `execution.parallel` is true and their `scope.files` globs do not overlap (`globsMayOverlap`, which is conservative). Otherwise they run sequentially (ADR-0007).
- `isolation: "worktree"` is rejected while `execution.worktreeIsolation` is `never`, which is the v0.1 default (ADR-0007).
- **Attempts vs. failures:** `attempts` counts every start and numbers the worker reports. `failures` counts attempts that ended `failed`. Only `failures` is bounded by `execution.maxTaskAttempts`, so review rework (completed → pending) never exhausts a task.
- **Orchestrator after a review (ADR-0024, amendment):** once `review.attempts > 0`, starting a task with agent `orchestrator` is refused if a worker is in its `implementedBy`. Rework and polish go back to the worker; the orchestrator's small fixes happen before the first round.
- **Reopening propagation:** setting a `completed` task back to `pending` (review rework, or the orchestrator's small fix) also sets every `completed` transitive dependant to `pending`, with `reopenedBy` naming the reopened task. They run again, as new attempts, after it completes. Reopening is refused while a dependant is `running`. `reopenedBy` is cleared when the dependant completes. The dependant also gets `recheck: true`, so its next run keeps the mode's effort (ADR-0018, amendment). `recheck` is cleared when it completes or fails, or when the task itself is set to `pending` (for example because a review sent it back too); a later run is then raised as usual.
- **Failure propagation:** when a task's `failures` reach `execution.maxTaskAttempts`, every transitive dependant becomes `blocked`, with `blockedReason` naming the failed task. The workflow moves to `replanning`.
- Integration checkpoints are explicit tasks (role `qa-worker`, or the orchestrator itself) that depend on the tasks they integrate.

## 4. Review accounting

- `review.attempts` counts review rounds, not individual reports. Code and architecture review in the same round share one attempt number.
- `review.maxIterations` is copied from config when the workflow is created, so changing config later does not change a running workflow.
- When `attempts == maxIterations` and the latest outcome is still `NEEDS_CHANGES`, the workflow does not start another round. It sets `blockedOn.kind = "escalation"`, records the open findings as `issues[]` with status `escalated`, and asks the user to decide (accept risk, replan, or stop).
- **Polish (ADR-0024):** `fabwright-state review` stores in the round's history entry, as `polish`, the non-required findings that `review.fixNonRequired` selects. When all required reviews approved and there are any, the decision is `polish`, and `reviewing → executing` is allowed without a `NEEDS_CHANGES`. That transition sets `review.polishedRound`, so it happens once per workflow. Until the next round is recorded, the decision is `await_reviews` and `integrating` is refused without `--user-approved`; that round requires the code review only, or the policy's kinds when it requires no code review (amendment). After it, or when `attempts == maxIterations`, the decision follows the round's outcomes as usual. Before the orchestrator takes the polish, `integrating` is never refused because of these findings.
- **A polish that only adds tests (ADR-0040):** `review-start` keeps, with the working tree of each round, hashes of the lines of every changed test file. After a polish it compares them with the tree now. When every file the polish changed is a test file that kept all its lines and gained no `skip` or `only`, each configured `validation.preReview` kind and `test` passed on this tree, and `red-check` on those files passes, it records the `regression` result and `review.polishChecked`, prints `no review round needed`, and the decision is `integrate`. Otherwise it prints the reason and starts the round. An unproven red-check is not recorded as a failure. Going back to `executing` removes `polishChecked`.
- **Accepting risk:** `transition integrating --user-approved` waives the review-approval guard, but never the guard on all tasks being completed. The reason must name the accepted findings.
- **Running validation (ADR-0026):** `fabwright-state new` copies the configured `validation.commands` into `validationCommands`. `run-validation <id> (--set preReview|final | --kinds …)` runs only those (a workflow created before ADR-0026 records the current ones on first use), refuses when the config's commands differ unless `--user-approved` (which adopts them), and refuses a command the andon command guard would deny. Each result records `treeHash` (HEAD, the diff against it and the untracked files, outside `.fabwright/`), `durationMs` and `log` (the full output, `validation/<kind>-<n>.log`). A kind whose latest result passed with the same command and the same `treeHash` is not run again. A command that changed the tree while running gets no `treeHash`. `--set final` runs the kinds before the verifier while a verifier run is owed (ADR-0023, amendment). Results recorded by hand with `validation` are kept as before.
- **Approved commands (ADR-0034):** `run-validation` and `red-check` refuse while any recorded command, or its `validationEnv`, is not approved in this checkout; `--user-approved` records the approval in `<git dir>/fabwright/approved-commands.json` (`.fabwright/approved-commands.json` outside git). `approve-commands [--user-approved]` lists or approves the configured ones without a workflow. Every `--user-approved` prompts the user (hooks.md §3).
- **Autonomy (ADR-0042):** `autonomy [on | off]` shows or sets the switch of this checkout, `<git dir>/fabwright/autonomy.json`; `on` is refused outside git and when `CLAUDECODE` is set. `new` records `autonomy: true` while it is on, and the rules below apply only to those workflows:
  - `executing` from `classifying`, `planning` or `replanning` needs `planApproval`, or `--user-approved`, which records it with `by: user`. A QUICK workflow needs it only when the user must decide: low confidence, a mode lighter than the suggested one, or `securityAreas`.
  - `policy-approve ID plan` records `planApproval` with `by: policy`. It needs the switch on, a STANDARD workflow in `planning` or `replanning`, a recorded plan and tasks, no `blockedOn`, and none of the reasons above.
  - `tasks` and `classify` remove `planApproval`.
  - With `by: policy`, `transition completed` is refused until the final report has the words "approved by policy".
  - `deliver ID --by-policy HASH` runs the plan under the rules of `--approve`. It needs the switch on and a QUICK or STANDARD workflow, and refuses a guard waived with `--user-approved`, an `accepted_risk` or `escalated` issue, undeclared or `--include`d files, files with earlier changes, and anything but a new draft pull request.

  In every workflow, a history entry made with `--user-approved` has `approvedBy: user`, and `delivery.approvedBy` says who approved the delivery.
- **Red check (ADR-0027):** `red-check <id> --tests F,F` runs the recorded `test` command, followed by the quoted test files (a plain `go test` or `go -C DIR test` gets their packages and a `-run` filter instead), twice in a scratch copy of `baseRef` built with `git archive` outside the checkout: with every change of the workflow (must pass), then with every changed file except the tests back at `baseRef` (must fail). Dependency folders (`node_modules`, `.venv`, `venv`) of the root and of tracked packages are symlinked, and the automatic installs of pnpm and `uv run` are turned off so that they do not write through the links; untracked and protected files are not copied. It records a `regression` result: `passed`, `failed` (passes or hangs without the fix; it blocks completion like any failing check) or `not_run` (the control run failed, or Go ran no test in it, so the copy cannot run the tests). The full output of both runs goes to `validation/regression-<n>.log`. For a Python project installed in a linked environment in editable mode, `PYTHONPATH` names the copy's folders, so that the copy is what the tests import; when those folders cannot be found, tests that pass without the fix give `not_run`. Nothing in the checkout, its index or `.git` is written.
- **Probes (ADR-0039):** `probe <id> --tests F,F`, only while `reviewing`, runs tests a reviewer wrote to `probes/<F>.probe` in the workflow's folder. It places each at `F` in the same kind of scratch copy (the workflow's changes over `baseRef`) and runs the recorded `test` command limited to them. When they do not pass, it runs them again with every changed file at `baseRef`. It prints `passed`, `failed` (saying whether they pass without the change) or `not_run` (Go ran no test), and writes the sources and both outputs to `probes/probe-<n>.log`. It records nothing in the manifest. It refuses a path that exists in the repository, is protected, or lies in a dependency folder, and never records an approval.
- **Validation evidence:** a `passed` or `failed` validation result may carry `artifacts`, the repository-relative files or folders the command wrote (an e2e report, traces). `fabwright-state validation --artifact` checks that each exists and is not a protected path; Fabwright records them and never reads, copies or commits them.
- **Completing with a pre-existing failure:** `transition completed` is refused while the latest result of any validation command is `failed`. It is allowed only with `--user-approved` **and** at least one issue with status `accepted_risk`, which records the failure the user accepted.
- **A static check that failed before (ADR-0040):** when `lint` or `typecheck` fails, `run-validation` runs it once more in a scratch copy of `baseRef`. If the exit code and the output are the same (durations, colours and the folder aside), and the output points into a file of `baseRef`, the result gets `predates: true` and an open `low` issue with source `run-validation <kind>`. Such a result stays `failed` but does not block completion; the final report must name the issue. A crash, a missing tool, a timeout or any difference counts as an ordinary failure. Other kinds are never compared: a test run that fails twice the same way may have tested nothing.
- **Verifier runs (ADR-0023):** `fabwright-state verification <id> --file F` records a run, only in `integrating`, as `manifest.verification[]` and an artifact of kind `verification`. It checks the run id (`V1`, `V2`, … in order), the note path `evidence/V<n>.md`, that each outcome's `ref` names a task criterion marked `verified by verifier` (its text, or its label before the first colon) or a recorded design note's state (`D<n>: …`), and that evidence lies under `evidence/V<n>/` and exists. Each `not_observed` outcome opens a `high` issue with source `verifier V<n>`.
- **Verification gate:** a run is owed when `roles.verifier` is enabled and the plan has verifier criteria, or once any run was recorded. Only a run recorded after the workflow last entered `integrating` counts. While one is owed and missing, the latest is `blocked`, or a `not_observed` issue is open, `next` says `verify` and `transition completed` is refused. A blocked run, or `not_observed` issues accepted as `accepted_risk`, need `--user-approved`.
- **Issue status:** issues are created `open` (`fabwright-state issue`). `fabwright-state issue-status <id> <I> --status resolved|accepted_risk|escalated --resolution '…'` changes the status, and every status except `open` needs a resolution: the fixing task or file, or the user's decision.

## 5. Archive and follow-ups (ADR-0030)

### Archive

- `archive (ID… | --all) [--dry-run] [--user-approved]` moves a workflow's folder to `.fabwright/workflows/.archive/<id>/`. Only `completed` and `cancelled` workflows are archived (a `failed` one can still be resumed: cancel it first). A workflow with an `open` or `escalated` issue is refused unless `--user-approved`. One with an issue whose `followUp` names an active workflow is refused even then. `--all` skips the refused ones and says why; naming a refused ID exits `1`.
- `.archive` is not a workflow ID, so `list`, `resume-summary`, the hooks and the default workflow of `show` see only active workflows. `show ID`, `issues` and `list --archived` read archived ones too. Archived manifests and requests are guarded by the hooks like active ones.
- Artifact paths in an archived manifest keep their recorded form (`.fabwright/workflows/<id>/…`); `fabwright-state` resolves them under `.archive/<id>/`.
- `restore ID` moves it back. `new` never reuses an archived workflow's ID.
- `delete ID… --user-approved` removes the folders of completed, cancelled or archived workflows for good, under the same rules as `archive` with approval. Every ID is checked before any folder is removed.

### Follow-ups

- `new --follows WF:I1,I2` (repeatable) records `followsUp: [{ workflow, issues }]` in the new manifest and sets `issues[].followUp` to the new workflow's ID in the earlier one. Each issue must exist and be `open` or `escalated`, and not have a `followUp` naming another active workflow (a link to a finished workflow is stale and replaced). Nothing is written if a link is refused.
- `follows ID --drop WF:I…` takes issues back before completion: they leave `followsUp`, and their `followUp` is cleared.
- **Completion:** `transition completed` is refused while the final report does not name each `followsUp` workflow and issue. After the workflow is saved as completed, each linked issue that is still pending and not taken by another workflow becomes `resolved` with resolution `fixed in <id>`, and a line `I<n> resolved in <id> (<date>)` is appended to the earlier workflow's final report under `## Follow-up status` (marker `<!-- fabwright:follow-up-status -->`; later lines extend the section). This is the only write `fabwright-state` makes to another workflow. If the earlier workflow cannot be read, it prints a warning and the completion stands.
- **Cancellation:** `transition cancelled` clears `followUp` on the linked issues, which are open again.
- `issues [--all]` lists the `open` and `escalated` issues of every workflow, archived ones included, with the workflow fixing each; `--all` adds the others.

## 6. Delivery (ADR-0033)

`deliver ID` plans how a `completed` workflow becomes a branch, one commit, a push and a pull request, and changes nothing. `deliver ID --approve HASH` runs that plan after the user approved it, and refuses when the plan's hash changed since (`HEAD`, the current branch, the files to commit or their content, the message, the remote, the provider, the PR text).

- **Branch.** On the remote's default branch (`refs/remotes/<remote>/HEAD`; `main` and `master` when it is unknown), on a branch matching `delivery.protectedBranches`, or on a detached HEAD, it creates `delivery.branchName.withRef` or `.withoutRef`, lowercased. An existing local branch of that name is a problem, not a reuse. On any other branch it commits there, and the PR targets the default branch.
- **Files.** Changed paths (`git status`, every untracked file) that a task declared, in a report's `filesChanged` or by its `scope.files`. Paths in `preexisting` are left out, and listed when a task declared them. Undeclared changes are listed and left out unless named with `--include`. `security.protectedPaths` and `.fabwright/` are never staged. It stages with `git add -A -- <files>` and commits with `git commit --file <msg> -- <files>`, so anything else already staged stays staged and out of the commit. A failed commit (a pre-commit hook, no author) unstages the files again.
- **Message and PR text.** Subject `<ref>: <title>` (or the title), body the final report's Outcome and `Fabwright workflow: <id>`. The PR body takes the final report's Outcome, Requirements and acceptance, Validation, Observed in the running app, Review, When you open the PR, and Open issues and follow-ups sections; a report with other headings is used whole, without Request and the sections Fabwright appends. `--file` overrides `subject`, `body`, `title` and `prBody`; `--include` adds files. Both are kept in `delivery/input.json` for later calls; `--reset` forgets them.
- **Push.** `git push -u <remote> <branch>`. Never with force, and never to a protected branch.
- **Pull request.** `gh pr create --repo HOST/PATH --head B --title T --body-file F [--base B] [--draft]`, or `glab mr create --repo URL --source-branch B --title T --description-file F --push=false --yes [--target-branch B] [--draft]`. `delivery.pullRequest: auto` picks one from the remote's host after `auth status --hostname HOST` succeeds, and otherwise opens none and says why; an explicit provider that is missing or signed out is a problem in the plan. With gh, an open PR for the branch is recorded instead of opening another.
- **Record.** `delivery` in the manifest gets `branch`, `base`, `createdBranch`, `remote`, `ref`, then `commit`, `pushed` and `pullRequest` as each step succeeds, and `error` when one fails. A rerun plans only the steps left; after the commit it requires that branch checked out and still containing the commit, and never commits again. The final report gets a `## Delivery` section (marker `<!-- fabwright:delivery -->`), replaced on a rerun.
- **Guard.** The command guard never inspects `fabwright-state` commands (hooks.md), so this push is not denied. That is the exception ADR-0033 makes: only a plan the user approved, never with force, only to the planned branch. `security.allowGitPush` still governs any other push.

## 7. Resumability

A session can resume a workflow from `manifest.json` alone:

1. `status` + `blockedOn` say what is pending.
2. `tasks[]` with statuses, plus the latest report per task, give execution progress.
3. `review.history` gives the review position.
4. `artifacts` point to every document needed to rebuild context.

`running` tasks found on resume are treated as interrupted. Their files are inspected with `git status` and `git diff`, and they are re-run as a new attempt or marked `failed`, never assumed completed.
