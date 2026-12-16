---
status: accepted
---
# Raise a task's effort one level when it runs again

ADR-0017 routes effort by role kind and workflow mode. A task that fails, or that a review sends back, ran again at the same level. Its second attempt had more information (the failure, the review findings), but no more effort than the first.

Running every task at a lower level and retrying only the failures at a higher one costs less than running every task at the higher level. The first attempt is cheap, and only the tasks that need more effort get it. The Factory already has the retry loop for this (`execution.maxTaskAttempts`, review rework), so the level of a task's second attempt is the only thing to change.

## Decision

- `resolveEffort(config, role, mode, { priorAttempts })` raises the mode's level one step when `priorAttempts > 0`: `low` → `medium` → `high` → `xhigh` → `max`.
- **Once.** Later attempts stay one step above the mode's level. With up to five attempts, a step per attempt would reach `max` on routine tasks.
- **Only tasks.** `factory-state route <role> <id> --task <T>` reads `priorAttempts` from the task's `attempts`. Researchers and reviewers have no tasks, so they keep the mode's level. Retries after a failure and rework after a review both count, because both start the task again (`pending` → `running`).
- `null` stays `null` (the agent's frontmatter applies); `max` stays `max`.
- `execution.raiseEffortOnRetry: false` turns it off. The default is `true`.
- `route` returns `baseEffort` (the mode's level) next to `effort`, and the manifest records the level passed in `assignment.effort`, so a raised attempt can be told apart.

## Consequences

- A retried task costs more than its first attempt. It is still cheaper than running every first attempt at the higher level, as long as most tasks pass the first time.
- This makes lower per-mode levels safer to choose: a task that the lower level cannot finish gets the higher one on its next attempt. Whether a lower default holds is measured with `scripts/effort-sweep.mjs`, not assumed.
- `CLAUDE_CODE_EFFORT_LEVEL` and an organization's effort cap still take precedence (ADR-0017).

## Considered Options

- Raise one level per attempt. Rejected: it reaches `max` on routine tasks when `maxTaskAttempts` is high.
- Raise reviewers on a second review round. Rejected for now: a second round reviews a smaller change, and a reviewer raised to find more issues can keep a workflow in rework.

## Amendment (2026-12-16): a reopened dependant is not raised

The decision raised every task with `attempts > 0`. That includes a dependant that ADR-0019 reopens because a task it depends on changed: it has not failed and no review asked it for changes, so it has no more information to use the higher level on. In a STANDARD workflow on a real project, a polish added one test to T1, and T2, which depended on T1, ran again at `high` instead of `medium`. It checked the route against T1's change, ran its tests and changed no file. One workflow; the cost difference was not measured.

- **Reopened dependants keep the mode's level.** Reopening a task sets `recheck: true` on each completed dependant it reopens, next to `reopenedBy`. `resolveEffort` does not raise a task with `recheck`, and `route` and `start` say so ("not raised: attempt 2 re-checks the task after T1 changed").
- **A task sent back on purpose is raised as before.** `recheck` is cleared when the task completes or fails, and when the task itself is set to `pending`, even if it already was. So a dependant that a review also sends back for its own findings, and a re-check that fails and is retried, both get the higher level, whatever order the orchestrator reopens tasks in. `reopenedBy` stays until the task completes, so the retry's brief still says what changed.

Consequences: a re-check that needs the higher level does not get it on that run; if it fails, its retry is raised. Rejected: clearing `reopenedBy` instead of adding a field (the retry's brief would lose what changed), and deciding from `failures > 0 || !reopenedBy` (a dependant the review also sent back would stay at the base level when the orchestrator reopened its dependency first, and a task that failed once long ago would be raised on every re-check).
