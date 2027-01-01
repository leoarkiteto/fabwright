---
status: accepted
---
# The user confirms validation commands once per checkout, and every approval the model claims

Two gaps came out of a review of 0.14.0-beta, both found by reading the code and confirmed with the CLI in a scratch repository, not in a real attack.

- **Commands from someone else's config.** `/fabwright:start` pre-approves `Bash(fabwright-state *)`, and `run-validation` runs what `.fabwright/config.json` says (ADR-0026). That file is meant to be committed. Cloning a repository and starting a workflow was therefore enough to run its commands with no prompt. The model could also edit the config outside a workflow, under `Edit(/.fabwright/**)`, and run the result in the next one.
- **Approvals nobody gave.** `--user-approved` waives guards (completing with a failing check, integrating after an unresolved review, deleting a workflow), and it is a flag the model writes. Only prompts said when to use it. `deliver --approve` had an ask rule (ADR-0033), but only in repositories that ran `init` since 0.13.

## Decision

- **`run-validation`, `red-check` and the post-edit format hook run only commands the user approved in this checkout.** The first run lists them and refuses; with `--user-approved` it records them and goes on. `fabwright-state approve-commands [--user-approved]` does the same without a workflow, for headless use.
- **The record is in the git directory,** `<git dir>/fabwright/approved-commands.json`, which a clone never brings and linked worktrees share. It holds each command as written, with its placeholder variables and the Fabwright root it belongs to. Any difference asks again. Outside git it is in `.fabwright/`.
- **A hook returns `ask` for `--user-approved` and for `deliver --approve`,** with or without an active workflow, and no toggle turns it off. For the commands above, the prompt lists what the config holds, escaped, and not the model's summary of it. This does not contradict ADR-0011, which rejected `ask` for workers: only the orchestrator runs these commands.
- **`init` also adds the ask rule** `Bash(fabwright-state *--user-approved*)`. Claude Code documents that ask rules win over allow rules; it does not say so for a hook's `ask`.
- **The model cannot write the record.** The hooks deny it in every session, and Claude Code protects `.git/` itself.

## Consequences

- One more prompt per checkout, and one for each approval the user already gave in the conversation. The second is the point: the user sees what is claimed in their name.
- A headless session (`claude -p`) cannot answer the prompt. Approve the commands first, from a terminal.
- **It approves the command, not what the command runs.** `npm test` runs whatever `package.json` says, and that can change after the approval. Review a repository before you run its tests, as you would without Fabwright.
- Outside git, an archive can carry the record. An archive with a `.git/` folder can too.
- **Checked in one live session** (2026-12-16, Claude Code 2.1.350, auto mode, a QUICK workflow on a real Go web app, with the allow rules and both ask rules in its settings). The first `run-validation` refused and listed the five configured commands, the orchestrator waited for the user, the hook returned `ask` with the same list for `--user-approved`, and the user was prompted. The next run, `--set final`, was not asked again, and the workflow completed.
- Not verified: whether the hook's `ask` is enough without the ask rule, when only the allow rule matches, and what either does under `bypassPermissions`.
- The eval fixtures write the record themselves, because nobody can answer a prompt there. The evals have not been run on this change.

## Considered Options

- **Only the ask rule in settings.** Rejected: it protects only repositories that ran `init` again, and its prompt shows the flag but not the commands.
- **The approval in the workflow manifest.** Rejected: a repository can commit its workflows (`artifacts.commitWorkflows`), so the approval could arrive with the clone.
- **Count the approval of `init`'s plan as approval of the commands.** Rejected for now: the model runs `fabwright-install apply` without a prompt, so the only evidence would again be its word.
- **A record in the user's home folder.** Not chosen: the git directory needs no path bookkeeping and disappears with the checkout.

> Amended by ADR-0042: a policy the user enabled can approve plans and draft deliveries with its own commands. `--user-approved` and `deliver --approve` still ask.
