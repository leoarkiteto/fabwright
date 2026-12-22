---
status: accepted
---
# Check worker and reviewer reports when the subagent stops, once

Workers and reviewers end with a JSON report that the orchestrator hands to `factory-state report` or `factory-state review`. Until now a report the CLI rejected (an unknown key, a string where an object belongs, an undeclared file outside the scope, a wrong attempt number) failed the whole attempt. The orchestrator then had to brief a new subagent, which redid the task from a cold start. The phase probes show that most rejections are shape mistakes in the JSON, not bad work.

Claude Code's `SubagentStop` hook receives the subagent's `last_assistant_message` and `agent_type`. It can return `decision: "block"` with a `reason`, which keeps the subagent running and gives it the reason as its next instruction. The plugin now uses this (docs/contracts/hooks.md §6):

- **Same rules as the CLI.** The hook runs `checkWorkerReport` / `checkReviewReport` and, when the report names an active workflow, the task binding and independence checks, through the same functions as `factory-state`. It never rejects anything the CLI would accept. The CLI remains the authority and still checks every report.
- **One round.** With `stop_hook_active` set, the hook stays silent. A report that is still wrong reaches the orchestrator, which handles it as before. This removes the loop risk that kept stop hooks out of v0.1.
- **Routed by config, not by matcher.** The role is found from `agent_type` in `config.roles`, so custom agents routed to a role are covered, and researchers (who return notes) are not.
- **Opt-out.** `hooks.reportValidation`, on by default. Inert outside an active workflow, and fail-open like every other hook (ADR-0011).

## Considered Options

- Keep the CLI-only check. Rejected: it costs a full attempt, and counts against `execution.maxTaskAttempts`, for a mistake the subagent can fix in seconds with its context intact.
- Block until the report is valid. Rejected: an endless loop is possible, and Claude Code's continuation cap would end it anyway, with less clarity than the orchestrator's existing path.
- A `prompt` or `agent` hook that judges the report. Rejected: the check is deterministic, and ADR-0002 keeps deterministic logic in zero-dependency Node.

> Amended by ADR-0040: the hook also saves the reviewer's report, and an unknown command label is no longer an error.
