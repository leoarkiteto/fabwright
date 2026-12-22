# FULL-SPEC Workflow

For complex, architectural, cross-domain or uncertain work. Discovery comes before specification, specification before planning, and planning before any implementation.

Stages: `classifying → discovering → specifying → planning → executing ⇄ reviewing → integrating → completed`

**Do not modify product code before the plan is approved.** Discovery may write domain docs (`GLOSSARY.md`, ADRs), and nothing else.

## 1. Repository discovery (before talking to the user)

Inspect the repository for everything the request touches: modules, data models, existing behaviour, tests, `CLAUDE.md` and rules, project skills in `.claude/skills/` (names and descriptions only, never their bodies), `GLOSSARY.md` / `GLOSSARY-MAP.md`, `docs/adr/`, `.specify/`. For a wide sweep you may delegate to the `Explore` agent. Collect facts with file references.

## 2. Discovery (`discovering`)

`fabwright-state transition <id> discovering --reason "classified full_spec: ..."`

Follow `fabwright-state guide workflows/discovery`. It covers detecting `/grill-with-docs`, writing the brief, pausing for the user to invoke it, the native fallback and the completion criteria. Leave this stage only once `providers.discovery.status` is `completed`, and only after `discovery-summary.md` is written and has no blocking open questions.

## 3. Specification (`specifying`)

`fabwright-state transition <id> specifying --reason "discovery completed via <provider>"`

Follow `fabwright-state guide workflows/specification`. Choose a provider (Spec Kit or local), produce the spec, and run the completeness check. Show the user the spec summary (FR, AC, scope) and the spec's `## Diagrams` section, if it has one, and get their approval (`block --kind user_approval`).

## 4. Planning (`planning`)

`fabwright-state transition <id> planning --reason "spec approved by user"`

- If the approach depends on an external framework or library whose current documentation matters, research it first: `fabwright-state guide workflows/research`.
- If the request cites a Figma link or an image of the UI, read it first: `fabwright-state guide workflows/design`.
- Load `fabwright-state guide templates/plan workflows/decomposition workflows/review` in one call. Write `plan.md` from the template. With Spec Kit, extend the `plan.md` you started in specification and keep its supplements and mapping sections. Define interfaces and contracts **before** the tasks that use them, so that parallel tasks have a stable contract.
- Decompose the plan (`workflows/decomposition`). Every `FR` must be referenced by at least one task.
- **Plan review:** follow "Plan review" in `workflows/review` (`fabwright-state plan-review`). Resolve required findings before asking for approval.
- Get the user's approval of the plan, showing its `## Diagrams` section if it has one, and asking a numbered question for each place where the plan would leave the request's behaviour broken, or differs from an explicit decision in the request (`workflows/decomposition`, "The same behaviour elsewhere", "A case left out is checked, not predicted" and "The request's own decisions stand") (if it has verifier criteria, ask in the same message for what they need: the URL when `verification.baseUrl` is not set, and how the verifier's browser gets a session for a signed-in page; `workflows/verification`, "No `baseUrl` yet" and "Signed-in pages"), then `transition executing --reason "plan approved by user"`.

## 5. Execute

Follow `fabwright-state guide workflows/execution templates/worker-brief`.

## 6. Review

Follow `workflows/review` (loaded with the plan), with `fabwright-state guide templates/review-brief`. Code review and architecture review are both required in FULL-SPEC.

## 7. Integrate and validate against the spec

- Load `fabwright-state guide workflows/finish templates/final-report` (one call) and follow it: `transition integrating`, final validation, the verifier when `next` says `verify`, failures that predate the workflow, issues fixed during it, the final report and `transition completed`.
- In addition, walk every `FR`, `NFR`, `AC` and `SC` in the spec and mark it met, partial or not_met, with evidence, in the final report. Unmet items become issues and need the user's decision.

