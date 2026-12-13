# Spec: <title>

Workflow: `<id>` · Provider: local · Discovery: <provider used>, see discovery-summary.md

## Summary
<2–5 sentences: the problem, the outcome, and who benefits.>

## Scope
### In scope
- …
### Out of scope
- …

## Functional requirements
- **FR-1:** <one testable behaviour>

## Non-functional requirements
- **NFR-1:** <performance / security / accessibility / compatibility…>
<For each of the classification's `securityAreas`, one NFR written "**NFR-n** (security: <area>): …", covered by an AC. Its tasks carry it as a `Security (<area>)` criterion.>
<or the single line "None identified.">

## Acceptance criteria
- **AC-1** (FR-1): Given … when … then …
<Each AC references at least one FR/NFR in parentheses. Every FR is covered by at least one AC.>

## Edge cases
- <case>: <expected behaviour>

## Diagrams (optional)
<Include this section when a behaviour is easier to check as a picture: states and their transitions, a multi-step interaction, or a data model. Otherwise delete it. One to three fenced `mermaid` blocks, using only `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram` or `classDiagram`, without styling. Cite the FR/AC each one illustrates. Before recording the spec, check each diagram against the FR/AC it cites, and fix or drop any diagram that disagrees with them. Keep the next line as written.>
Illustrative only: the requirements and acceptance criteria above are the spec of record. If a diagram disagrees with them, the text wins and the diagram is fixed.

## Constraints and assumptions
- <constraint or assumption> (confirmed | assumed)

## Validation requirements
- AC-1: <unit / integration / e2e test, or a command, or a manual check>

## Open questions
- (non-blocking) <question>. Default: <chosen default>
<or "None">
