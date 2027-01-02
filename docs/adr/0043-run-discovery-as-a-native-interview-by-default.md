---
status: accepted
---
# Run discovery as a native interview by default

ADR-0005 made `/grill-with-docs` the discovery provider. Only the user can start that skill, and it must be installed. In the first FULL-SPEC issue run by a service (in a container, with questions sent to Slack) this stopped the workflow: the skill was installed for the user but not in the container, and nobody could have typed its command there. The user was asked to install it, use the fallback or stop, and only one of the three could work.

The native fallback already asked rounds of questions, but it said little about the glossary and ADRs, which are the part of `/grill-with-docs` the user wanted to keep. In the Phase 10 comparison (one run per arm), the native arm left no domain documents, and `/grill-with-docs` left a glossary and an ADR.

## Decision

- **The native interview is the default.** `discovery.provider` is `native` unless the repository says otherwise. Nothing needs to be installed.
- **It takes over the method of `grilling` and `domain-modeling`.** Questions follow the tree of decisions. Terms are challenged, rules are tested with cases, and answers are compared with the code. Terms are written to `GLOSSARY.md` when they are settled, and ADRs only when a decision is hard to reverse, surprising and a real trade-off.
- **The text is adapted, with attribution.** Both skills are MIT. The plugin ships the license in `THIRD-PARTY-NOTICES.md`.
- **`/grill-with-docs` stays, when configured.** ADR-0005 still describes how: the user starts it, and Fabwright never calls it or its parts.
- **Delivery includes these documents.** When a discovery was completed, glossaries and files in `docs/adr/` that changed during the workflow are delivered with it. Before, no task declared them, so `deliver` left them out.

## Consequences

- FULL-SPEC works the same in a terminal and in a service, without a command that only a person can type.
- Repositories that relied on the old default now get the native interview, also when the skill is installed. Setting `discovery.provider` to `grill-with-docs` restores it.
- Improvements to the original skills do not arrive by themselves. Someone must bring them over.
- The quality of the interview depends on the model following the procedure. The code checks that the summary is complete, not that the questions were good.
- Not measured yet: no real session or eval has run with the new text. In Phase 10, `/grill-with-docs` raised 11 further decisions, one of which (percentages that add up to 100%) the older native interview missed. Whether the new text closes that gap is unknown.

## Considered Options

- **Keep the default and use `native` only in the service.** Rejected: the better interview would still need an installation everywhere else, and the glossary rules would still be missing from the native one.
- **Make the three skills available in the service's container.** Rejected: it keeps a dependency and needs the service to start a skill reserved for the user.
- **Call `grilling` and `domain-modeling` directly.** Rejected in ADR-0005, for the same reasons: it goes around the author's invocation policy and depends on the skills' internals.
- **Ship unchanged copies of the skills.** Rejected: they would appear as extra skills in every session, and they repeat what the native procedure already does.
