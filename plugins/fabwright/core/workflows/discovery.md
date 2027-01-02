# Discovery Procedure (FULL-SPEC, status `discovering`)

Discovery establishes **shared understanding**: domain, behaviour, vocabulary, constraints, decisions. It does not write the spec. Contract: `docs/contracts/discovery-provider.md` in the kit.

## 1. Choose the provider

Run `fabwright-state providers`. Use `discovery.provider` from config (default `native`) and the detection result. If the workflow already has a discovery in progress, go on with the provider it uses.

| Situation | Action |
|---|---|
| `native` configured (default) | §3. Do not mention `grill-with-docs` or offer to install it |
| `grill-with-docs` configured and available | §2 |
| `grill-with-docs` configured but **unavailable** (missing, or dependencies missing) | Record it first: `fabwright-state provider <id> discovery --requested grill-with-docs --status unavailable --note "<detection note>"`. Then apply `discovery.whenUnavailable` (below) |

Values of `whenUnavailable`:

- `ask` (default): tell the user what is missing and show the install commands from `providers`. Offer three options: install it and resume, use the native interview, or stop. Run `block --kind user_input` and wait.
- `native`: say that you are using the native interview instead, then go to §3.
- `stop`: `transition failed --reason "discovery provider unavailable"`.

## 2. `/grill-with-docs` (user-invoked)

This skill **cannot be invoked by you**: it sets `disable-model-invocation`. Only the user can start it.

1. Write `.fabwright/workflows/<id>/discovery-brief.md` from `fabwright-state guide templates/discovery-brief`. Use the repository facts you already gathered. Then `fabwright-state artifact <id> discoveryBrief .fabwright/workflows/<id>/discovery-brief.md`.
2. `fabwright-state provider <id> discovery --requested grill-with-docs --status pending`
3. `fabwright-state block <id> --kind discovery_session --detail "user to run <invocation> with the discovery brief"`
4. Tell the user exactly this, then **end your turn**:
   > Discovery is ready. Please run:
   > `<invocation from providers> @.fabwright/workflows/<id>/discovery-brief.md`
   > Answer its questions until it confirms we share an understanding. Then run `/fabwright:resume <id>`.
5. **Do not take part** in the grilling session: no extra questions, no writing the spec meanwhile.

When the user resumes:

6. Confirm the session actually happened. The user says so, **or** the conversation shows it. Then run `fabwright-state discovery-evidence <id>`.
7. **If there is no confirmation and no doc changes**, do not record grill-with-docs as used. Ask the user whether the session ran, or offer the native interview.
8. If discovery happened: `fabwright-state provider <id> discovery --used grill-with-docs --status completed --evidence "<user confirmed shared understanding; changed: …>"`. Then write the summary (§4).

## 3. Native interview

You run it yourself, in this conversation.

1. `fabwright-state provider <id> discovery --requested <configured> --used native --status in_progress --note "<why native>"`
2. Write the brief as in §2.1.
3. Load `fabwright-state guide workflows/domain-docs`, and read the glossary and the ADRs that touch this request. It says how to challenge terms, and what to record where.
4. Treat the request as a tree: each decision opens the decisions that depend on it. Interview the user in **rounds**:
   - Each round asks all the questions you can ask now: their prerequisites are settled, and their answers do not depend on another question in the same round.
   - Number every question, give your recommended answer, and word it so that "yes" accepts the recommendation.
   - Facts come from the repository: look them up yourself, and never ask the user for them. What the request already decides is settled too: do not ask it again.
   - Test the rules with concrete cases, above all where two of them meet (empty, repeated, at the limit, at the same time, someone without permission). When a case shows a gap, ask about it.
   - Compare what the user says with the code. If they disagree, show both and ask which is right.
   - Run `block --kind user_input` between rounds.
   - After each answer, record the terms and decisions it settled, then work out which questions it opened.
   - Continue until no decision is left open, then ask the user to confirm shared understanding. Show the decisions, and the terms and ADRs you recorded.
5. Run `fabwright-state discovery-evidence <id>`, then `fabwright-state provider <id> discovery --status completed --evidence "native interview, <n> rounds; user confirmed; docs: <changed docs, or none>"`

## 4. Discovery summary and completion

1. Write `.fabwright/workflows/<id>/discovery-summary.md` from `fabwright-state guide templates/discovery-summary`. Link glossary entries and ADRs; do not copy them.
2. `fabwright-state artifact <id> discoverySummary .fabwright/workflows/<id>/discovery-summary.md`. If ADRs were written, also `fabwright-state artifact <id> adrs <path>`, and `glossary` for the glossary file.
3. Run `fabwright-state discovery-check <id>`. If blocking open questions remain, resolve them with the user. Discovery is not complete until there are none.
4. `fabwright-state transition <id> specifying --reason "discovery completed via <provider>"`. The CLI re-runs the check.
