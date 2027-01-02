# Contract: Discovery Provider

Applies to FULL-SPEC workflows. Decision records: ADR-0005, ADR-0043.

Discovery establishes **shared understanding**: domain context, existing behaviour, vocabulary, constraints, decisions and architectural context. It does **not** produce the formal specification; that is the specification provider's job (specification-provider.md).

## 1. When discovery begins

After classification selects `full_spec` **and** the orchestrator has inspected the repository and existing docs (status `discovering`). Discovery never starts before that inspection, because its brief must contain what the codebase already answers.

## 2. Inputs: `discovery-brief.md`

Written by Fabwright before handing over:

| Section | Content |
|---|---|
| Objective | The user's request, verbatim, plus a one-paragraph restatement |
| Already known from the repository | Facts found during inspection, with file references, so they are not asked again |
| Existing domain docs | Paths to `GLOSSARY.md` / `GLOSSARY-MAP.md`, `docs/adr/`, other relevant docs |
| Open questions | Behaviour or domain decisions the code cannot answer, grouped by dependency |
| Constraints and assumptions | Known technical, business or compliance limits |
| Out of scope (tentative) | To be confirmed or corrected during discovery |

## 3. Providers

### 3.1 `native` (default)

A procedure the orchestrator runs inline (`plugins/fabwright/core/workflows/discovery.md` §3 and `domain-docs.md`). It is not a separate skill, because it needs no separate entry point. Its method is adapted from `grilling` and `domain-modeling` (ADR-0043):

- Progressive rounds of numbered questions, each with a recommended answer, until no decision is open and the user confirms shared understanding.
- Facts are looked up in the repository, never asked of the user, and what the request already decides is not asked again.
- Rules are tested with concrete cases, and what the user says is compared with the code.
- Terms go to `GLOSSARY.md` when they are settled. A decision becomes an ADR only if it is hard to reverse, surprising without context and a real trade-off.
- The repository's own conventions win. If it has no glossary and no ADRs, the user is asked once before they are started.

It is recorded as `used: "native"`. After either provider, `deliver` includes the changed `GLOSSARY*.md` and `docs/adr/**`. The rules of the interview are instructions to the model. The code enforces only the summary's completeness and the recorded provider status.

### 3.2 `grill-with-docs` (when configured)

**Detection, in order.** The first hit wins and its path is recorded:

1. Project: `.claude/skills/grill-with-docs/SKILL.md`
2. User: `~/.claude/skills/grill-with-docs/SKILL.md` (skills.sh installs symlink here from `~/.agents/skills/`)
3. Plugin: an enabled `mattpocock-skills` plugin, invoked as `/mattpocock-skills:grill-with-docs`

Detection also checks that its dependency skills `grilling` and `domain-modeling` resolve in the same scope, and reports a partial install as unavailable.

**Invocation.** The skill declares `disable-model-invocation: true`, so the Fabwright **cannot** invoke it. The Fabwright:

1. Writes `discovery-brief.md`.
2. Sets `providers.discovery = { requested: "grill-with-docs", used: null, status: "pending" }` and `blockedOn = { kind: "discovery_session", ... }`.
3. Tells the user exactly what to type, for example `/grill-with-docs` followed by `@.fabwright/workflows/<id>/discovery-brief.md`. Hands control back.
   *To verify in Phase 5:* the skill has no `$ARGUMENTS` placeholder, so Claude Code appends `ARGUMENTS: <text>`. Whether an `@file` mention in that position attaches the brief must be confirmed. If it does not, the brief is already in the session context, because Fabwright wrote it in the same conversation.

**Running.** The grilling session is owned entirely by the skill: rounds of questions, the user's answers, inline `GLOSSARY.md` and ADR writes. Fabwright does not interleave its own questions.

**Completion criteria.** All must hold:

1. The skill reported that its design-tree frontier is empty, **and** the user confirmed shared understanding (the skill's own completion rule).
2. The user resumes the Fabwright (for example `/fabwright:resume`).
3. Fabwright has written `discovery-summary.md` (§4).
4. No item in the summary's *Blocking open questions* remains. Otherwise the workflow stays in `discovering`.

Fabwright then records `used: "grill-with-docs"`, `status: "completed"`, and an `evidence` string citing what changed (from `git diff --stat` on `GLOSSARY*.md` and `docs/adr/`). If nothing changed and the user did not confirm a session took place, Fabwright must not record `used: "grill-with-docs"`.

## 4. Output: `discovery-summary.md`

Written by Fabwright after any provider finishes. It is the **only** discovery input the specification stage consumes, alongside the referenced docs.

| Section | Content |
|---|---|
| Provider | Which provider ran, plus evidence |
| Decisions | Each decision with its rationale, linking ADRs where created |
| Vocabulary | Terms resolved or changed (links to `GLOSSARY.md` entries; no copies) |
| Behaviour | Agreed behaviour, including edge cases discussed |
| Constraints and assumptions | Final list |
| Scope | In / out, as agreed |
| Non-blocking open questions | Deferred to specification with a default |
| Blocking open questions | Must be empty to leave `discovering` |
| Docs changed | Paths created or modified during discovery |

## 5. Missing or unavailable provider

Applies when `grill-with-docs` is configured. Governed by `discovery.whenUnavailable`:

| Value | Behaviour |
|---|---|
| `ask` (default) | Explain what is missing, how to install it (`claude plugin install mattpocock-skills@claude-plugins-official`, or skills.sh), and offer: install and retry, use the native interview, or stop |
| `native` | Use the native interview and say so in the session and the final report |
| `stop` | Set `status: failed` with the reason |

In every case `providers.discovery.status = "unavailable"` is recorded before any fallback. The final report states which mechanism produced the discovery artifacts.

## 6. Extending

A new provider must define detection, invocation (model-invocable or user-invoked), completion criteria, and how its outputs map onto §4. Adding one requires a new enum value in `config.schema.json#/properties/discovery/properties/provider` and an adapter section in the discovery skill. Nothing in the workflow engine changes.
