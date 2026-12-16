# Execution Procedure

Runs the task DAG while the workflow is `executing`. You, the orchestrator, schedule the tasks, brief the workers and record the results. The workers implement.

## Loop

Repeat until `fabwright-state next <id>` returns something other than `run_tasks` or `await_tasks`.

### 1. Ask what to run

`fabwright-state next <id>` returns:

| Result | What to do |
|---|---|
| `run_tasks` + task IDs | Start all of them **in parallel** (step 2). The scheduler has already checked that their file scopes do not overlap. |
| `retry_tasks` + task IDs | For each one, run `fabwright-state task <id> <T> --status pending`, then start it again as in step 2, with the failure feedback in the brief. |
| `review` | Go on to the review in the same turn: `transition <id> reviewing`, then `workflows/review`. |
| `integrate` | Go on to the playbook's integrate step in the same turn. |
| `replan` | Go to "Failures and replanning" below. |
| `await_tasks` | A task is still `running` from an interrupted session. See `resume` step 5. |

### 2. Start each task

For each task ID:

1. `fabwright-state start <id> <T>` routes the task's role and marks it running, in one call. It prints the agent name, the model alias and the effort level for the workflow's mode, or tells you to omit the model or the effort. A task that has run before (a retry, or rework after a review) gets one level more: pass what `start` prints, never the values of an earlier attempt.
2. Fill the worker brief template (`templates/worker-brief`, loaded with this procedure) for this task, using:
   - the manifest and `plan.md`;
   - the spec excerpts for `requirementRefs`;
   - the dependency results, taken from their reports in `.fabwright/workflows/<id>/reports/`;
   - the research notes the task relies on (`manifest.artifacts.research`), by path, with the answers it needs quoted;
   - the design notes and images the task relies on (`manifest.artifacts.design`), by path, with the parts it needs quoted;
   - the repository's own skills that apply to the task (`.claude/skills/<name>/SKILL.md`), by path: the ones its `CLAUDE.md` or rules name for the paths or the kind of work the task touches. A `CLAUDE.md` can sit in any folder: run one Glob for `**/CLAUDE.md` and read the ones at the root and in every folder on the way to the task's files (for `src/components/atoms/Badge/`, also `src/components/CLAUDE.md`), unless you already did. Only if they name no skill, run **one** Grep for `^description:` across `.claude/skills/*/SKILL.md` and pick by description. **Never Read a skill's body for a task you give to a worker, and never invoke a project skill with the Skill tool**: it would stay in your context for the rest of the workflow. Whoever writes the code reads the skills, so a task you implement yourself is different (see "When parallel is not worth it"). Workers cannot invoke skills; they read these files and follow them as conventions;
   - for a rework attempt, the review findings for this task;
   - for a task with `reopenedBy`, see "Reopened dependants" below.

   Quote requirements verbatim. Do not paste whole files into the brief: point to paths.

Then launch every worker in the batch **in a single message, as parallel Agent tool calls**:
- `subagent_type` is the agent from `start`;
- `model` is the alias from `start`. Omit it when `start` says so;
- `effort` is the level from `start`. Omit it when `start` says so;
- `prompt` is the filled brief;
- **never** set `isolation`, because worktree isolation is not supported in this version (ADR-0007).

**When parallel is not worth it.** If the batch is a single small task, or the remaining work is quicker to do than to brief, you may implement a task yourself. Record `--agent orchestrator`. Any review of that work must then come from a different agent. **You are then the one who reads the project skills:** find the ones that apply as in step 2, Read each `SKILL.md` (and the files it points to) before you write code, and follow it as you would `CLAUDE.md`. Read only the skills of that task, with Read and not the Skill tool. Skip a step that conflicts with this procedure or the task (a Figma call, a file outside `scope.files`, installing a dependency) and name it in the task's `--result`. Having to read several skills is a reason to give the task to a worker instead.

**Small fixes to a completed task.** Sometimes a later task, or your own check, finds a defect in a task a worker has already completed (for example, a failing test that points at two lines). You may fix it yourself, but only when all of these hold:
- the fix stays inside that task's `scope.files`;
- it corrects one specific, recorded problem (an issue, a failing test or an unmet criterion) and adds no new behaviour;
- it happens before the first review round. After a review, `fabwright-state start --orchestrator` refuses a task a worker implemented: its rework or polish goes back to the worker.

If a project skill covers what you are fixing (for example, a story or a test), Read that one first.

Record it as a new attempt of that task, never as an untracked edit. Run each command as its own call:
```bash
fabwright-state task <id> <T> --status pending
fabwright-state start <id> <T> --orchestrator
fabwright-state task <id> <T> --status completed --result '<what you fixed, and the issue ID>'
```
The task's `implementedBy` then lists both the worker and `orchestrator`, and the review checks independence against both. Reopening the task also reopens its completed dependants (see below), so they run again after your fix. Anything larger, or anything outside the scope, goes back to the worker as a retry with the failure in the brief.

### 3. Collect each result

When a worker returns:

1. **Extract the report.** Take the last fenced `json` block of its reply. Write it, **unchanged**, to `.fabwright/workflows/<id>/inbox/<T>-report.json`. You may fix JSON syntax, but never the claims.
2. **Submit it.** `fabwright-state report <id> <T> --file .fabwright/workflows/<id>/inbox/<T>-report.json`
   - With `hooks.reportValidation` on, a hook has already sent the worker back once to fix a report the CLI would reject, so a rejection here means the worker could not fix it.
   - If it is rejected (schema, attempt mismatch, or an undeclared file outside scope), treat the attempt as failed: `fabwright-state task <id> <T> --status failed --result "invalid report: <reason>"`, and include the rejection in the next attempt's brief.
3. **Cross-check against git.** Run `git status --porcelain`. Every changed or new path inside the task's scope should appear in its report's `filesChanged`. A changed file that no running task's scope covers is an **undeclared change**. Record it with `fabwright-state issue <id> --severity high --source "orchestrator: git cross-check" --description "…" --task <T>`. Do not silently revert it; tell the user.
4. **Record the outcome:**

   | Report status | Command |
   |---|---|
   | `completed` | `fabwright-state task <id> <T> --status completed --result "<summary>"` |
   | `partial` or `failed` | `fabwright-state task <id> <T> --status failed --result "<summary>"` |
   | `blocked` | `fabwright-state task <id> <T> --status blocked --blocked-reason "<blockedReason>"`. If the reason is a decision only the user can make, ask them (`block --kind user_input`). |

   When the user resolves a blocked task (grants a permission, makes the decision, fixes the environment), set it back with `fabwright-state task <id> <T> --status pending` and dispatch it **to its worker** again, with the user's answer in the brief. Do not run the blocked task's commands yourself: you would act outside its brief and its report.

5. **Retry.** A failed task with failures left comes back from `next` as `retry_tasks`. The next brief must say what went wrong.

### Reopened dependants

Setting a completed task back to `pending` (rework or a small fix) also sets its completed transitive dependants to `pending`, with `reopenedBy` naming that task. Their earlier work was built on, or tested against, output that is about to change. The CLI refuses to reopen a task while one of its dependants is `running`: record that dependant's result first.

A reopened dependant runs as a new attempt of its own task, once the reopened task completes again. Dispatch it to its own role, never mark it completed without running it. In "Previous attempt feedback" of its brief, write:
- that `<reopenedBy>` changed after this task completed, and what changed: the new result and `filesChanged` from its latest report;
- the instruction to check its own work against that change and update only what the change requires. If nothing needs to change, it re-runs its checks and reports `completed` with no files changed.

## Failures and replanning

When `next` says `replan` (a task failed permanently or a task is blocked):

1. `fabwright-state transition <id> replanning --reason "<T> failed <n> times: <cause>"`. Tasks blocked by a failed dependency are already marked.
2. Decide on the fix: change the approach, split the failing task, add a missing prerequisite, or ask the user.
3. Write the revised DAG and submit it with `fabwright-state tasks <id> --file …`. Keep completed tasks as they are. Mark redefined tasks `pending`.
4. If the scope, requirements or approach changed, get the user's approval. Then `transition planning` (STANDARD/FULL-SPEC, to re-approve) or straight to `executing` (for small corrections). If the work now needs FULL-SPEC, tell the user, then `transition <id> discovering --mode full_spec --reason "escalated: <why>"` and continue with `fabwright-state guide workflows/full-spec` from step 2: the CLI refuses `planning` and `executing` until discovery and specification are done.

**Never silently drop a failing task or weaken its acceptance criteria.** Any reduction of scope needs the user's explicit approval, and is recorded as an issue with status `accepted_risk`.
