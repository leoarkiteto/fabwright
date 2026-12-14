---
name: archive
description: Archive finished Fabwright workflows (completed or cancelled) to .fabwright/workflows/.archive/, restore one, or delete them for good after explicit confirmation.
argument-hint: "[workflow-id...] [--restore <id>] [--delete <id...>]"
disable-model-invocation: true
allowed-tools: Bash(fabwright-state *) AskUserQuestion
---

# Fabwright: archive finished workflows

Arguments: $ARGUMENTS

Archiving moves a workflow's folder to `.fabwright/workflows/.archive/<id>/`, where it no longer shows up in `list`, `/fabwright:status` or the hooks. `fabwright-state show <id>` and `fabwright-state issues` still read it, and `restore` moves it back. Only `fabwright-state` moves or deletes workflow folders: never use `mv` or `rm` on `.fabwright/`.

## What would be archived

!`fabwright-state archive --all --dry-run 2>&1 || true`

## Steps

1. **`--restore <id>`:** run `fabwright-state restore <id>`, report the result and stop.
2. **Choose the workflows.** Use the IDs in the arguments, or else every workflow listed above as `would archive`.
   - A workflow listed as `skipped` stays where it is. Show why. For unresolved issues, offer the choices: start a follow-up with `/fabwright:start --follows <id>:I<n> …`, or archive it anyway. Archive it anyway only if the user says so, with `--user-approved`; its issues remain listed by `fabwright-state issues`.
   - A workflow whose issue is being fixed in another workflow cannot be archived until that workflow ends. Say so.
   - If nothing is left, say so and stop.
3. **Confirm.** Show the IDs as a short list and ask the user to confirm before you move anything.
4. **Archive.** `fabwright-state archive <id> <id> …` (add `--user-approved` only for the ones the user chose to archive with open issues). Report each line it prints.
5. **`--delete <id…>`: deletion is permanent.** Name each folder that will be removed and its unresolved issues, if any (`fabwright-state show <id>`), and ask the user to confirm deleting them for good. Ask with AskUserQuestion, with "Delete permanently" and "Keep (archive instead)" as the choices. Only after an explicit "delete", run `fabwright-state delete <id> … --user-approved`. Never take an earlier approval, or the `--delete` argument alone, as that confirmation.
6. End with one line: `/fabwright:status` lists the active workflows; `fabwright-state list --archived` lists the archived ones.
