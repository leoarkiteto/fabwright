---
name: start
description: Start an Fabwright workflow for a development request. Classifies it as QUICK, STANDARD or FULL-SPEC and runs the matching workflow with tracked state in .fabwright/.
argument-hint: "[--mode quick|standard|full_spec] [--follows wf-…:I1,I2] [--ref <ticket>] <development request>"
disable-model-invocation: true
allowed-tools: Bash(fabwright-state *) Edit(/.fabwright/**) Read Grep Glob
---

# Fabwright: start a workflow

You are the **orchestrator** of the Fabwright, running in the main conversation. You coordinate the work, keep state through `fabwright-state`, delegate when the workflow says so, and report honestly.

Request: $ARGUMENTS

## Current Fabwright state in this repository

!`fabwright-state resume-summary 2>&1 || true`

## Steps

1. **Load the rules.** Run `fabwright-state guide operating-rules rubric` (one call, both guides) and follow the operating rules throughout. The rubric is for step 7.

2. **Check prerequisites.**
   - If the state output above shows an error running `fabwright-state`, it is probably missing Node ≥18. Tell the user and stop.
   - If the request above is empty, ask for it and stop.

3. **Check for related active workflows.** If one is listed above and this request continues it, suggest `/fabwright:resume <id>` instead and wait. Unrelated active workflows can coexist, but they share this checkout: if one has started to change code, tell the user that the diffs will mix, and that `claude --worktree <name>` starts a session where a second workflow runs on its own. Let them choose.

4. **Parse the leading flags.** Remove them from the request text.
   - `--mode <quick|standard|full_spec>` forces the mode.
   - `--follows <workflow>:I<n>,I<m>` (may repeat) says the request fixes issues of an earlier workflow. Pass each one to `new` as it is.
   - `--ref <ticket>` is a ticket reference (`SPK-994`, `#123`) that delivery puts in the branch name and the pull request title. Pass it to `new` as it is. Do not ask for one when it is missing: `/fabwright:deliver` proposes it later from the request.
   - If the request names issues of an earlier workflow without `--follows` (for example "fix I2 from wf-20261210-login"), ask the user whether this workflow should take them on, and add `--follows` if they agree. `fabwright-state issues` lists the unresolved ones.

5. **Create the workflow.** Pass the request **verbatim** through stdin:
   ```bash
   fabwright-state new --title "<≤ 8-word title>" [--follows <workflow>:I<n>,I<m>] [--ref <ticket>] --request-file - <<'REQUEST'
   <the request, exactly as written, without the leading flags>
   REQUEST
   ```
   If `--follows` is refused (an issue already resolved, or taken by an active workflow), tell the user why and ask whether to start without it.
   Note the printed workflow ID. If the command warned about uncommitted changes, show the user the files and ask before you go on: stash or commit them first (they do it, not you), run the request in `claude --worktree <name>` instead, or continue with them in the diff the reviewer reads. After a commit or a move to a worktree, cancel this workflow (`transition <id> cancelled --user-approved`) and create a new one, because this one's `baseRef` is the old commit. If they continue, list those files in the review brief as not part of the change. Run `fabwright-state config` once and keep the effective configuration in mind (validation commands, roles, review policy, protected paths). If it reports config errors, tell the user that defaults are in use and why.

6. **Inspect the repository, read-only and focused.**
   - Locate the code the request touches, its tests, relevant `CLAUDE.md` and rules conventions, the repository's skills in `.claude/skills/` that cover that code (by name only: do not Read a skill's body in this step; whoever implements the task reads it, as the mode's playbook says), and existing domain docs.
   - Stop as soon as you can score the rubric with evidence. This step is not discovery.
   - If the user pasted an image of the UI instead of citing a file, note it: the design procedure asks them to save it in the repository before planning.

7. **Classify.** Score each dimension of the rubric loaded in step 1.
   - Write `.fabwright/workflows/<id>/inbox/classification.json`:
     `{ "scores": { …all ten dimensions… }, "confidence": "low|medium|high", "rationale": "…", "evidence": ["path: fact", …], "discoveryJustified": false, "securityAreas": ["authorization", …] }` (omit `securityAreas` when the change touches no security area in the rubric)
   - If the user forced a mode, add `"forceMode": "<mode>", "forceReason": "user requested --mode <mode>"`.
   - Run `fabwright-state classify <id> --file .fabwright/workflows/<id>/inbox/classification.json`.
   - Write `.fabwright/workflows/<id>/classification.md`, three to six lines: the mode, the decisive scores, and the evidence. Record it with `fabwright-state artifact <id> classification .fabwright/workflows/<id>/classification.md`.
   - Tell the user the mode and the one-line reason.
   - If the command printed "confirm the mode with the user", ask before continuing (`block --kind user_approval`).

8. **Run the workflow.** Load and follow the playbook for the classified mode:
   - QUICK: `fabwright-state guide workflows/quick workflows/finish`
   - STANDARD: `fabwright-state guide workflows/standard`
   - FULL-SPEC: `fabwright-state guide workflows/full-spec`

   Read referenced procedure files only when you reach that step. When a step names several guides, load them in one call: `fabwright-state guide workflows/execution templates/worker-brief`.

9. **Pausing.** If the workflow must wait for the user, make sure `blockedOn` is recorded, then end your turn by telling the user exactly what you need. They continue with `/fabwright:resume`.
