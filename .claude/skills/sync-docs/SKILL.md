---
name: sync-docs
description: Bring the English guides and READMEs and their .pt-br.md pairs back in step. Use after changing a file in docs/guide/ or either README, or when asked whether the translations are up to date.
argument-hint: "[<file> | --since <ref>]"
allowed-tools: Bash(node scripts/doc-pairs.mjs *) Bash(git diff *) Bash(git log *)
---

# Sync the translated docs

Arguments: $ARGUMENTS

English is the original. Only `*.pt-br.md` files are in Portuguese. The ADRs, contracts and `docs/architecture.md` have no translation; do not create one.

1. **Find what is out of step.** Run `node scripts/doc-pairs.mjs`, which compares what changed on this branch. Pass `--since <ref>` when the user gives a commit or tag, for example the last release. It reports:
   - `structure`: one file has a paragraph, list item, table row, heading or code block the other lacks. The line shown is where they part; the cause can be just before it. Fix this first, because it hides that file's `one-sided` results;
   - `one-sided`: a section changed in one language only.

   With a file as argument, work on that pair only and read both files in full.

2. **Read the change.** For each section, `git diff <base> -- <file>` shows what moved; the script prints the base. Then read the same section in both languages. Also compare the sections that changed in **both**: the script does not check that they say the same.

3. **Decide the direction.**
   - English changed: bring the Portuguese to the same meaning.
   - Portuguese changed: if it only improves the wording, leave the English alone. If it adds or corrects a fact, check the fact in the code, then update the English.
   - The two disagree and neither diff explains it: check the code. If it does not settle it, ask.

4. **Translate.** Change only what the difference needs.
   - Same order, same blocks: the tests require the same structure. One paragraph stays one paragraph.
   - Keep commands, keys, file names, paths, status values and the names QUICK, STANDARD and FULL-SPEC as they are. Translate placeholders (`<name>` → `<nome>`), comments in examples and what a user types in their own words.
   - Follow the terms already used in the file: for example *papel* (role), *tarefa* (task), *revisor* (reviewer), *revisão* (review), *achado* (finding), and *worker*, *workflow*, *plugin*, *hook*, *uma branch* untranslated.
   - Write natural Brazilian Portuguese, plainly, not word for word.
   - Links go to the `.pt-br.md` guide, with the anchor of its translated heading. If you rename a heading, fix the links to it in every file of that language.

5. **Check.** Run `node scripts/doc-pairs.mjs` again and `node --test tests/docs-i18n.test.mjs`. A `one-sided` result you left on purpose, such as a typo fixed in one language, is fine: say which and why.

6. **Report** what you changed in each file and anything you could not settle. Do not commit unless the user asked.
