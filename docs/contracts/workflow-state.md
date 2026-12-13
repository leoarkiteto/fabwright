# Contract: Workflow State and Artifacts

Schema: `plugins/fabwright/core/schemas/manifest.schema.json` (with `task.schema.json`, `classification.schema.json`).
Enforcement: schema validation in `lib/schema.mjs`; transition rules in `lib/state.mjs` (Phase 3).

## 1. Layout in the target repository

```
.fabwright/
├── config.json                  # optional; see configuration.md
├── install.json                 # install receipt; see installation.md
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
        ├── evidence/V<n>.md                   # verifier notes; V<n>/ holds snapshots and screenshots
        ├── validation/<kind>-<n>.log          # full output of a run-validation command
        └── final-report.md
```

Durable domain knowledge (`GLOSSARY.md`, `docs/adr/`) follows the repository's conventions and is only *referenced* from `manifest.artifacts`, never copied into `.fabwright/`.

Rules:

- `manifest.json` is the only state that skills and hooks read. Markdown artifacts are for humans and reviewers.
- Every write goes through `fabwright-state` (plugin `bin/`, on the Bash tool's `PATH`), which validates before it writes, stamps `updatedAt`, and writes atomically. Run `fabwright-state help` for commands. Exit codes: `0` ok, `1` rejected by a rule (message explains why), `2` usage error.
- There is no file locking. Only the orchestrator (main thread) writes manifests; workers return reports in their reply and never call `fabwright-state`.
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

### The final report must be current

Recording the `finalReport` artifact also records `reportBasis`: each issue's status and the number of validation results and verifier runs at that moment. `transition completed` is refused when:

- anything in that basis changed since (an issue added or its status changed, a new validation result, a new verifier run): the report was written before the last decision, so it is rewritten and recorded again. `next` says so too;
- the report file is missing;
- the report does not mention an unresolved issue (`open`, `accepted_risk` or `escalated`) by its ID.

The header and the tables stay the model's text; these checks catch a report written before a refused completion (for example "Status: COMPLETED" while a failing build waits for the user).

## 3. Task DAG

- `tasks[].dependsOn` must reference existing task IDs, and the graph must be acyclic (validated on every write).
- A task is **ready** when it is `pending` and every dependency is `completed`.
- Two ready tasks may run in parallel only when `execution.parallel` is true and their `scope.files` globs do not overlap (`globsMayOverlap`, which is conservative). Otherwise they run sequentially (ADR-0007).
- `isolation: "worktree"` is rejected while `execution.worktreeIsolation` is `never`, which is the v0.1 default (ADR-0007).
- **Attempts vs. failures:** `attempts` counts every start and numbers the worker reports. `failures` counts attempts that ended `failed`. Only `failures` is bounded by `execution.maxTaskAttempts`, so review rework (completed → pending) never exhausts a task.
- **Reopening propagation:** setting a `completed` task back to `pending` (review rework, or the orchestrator's small fix) also sets every `completed` transitive dependant to `pending`, with `reopenedBy` naming the reopened task. They run again, as new attempts, after it completes. Reopening is refused while a dependant is `running`. `reopenedBy` is cleared when the dependant completes.
- **Failure propagation:** when a task's `failures` reach `execution.maxTaskAttempts`, every transitive dependant becomes `blocked`, with `blockedReason` naming the failed task. The workflow moves to `replanning`.
- Integration checkpoints are explicit tasks (role `qa-worker`, or the orchestrator itself) that depend on the tasks they integrate.

## 4. Review accounting

- `review.attempts` counts review rounds, not individual reports. Code and architecture review in the same round share one attempt number.
- `review.maxIterations` is copied from config when the workflow is created, so changing config later does not change a running workflow.
- When `attempts == maxIterations` and the latest outcome is still `NEEDS_CHANGES`, the workflow does not start another round. It sets `blockedOn.kind = "escalation"`, records the open findings as `issues[]` with status `escalated`, and asks the user to decide (accept risk, replan, or stop).
- **Polish (ADR-0024):** `fabwright-state review` stores in the round's history entry, as `polish`, the non-required findings that `review.fixNonRequired` selects. When all required reviews approved and there are any, the decision is `polish`, and `reviewing → executing` is allowed without a `NEEDS_CHANGES`. That transition sets `review.polishedRound`, so it happens once per workflow. After that, or when `attempts == maxIterations`, the decision is `integrate`. `integrating` is never refused because of these findings.
- **Accepting risk:** `transition integrating --user-approved` waives the review-approval guard, but never the guard on all tasks being completed. The reason must name the accepted findings.
- **Running validation (ADR-0026):** `fabwright-state new` copies the configured `validation.commands` into `validationCommands`. `run-validation <id> (--set preReview|final | --kinds …)` runs only those (a workflow created before ADR-0026 records the current ones on first use), refuses when the config's commands differ unless `--user-approved` (which adopts them), and refuses a command the andon command guard would deny. Each result records `treeHash` (HEAD, the diff against it and the untracked files, outside `.fabwright/`), `durationMs` and `log` (the full output, `validation/<kind>-<n>.log`). A kind whose latest result passed with the same command and the same `treeHash` is not run again. A command that changed the tree while running gets no `treeHash`. `--set final` runs the kinds before the verifier while a verifier run is owed (ADR-0023, amendment). Results recorded by hand with `validation` are kept as before.
- **Red check (ADR-0027):** `red-check <id> --tests F,F` runs the recorded `test` command, followed by the quoted test files, twice in a scratch copy of `baseRef` built with `git archive` outside the checkout: with every change of the workflow (must pass), then with every changed file except the tests back at `baseRef` (must fail). Dependency folders (`node_modules`, `.venv`, `venv`) of the root and of tracked packages are symlinked; untracked and protected files are not copied. It records a `regression` result: `passed`, `failed` (passes or hangs without the fix; it blocks completion like any failing check) or `not_run` (the control run failed, so the copy cannot run the tests). The full output of both runs goes to `validation/regression-<n>.log`. Nothing in the checkout, its index or `.git` is written.
- **Validation evidence:** a `passed` or `failed` validation result may carry `artifacts`, the repository-relative files or folders the command wrote (an e2e report, traces). `fabwright-state validation --artifact` checks that each exists and is not a protected path; Fabwright records them and never reads, copies or commits them.
- **Completing with a pre-existing failure:** `transition completed` is refused while the latest result of any validation command is `failed`. It is allowed only with `--user-approved` **and** at least one issue with status `accepted_risk`, which records the failure the user accepted.
- **Verifier runs (ADR-0023):** `fabwright-state verification <id> --file F` records a run, only in `integrating`, as `manifest.verification[]` and an artifact of kind `verification`. It checks the run id (`V1`, `V2`, … in order), the note path `evidence/V<n>.md`, that each outcome's `ref` names a task criterion marked `verified by verifier` (its text, or its label before the first colon) or a recorded design note's state (`D<n>: …`), and that evidence lies under `evidence/V<n>/` and exists. Each `not_observed` outcome opens a `high` issue with source `verifier V<n>`.
- **Verification gate:** a run is owed when `roles.verifier` is enabled and the plan has verifier criteria, or once any run was recorded. Only a run recorded after the workflow last entered `integrating` counts. While one is owed and missing, the latest is `blocked`, or a `not_observed` issue is open, `next` says `verify` and `transition completed` is refused. A blocked run, or `not_observed` issues accepted as `accepted_risk`, need `--user-approved`.
- **Issue status:** issues are created `open` (`fabwright-state issue`). `fabwright-state issue-status <id> <I> --status resolved|accepted_risk|escalated --resolution '…'` changes the status, and every status except `open` needs a resolution: the fixing task or file, or the user's decision.

## 5. Resumability

A session can resume a workflow from `manifest.json` alone:

1. `status` + `blockedOn` say what is pending.
2. `tasks[]` with statuses, plus the latest report per task, give execution progress.
3. `review.history` gives the review position.
4. `artifacts` point to every document needed to rebuild context.

`running` tasks found on resume are treated as interrupted. Their files are inspected with `git status` and `git diff`, and they are re-run as a new attempt or marked `failed`, never assumed completed.
