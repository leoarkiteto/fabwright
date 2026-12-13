---
name: init
description: Set up Fabwright in this repository. Inspects it, proposes .fabwright/config.json, a .gitignore block, the two permission rules delegated workflows need, and optional rules, then writes only what the user approves. Also shows status and removes the integration.
argument-hint: "[--status | --remove]"
disable-model-invocation: true
allowed-tools: Bash(fabwright-install *) Read Grep Glob AskUserQuestion
---

# Fabwright: set up this repository

You install Fabwright's **repository integration**. The plugin itself is already installed; this only adds per-repository files. Contract: `docs/contracts/installation.md` in the kit.

Arguments: $ARGUMENTS

## Current state

!`fabwright-install status 2>&1 || true`

## Rules

- **Nothing is written before the user approves the exact plan.** `fabwright-install plan` writes nothing. `fabwright-install apply` writes only the plan whose hash you pass, and refuses if anything changed since.
- Run one `fabwright-install` command per Bash call. Do not chain commands, and do not use `cd`.
- Never edit the target files yourself (no Edit or Write on `.fabwright/`, `.claude/`, `.gitignore`, `CLAUDE.md`). All writes go through `fabwright-install`.
- Show the permission rules **verbatim** and get explicit approval for them. They change what Claude Code may do without asking.
- Conflicts default to `skip`. Never pass options designed to overwrite the user's files; none exist.
- Never install third-party skills or plugins, never run `specify init`, never touch `~/.claude/`.

## `--status`

Run `fabwright-install status` and `fabwright-install verify`, report the result, and stop.

## `--remove`

1. Run `fabwright-install remove`. Show the plan as it is printed. Point out the entries kept because the user modified them, and say that `.fabwright/workflows/` is never removed.
2. Ask for approval. If the user approves, run `fabwright-install remove --apply --plan-hash <hash>`.
3. Report what was removed, and add: to uninstall the plugin itself, run `claude plugin uninstall fabwright`.

## Install or update (no arguments)

0. **Migrate a pre-0.8 repository first.** If `inspect` or the status above reports a legacy `.factory/` directory, the repository still uses the kit's old name (AI Software Factory Kit, ADR-0021). `fabwright-install plan` refuses until it is migrated.
   1. Run `fabwright-install migrate`. Show the printed plan as it is, including its hash. Explain it in one or two sentences: `.factory/` becomes `.fabwright/` with its workflows, old names inside it are rewritten, and the legacy pieces the user has not edited are removed so they can be installed again under the new names.
   2. Ask whether to apply exactly this plan. If the user declines, stop.
   3. Run `fabwright-install migrate --apply --plan-hash <hash>`.
   4. Continue with step 1. In step 2, pre-select the components and settings target from the printed `Then re-install` line, plus `config` if `.fabwright/config.json` is missing. Mention any legacy file reported as edited: the user removes it by hand.

1. **Inspect.** Run `fabwright-install inspect`. Summarise what matters: git state, the validation command candidates and where they came from, existing settings, Spec Kit / GLOSSARY / ADRs, an existing `.fabwright/` or receipt.
2. **Ask** (one AskUserQuestion call, at most 4 questions):
   - **Components** (multi-select):
     - `config` (recommended);
     - `gitignore-block`: ignores `.fabwright/workflows/`; recommended unless the team wants to commit workflow history;
     - `settings-permissions` (recommended);
     - `discovery-permissions`: lets `/grill-with-docs` read its format files (`GLOSSARY-FORMAT.md`, `ADR-FORMAT.md`) in `~/.claude/skills/domain-modeling/` without a prompt. Offer it only when `inspect` says it would add a rule; read only;
     - `rules`: `.claude/rules/fabwright-workflow.md`, optional;
     - `claude-md-block`: a short block in `CLAUDE.md`, optional; the rules file is preferred.
   - **Where the permission rules go:**
     - `.claude/settings.local.json`: personal and not committed (recommended);
     - `.claude/settings.json`: shared with the team through git.
   - **Optional deny rules:** `Read(./.env)`, `Read(./.env.*)`, `Read(./**/*.pem)`, `Read(./**/*.key)`, `Read(./**/secrets/**)`, `Bash(git push *)`. These apply in **every** session, not only during workflows. `Read(./.env.*)` also blocks `.env.example`.
   - **Validation commands:** whether the detected candidates are right. Offer "use as detected", "none", and Other so the user can type corrections.
3. **Plan.** Run `fabwright-install plan` with the choices:
   - `--components a,b,...`;
   - `--settings local|shared`;
   - `--deny` if chosen;
   - `--test "CMD"` and the like for corrections, `--test none` to unset one;
   - `--no-detect` if the user wants no commands.

   Show the printed plan as it is, including its hash. State plainly that the plan adds these two allow rules, and why: "skill-level pre-approval ends when workers return, so recording results would otherwise prompt each time" (ADR-0010).
   - `Bash(fabwright-state *)`
   - `Edit(/.fabwright/**)`

   If `discovery-permissions` was chosen, also state the rule it adds and that it only allows reading the domain-modeling skill's files.
4. **Approve.** Ask whether to apply exactly this plan. If the user wants changes, go back to step 3.
5. **Apply.** Run `fabwright-install apply --plan-hash <hash>` with **the same choices**. If it is rejected because the plan changed, show the new plan and ask again.
6. **Report.**
   - What was written and what was skipped, with the reasons.
   - The check results.
   - How to undo it: `/fabwright:init --remove`.
   - Next step: `/fabwright:start <request>`.
   - If the repository is a web app, suggest setting `verification.baseUrl` in `.fabwright/config.json` to the URL of the local dev server: the verifier uses it to check pages in the browser, and without it each workflow asks.
   - Two optional notes: suggest `git add .fabwright/config.json` (plus `.claude/settings.json` or the rules file if chosen), and do not commit unless asked. If the team should get the plugin automatically, point to the kit's installation docs (`extraKnownMarketplaces` / `enabledPlugins`).
