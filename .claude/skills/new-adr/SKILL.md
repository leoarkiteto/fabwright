---
name: new-adr
description: Record an architectural decision for Fabwright as a numbered ADR in docs/adr/, or amend or supersede an existing one. Use when a design choice of this repository has been made, or when a change goes against an accepted ADR.
argument-hint: "[<the decision>]"
---

# Record an architectural decision

Arguments: $ARGUMENTS

An ADR says what was decided and why, for a reader who was not there. It records a decision the user made. If the decision is still open, help settle it first; do not write your own preference down as decided.

1. **Is it an ADR?** It needs all three: it is costly to reverse, a later reader would wonder why, and there were real alternatives. If one is missing, say so and suggest where it belongs instead: the contract, the guide, `CHANGELOG.md` or a code comment. Write it anyway if the user still wants it.

2. **Read the related ADRs.** Search `docs/adr/` for the subject and read what you find in full. Then choose:
   - **New ADR**: a new decision, also when it changes part of an older one.
   - **Amendment**: the decision stands and a detail changed. Add `## Amendment (<date>): <what>` at the end of the old ADR, and leave its original text alone.
   - **Superseded**: the new decision replaces the old one. Write a new ADR and set the old one's status to `superseded by ADR-NNNN`.

   When a new ADR changes part of an old one, add a note to the old one: `> Amended by ADR-NNNN: <what changed>.` under its text, or a section `## Amended by ADR-NNNN (<date>)` if it needs more than a line.

3. **Collect what is missing.** You need the problem, the decision, the alternatives with the reason each was rejected, and the known costs. Take them from the conversation and the code. Ask the user for what neither gives; never invent an alternative or a reason.

4. **Number it.** Use the highest number in `docs/adr/` plus one, after `git fetch`. Open pull requests can hold the same number: check `gh pr list --json number,title,files`. The file is `docs/adr/NNNN-<slug>.md`, with a slug that states the decision (`0018-raise-effort-on-retry`), not the topic (`effort`).

5. **Write it**, in English:

   ```markdown
   ---
   status: accepted
   ---
   # <The decision, in one line>

   <The problem and what it caused, with the facts: what happened, where, how often.>

   ## Decision

   - **<Each part, stated as a rule.>** <How it works, and why.>

   ## Consequences

   - <What follows, costs and limits included. What is not covered or not tested.>

   ## Considered Options

   - **<Alternative.>** Rejected: <reason>.
   ```

   Use `proposed` only if the user has not decided yet. Leave out a section that would be empty; a small decision can be a few paragraphs. Give evidence with its sample size and say what was not measured. Link other ADRs as `ADR-NNNN`. Do not repeat details a contract holds.

6. **Update what depends on it.** Only what the decision changes:
   - the contract in `docs/contracts/`, with the ADR number next to the rule. `docs/contracts/README.md` has a table of what enforces each rule;
   - the mapping table at the end of `docs/architecture.md`;
   - `CLAUDE.md`, only when the decision is a constraint every change must respect;
   - `CHANGELOG.md` under Unreleased, when a plugin user would notice;
   - the guides, then the `sync-docs` skill for their Portuguese pairs.

   A rule that must always hold belongs in `plugins/fabwright/lib/` with a test. If the code does not enforce it yet, say so in Consequences.

7. **Check and show.** Run `node --test tests/adr.test.mjs tests/docs-i18n.test.mjs`. Show the user the ADR and the list of other files changed. Do not commit unless the user asked.
