---
status: accepted
---
# Archive finished workflows, and link follow-ups to the issues they fix

Each workflow keeps its folder in `.fabwright/workflows/` (ADR-0008), and nothing removed them. In a repository used for months, finished workflows crowd `list`, `/fabwright:status` and `loadAll`, which every hook reads.

A completed workflow can end with open issues and a ready-to-paste follow-up request (`/fabwright:start Fix issues I1, I2 from workflow <id>: …`). The new workflow knew of the earlier one only through that text. When it fixed the issues, the earlier manifest still said `open`, and its final report still listed them. To learn whether a follow-up had been fixed, the user read the earlier report and then searched the other workflows by hand.

## Decision

- **Archive by moving, inside the ignored folder.** `fabwright-state archive` moves a workflow's folder, unchanged, to `.fabwright/workflows/.archive/<id>/`. `.archive` is not a workflow ID, so `listWorkflowIds`, and everything built on it (hooks, `resume-summary`, the default workflow), never look inside: the path the hooks take in every session gets no slower. The default `.gitignore` block already covers the folder, so `init` does not change. `restore` moves it back. `delete --user-approved` removes it for good; the skill asks for that confirmation separately.
- **Only finished, settled workflows.** `completed` and `cancelled` can be archived; `failed` can still be resumed, so it is cancelled first. A workflow with an unresolved issue needs `--user-approved`, so follow-ups are not archived out of sight by accident. One whose issue another active workflow is fixing is refused even then, so that workflow finds it where the user expects it.
- **Follow-ups are links in the manifests, made deterministically.** `new --follows <workflow>:I1,I2` records `followsUp` in the new manifest and `followUp` on each earlier issue, after checking that the issues exist, are unresolved and are not taken by another active workflow. The final report template puts `--follows` in the request it suggests, and the start skill passes it through.
- **Completion resolves the earlier issues.** `transition completed` requires the final report to name the linked issues. Then `fabwright-state` sets them to `resolved` ("fixed in <id>") in the earlier manifest, archived or not, and appends a line under `## Follow-up status` at the end of its final report. The earlier report is otherwise left as it was written. Cancelling the follow-up clears the links. An issue the follow-up did not fix is taken back with `follows --drop` before completion.
- **One view of what is still open.** `fabwright-state issues` lists the unresolved issues of every workflow, archived ones included, with the workflow fixing each. `/fabwright:status` shows it.

## Consequences

- `fabwright-state` now writes to a workflow other than the one named in the command, in two places: `new --follows` and the completion or cancellation of a follow-up. Both go through the same validated, atomic writes. The completion is saved first; a failure to update the earlier workflow is a warning, not a refusal, because the follow-up's own state is already correct.
- The earlier final report changes after its workflow completed. Only the appended section changes, and it says that Fabwright wrote it.
- A follow-up started without `--follows` (typed by hand, from an older report) is not linked. The start skill asks when the request names an earlier workflow's issues.
- Archived workflows still take disk space. Deleting is a separate, confirmed step.
- No configuration key: archiving runs when the user asks, never automatically.
