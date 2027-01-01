# QUICK Workflow

For small, isolated changes. **Minimal ceremony:** no spec, no plan document, and no delegation unless review is required.

Stages: `classifying → executing → [reviewing] → integrating → completed`

## 1. Focused analysis (still `classifying`)

- Read only what the change needs: the target code, its direct callers, and its tests.
- **Look for the same behaviour elsewhere, before you define the task.** When the target is shared (an exported function, a method of an interface, a type other code wraps or extends), search for the other places the request's behaviour passes through: other implementations of the same method, wrappers that forward to it or keep a copy of its state, other branches or platforms. Fixing one and leaving a wrapper that defeats the fix does not meet the request. Add each place that still has the bug, or defeats the change, to the scope, with an acceptance criterion that names it; to leave one out, ask the user first. If a case you leave out runs through code you change, give the task the criterion `Unchanged (<short name of the case>): <what it does today>, verified by <test or check>` and run it the way a user would, with the same steps before and after the change: quote the exact result in backticks, never what you expect. If you see that the change alters it for the worse, fix that too, or show the user the result before and after and ask before you go on. If it cannot be run here, write `verified by reading: <why>`; it is then `not_verifiable` in the final report. For the others, say in the final report why they need no change. Then check the classification: if `regressionRisk` was scored 0 and the code turned out to be shared, or the places span more components, classify again with that evidence.
- If the change hinges on an external API whose current documentation matters and the repository has no working example of it, you may dispatch one short research brief (`fabwright-state guide workflows/research`). These are the only delegations QUICK allows before review, together with the design brief below.
- **A cited design always gets a design brief.** If the request cites a Figma link or the path of an image in the repository, dispatch one short design brief (`fabwright-state guide workflows/design`) before you define the task, even if the image looks simple enough to read yourself. Do not read the design yourself and code from it (unless `route design-worker` says the role is disabled: then follow `workflows/design` step 1): the note maps it onto the theme's tokens and lists its gaps, and you write no UI code until the note's gaps are resolved. Never estimate a colour, size or spacing from an image: a value the theme lacks is a gap.
- **A design note's gaps stop QUICK too.** Before you define the task, resolve the note as `workflows/design` step 8 says. A conflict between the design and the request, or a missing state that changes behaviour, goes to the user. Ask in **one** numbered round, each question with your recommended answer, and wait (`block --kind user_input`). Do not pick an answer yourself and list it afterwards as an assumption: by then the code is written. Token mismatches (≈ and ❌) need no question: map them as step 8 says, and put the choice in the task's acceptance criteria.
- **Read the project skills that apply, before you define the task.** You write the code in QUICK, so no worker reads them for you, and a skill can require files that belong in the scope (a story or a test next to a component). Take the ones in `.claude/skills/` that `CLAUDE.md` or the rules name for the files you will change or the kind of work; a `CLAUDE.md` can sit in any folder, so run one Glob for `**/CLAUDE.md` and read the ones at the root and in every folder on the way to those files, unless you already did. Only if they name no skill, run **one** Grep for `^description:` across `.claude/skills/*/SKILL.md` and pick by description. Read each `SKILL.md` you picked (and the files it points to) with Read, not the Skill tool, and follow it as you would `CLAUDE.md`. Skip a step that conflicts with this procedure or the task (a Figma call, unrelated files, installing a dependency) and say so in the final report. If no skill applies, or the repository has none, go on.
- If the change turns out to be bigger than QUICK (more components, architectural impact, behaviour decisions needed), stop. Re-classify with the new evidence (`fabwright-state classify`), or tell the user and escalate (see "Escalation" below).

## 2. Define the single task

Write `.fabwright/workflows/<id>/inbox/tasks.json`:

```json
[{ "id": "T1", "title": "<imperative, ≤ 80 chars>", "role": "<closest worker role, e.g. backend-worker>",
   "dependsOn": [], "status": "pending",
   "scope": { "files": ["<paths or globs you will modify: **, * and ? only; brackets are literal, so app/[slug]/page.tsx is written as it is>"] },
   "acceptanceCriteria": ["<observable outcome 1>", "..."] }]
```

In an unattended run, `transition executing` may be refused because the user must approve (ADR-0042): `block --kind user_approval` with what you intend to change, and end your turn.

If the classification recorded `securityAreas`, add one criterion `Security (<area>): …` per area (the rubric, "Security areas").

If `validation.commands.e2e` is configured and the change creates or changes a page or a user flow, add a criterion verified by an e2e test written in this task, as `workflows/decomposition` says ("UI changes get an e2e criterion").

For what no test can check on a web page, you may add criteria `verified by verifier`, under the conditions in `workflows/verification` ("When the plan uses it").

Then run each of these as a separate command:

```bash
fabwright-state tasks <id> --file .fabwright/workflows/<id>/inbox/tasks.json
fabwright-state transition <id> executing --reason "quick task defined: <title>"
fabwright-state start <id> T1 --orchestrator
```

## 3. Implement (main thread, no delegation)

- Make the change, following the project skills you read in step 1 and **Working on code** in the operating rules: Write/Edit for files, the project's own targets and scripts for builds. Stay inside `scope.files`. If you must touch another file, update the scope through `replanning`, or note it in the final report as a scope deviation.
- Add or adjust tests when behaviour changes and the repository has tests for that area.

## 4. Validate

- Run the configured checks with `fabwright-state run-validation <id> --set preReview` (one call; see "Validation commands" in the operating rules). For unconfigured kinds, you may run an obvious, safe, read-only test command yourself (for example `npm test` when `package.json` defines it), and record it:
  `fabwright-state validation <id> --kind test --command "<cmd>" --status passed|failed --exit <code> --summary "<one line>"`
- If tests fail because of your change, fix and re-run. If they fail for unrelated, pre-existing reasons, record that in `--summary` and the final report. Do not "fix" unrelated tests.
- `fabwright-state task <id> T1 --status completed --result "<one line>"`

## 5. Review (only if required)

`fabwright-state next <id>` says `review` or `integrate`.

- **`review`** (the classification flagged risk, or the change touches shared code: `regressionRisk` 1 or more): run `fabwright-state transition <id> reviewing --reason "..."`, then follow `fabwright-state guide workflows/review`. You implemented the change, so the review must go to `fabwright:code-reviewer`. If that agent cannot be used (for example, a denied permission), stop and tell the user. Do not review your own work and call it independent. In the brief, under *Requirements and acceptance criteria*, list the other places you found in step 1 and what you decided for each, so that the reviewer checks the list instead of trusting it.
- **`integrate`**: skip to step 6.

## 6. Integrate and finish

Follow `workflows/finish`, which you loaded with this playbook (if not: `fabwright-state guide workflows/finish`).

## Escalation

If QUICK proves insufficient after execution started:

```bash
fabwright-state transition <id> replanning --reason "<what was discovered>"
fabwright-state transition <id> planning --mode standard --reason "escalated: <why>"
```

Then continue with `fabwright-state guide workflows/standard` from step 2. Tell the user first.
