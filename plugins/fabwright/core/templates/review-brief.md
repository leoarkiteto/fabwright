# Review brief: <code | architecture> review, attempt <n>

- Workflow: `<workflowId>` · Mode: <QUICK|STANDARD|FULL-SPEC> · Your agent name: `<agent>`
- Review kind: `<code|architecture>` · Review attempt: `<n>` · Architecture mode: <change review | plan review>
- Base commit for the diff: `<baseRef>` · Tasks under review: <T1, T2>
- See the change with `git diff <baseRef>` run as written from your working directory, which is the repository root (not `git -C <path>`).
- Implemented by (copy into `independence.implementedBy`): <agents from task assignments>

## Original request
Read `.fabwright/workflows/<workflowId>/request.md`: the request exactly as the user gave it. (Give this path; do not paste the request here.)

## Requirements and acceptance criteria
<Spec path plus the FR/NFR/AC/SC list; or the plan's inline requirements; or the QUICK task's acceptance criteria. Copy each `Unchanged (<case>): …` criterion in full, with the steps you ran, what happened before the change and what happened after it>

## Plan
<path to plan.md, plus a 3–5 line summary of the approach. Name what the user decided to leave out, or to do differently from the request, when you asked, or "nothing"; an approved plan that only says so is not that decision>

## Repository instructions
<paths of the `CLAUDE.md` and rules files that apply to the changed paths (the root and every folder above a changed file; Glob `**/CLAUDE.md`), with the lines about where logic, helpers, types and tests belong quoted. Also the paths of the project skills (`.claude/skills/<name>/SKILL.md`) given to the workers, or read by the orchestrator for a task it implemented; check the change against them. Write "none found" only if that Glob and the rules folder returned nothing that applies>

## Research notes
<paths in `manifest.artifacts.research` (`.fabwright/workflows/<id>/research/R<n>.md`), each with its topic and the dependency versions it covers; check the change against them. Or "none">

## Design notes
<paths in `manifest.artifacts.design` (`.fabwright/workflows/<id>/design/D<n>.md` and its images); check that the change implements the states, layout and texts they show with the mapped tokens and components. You cannot see the running app: judge the code, not pixels. Or "none">

## Change
- Files changed per worker reports: <list>
- New (untracked) files: <the list review-start printed>; read these, since they are not in `git diff`
- Existing tests changed: <the list review-start printed, each with the reason the worker or you give for it; or "none">
- Scopes: <task scope globs>

## Worker reports (claims to verify, not trust)
<per task: status, summary, tests reported, limitations, scope deviations>

## Validation already run by the orchestrator
<kind: command → result, run after the last code change or not; for e2e, also the `--artifact` evidence paths; for `regression` (red-check), the result, its summary and its log path. Or "none">

## Validation commands you may run
<configured commands, except `e2e`: reviewers never run end-to-end suites>

## Probes
<"available", or "not available: <reason>", as review-start printed>

## Previous review rounds
<prior required findings and how they were addressed, or "none">
