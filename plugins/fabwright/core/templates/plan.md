# Plan: <title>

Workflow: `<id>` · Mode: <STANDARD|FULL-SPEC> · Spec: <link, or "inline below" for STANDARD>

## Summary
<2–5 sentences: what will change and why. Link the original request.>

## Scope
- **In:** …
- **Out:** …
<A wrapper or sibling implementation that defeats the change is not "Out": it is in scope, or a question in the plan approval. See `workflows/decomposition`, "The same behaviour elsewhere". A case that is "Out" but runs through changed code gets an `Unchanged (<case>): …` criterion: write what it does today, not what you expect it to do.>

## Requirements (STANDARD: inline spec. FULL-SPEC: reference the spec instead.)
- **FR-1:** …
- **AC-1** (FR-1): Given … when … then …
<When the change involves state with a lifecycle (ref, cache, session flag): one AC per relevant transition, including the same entity coming back. See `workflows/decomposition`, "State with a lifecycle".>

## Approach
<The chosen design. Mention rejected alternatives only when the choice is not obvious. Name the shared types, constants and helpers the change introduces, and where they live according to the repository's instructions (`CLAUDE.md`), so tasks reuse them instead of writing them out again.>

## Components affected
- `path/or/module`: what changes

## Research (optional)
<Delete when no research was done. Otherwise one line per note: `research/R<n>.md`, the topic, the versions covered, and its status.>

## Technical decisions
| Decision | Rationale | ADR-worthy? |
|---|---|---|

## Interfaces and contracts
<APIs, types or schemas that other tasks depend on. These are defined first.>

## Diagrams (optional)
<Include this section when the change spans several components, or changes an interface between them, a state machine or a data model. Otherwise delete it. One to three fenced `mermaid` blocks, each showing only what changes, using only `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram` or `classDiagram`. Name nodes as in "Components affected" and "Interfaces and contracts". No styling (`style`, `classDef`, themes). Before recording the plan, check each diagram against those two sections and the task scopes, and fix or drop any diagram that disagrees with them. Keep the next line as written.>
Illustrative only: the text of this plan is the plan of record. If a diagram disagrees with it, the text wins and the diagram is fixed.

## Tasks
| ID | Title | Role | Depends on | Scope |
|---|---|---|---|---|

## Security requirements
<When the classification records `securityAreas`: one row per area, with the requirement, the task whose `Security (<area>)` criterion carries it, and how it is verified (test, the `security` validation command, or the file to check). Otherwise the single line "No security areas recorded.">
| Area | Requirement | Task | Verified by |
|---|---|---|---|

## Validation strategy
<Which configured commands run when; new tests required; how each AC is verified. If criteria are `verified by verifier`, list them and say that the app must be running at `verification.baseUrl` when the workflow reaches integrating. If `baseUrl` is not set, write the URL the user gave with the plan approval, or that they chose to go on without the verifier.>

## Risks
| Risk | Mitigation |
|---|---|
