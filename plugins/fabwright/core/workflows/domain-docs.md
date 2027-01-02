# Domain Documents (during discovery)

How the native interview sharpens the project's vocabulary and records decisions. Adapted from the `domain-modeling` skill by Matt Pocock (MIT; see `THIRD-PARTY-NOTICES.md` in the plugin).

## 1. Where they live

- `GLOSSARY-MAP.md` at the root: there are several contexts. It says where each one's `GLOSSARY.md` is, and a context can have its own `docs/adr/`. Use the context of this request; ask if it is unclear.
- Otherwise: `GLOSSARY.md` at the root and decisions in `docs/adr/`.
- **The repository's own convention wins**: its folder, language, numbering and format.
- **If the repository has neither,** ask once, as one of the numbered questions of a round, whether to start them. Ask only when there is something to record. Create a file only when its first entry is ready.

Write only these documents during discovery. Never product code.

## 2. While you interview

- **A term that conflicts with the glossary:** say so at once. "The glossary defines *cancellation* as X, but you seem to mean Y. Which is it?"
- **A vague or overloaded term:** propose one precise name. "*Account*: the Customer or the User? They are different things here."
- **A settled term:** write it to the glossary then, not at the end.

## 3. `GLOSSARY.md`

```md
# <Context name>

<One or two sentences: what this context is.>

## Language

**Order**:
<What it is, in one or two sentences.>
_Avoid_: Purchase, transaction
```

- Choose one name per concept, and list the others under `_Avoid_`.
- Say what the thing **is**, not how the code does it. No implementation details, requirements or decisions.
- Include only terms particular to this project, not general programming concepts.
- Group terms under subheadings only when clear groups appear.

## 4. ADRs

Write one only when **all three** are true:

1. **Hard to reverse:** changing it later has a real cost.
2. **Surprising without context:** a later reader would ask why it was done this way.
3. **A real trade-off:** there were real alternatives, and one was chosen for specific reasons.

If one is missing, the decision goes only in the discovery summary. Most requests need no ADR, and that is a normal result. What often qualifies: the shape of the architecture, how contexts communicate, technology that is costly to replace, a boundary or an explicit "no", a deliberate departure from the obvious path, a constraint the code does not show.

An ADR records what the **user** decided. Never invent an alternative or a reason.

The file is `docs/adr/NNNN-<slug>.md`, with the highest existing number plus one:

```md
# <The decision, in one line>

<One to three sentences: the context, what was decided, and why.>
```

Add a status, the options considered or the consequences only when they help a later reader.
