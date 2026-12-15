# QUICK Workflow

For small, isolated changes. **Minimal ceremony:** no spec, no plan document, and no delegation unless review is required.

Stages: `classifying → executing → [reviewing] → integrating → completed`

## 1. Focused analysis (still `classifying`)

- Read only what the change needs: the target code, its direct callers, and its tests.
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

- **`review`** (the classification flagged risk): run `fabwright-state transition <id> reviewing --reason "..."`, then follow `fabwright-state guide workflows/review`. You implemented the change, so the review must go to `fabwright:code-reviewer`. If that agent cannot be used (for example, a denied permission), stop and tell the user. Do not review your own work and call it independent.
- **`integrate`**: skip to step 6.

## 6. Integrate and finish

```bash
fabwright-state transition <id> integrating --reason "..."
```

- Run the final checks with `fabwright-state run-validation <id> --set final`, adding `--artifact <path>` for the evidence files an e2e suite writes (a report folder, for example). Kinds that already passed on the same working tree are not run again. When the verifier is owed, it runs the kinds that come before the verifier and says which wait; after the verifier, run the same command again. When you report a failed check, cite the evidence it lists (an e2e report folder) and the cause from its output.
- A criterion whose check is an e2e test is `met` only if the `e2e` result recorded after the last code change passed. If e2e is not configured or did not run, the criterion is `not_verifiable`, never `met` on the strength of unit tests.
- If `fabwright-state next <id>` says `verify`, follow `fabwright-state guide workflows/verification` before the final report. A criterion whose check is the verifier is `met` when the run observed it, with the evidence paths.
- **A failure that predates this workflow** (the failing test and the code it exercises are outside `git diff <baseRef>`) blocks completion until the user decides. Record it with `fabwright-state issue`, show the evidence, and offer two options:
  - **fix it here**: a scope extension the user approves. Add a task, re-validate, then `fabwright-state issue-status <id> I<n> --status resolved --resolution 'fixed in T<k>'`;
  - **accept it**: `fabwright-state issue-status <id> I<n> --status accepted_risk --resolution 'user accepted: <their words>'`, then complete with `--user-approved`. The CLI refuses completion with failing validation unless both are done.
- **A failure that comes only from the local environment** (a variable the command needs is set in an untracked env file this checkout lacks, or in CI only): say so plainly, with the evidence, for example "the build fails here because `NEXT_PUBLIC_API` is not set; CI sets a placeholder in `.github/workflows/ci.yml`". Never read `.env` files to find out. Offer, as options that cannot be misread:
  - **CI parity**: the user adds the CI's placeholder values to `validation.env.<kind>` in `.fabwright/config.json` (they edit it; you cannot during a workflow), then `run-validation … --user-approved` adopts and runs it;
  - **I added the env file**: run the kind again;
  - **accept it** as above. The final report then says "fails locally on the environment; passes with the CI's variables" when that was observed.
- Mark every issue this workflow fixed as `resolved` (`issue-status … --resolution '<task or file>'`), so the manifest matches the final report.
- **A follow-up** (`fabwright-state show <id>` prints `follows up: <workflow> I<n>, …`): check each of those issues against the change. Take back one this workflow did not fix with `fabwright-state follows <id> --drop <workflow>:I<n>`, and tell the user. Name the others in the final report as `<workflow> I<n>`. When this workflow completes, the CLI marks them `resolved` in the earlier workflow and adds a line to its final report; never change the earlier workflow yourself.
- Write `.fabwright/workflows/<id>/final-report.md` from `fabwright-state guide templates/final-report` only once every decision above is made: no failing validation waiting for the user, no open verifier question. Keep it short for QUICK.
- `fabwright-state artifact <id> finalReport .fabwright/workflows/<id>/final-report.md`
- `fabwright-state transition <id> completed --reason "<validation summary>"`. If it is refused, the report is out of date: after the decision, rewrite it and record the artifact again. The CLI refuses a report older than the last issue, validation or verifier change, or one that leaves out an unresolved issue ID.
- Give the user a 3–6 line summary: what changed, files, validation results, anything not verified.

## Escalation

If QUICK proves insufficient after execution started:

```bash
fabwright-state transition <id> replanning --reason "<what was discovered>"
fabwright-state transition <id> planning --mode standard --reason "escalated: <why>"
```

Then continue with `fabwright-state guide workflows/standard` from step 2. Tell the user first.
