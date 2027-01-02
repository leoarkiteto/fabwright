**English** · [Português (Brasil)](installation.pt-br.md)

# Installation

The kit has two layers (contract: [installation.md](../contracts/installation.md)).

1. **The plugin.** Claude Code's plugin manager installs, updates and removes it. It writes nothing into your repositories.
2. **The repository integration** (optional, per repository). `/fabwright:init` adds it, with your approval for each file.

## 1. Install the plugin

```bash
claude plugin marketplace add leoarkiteto/fabwright             # from GitHub
# or from a local clone:  claude plugin marketplace add /path/to/fabwright
claude plugin install fabwright@fabwright             # add --scope project to share it with the repository
```

Installing from GitHub uses your git credentials. If the repository is private, each person needs read access to it.

Check it: `claude plugin list` shows `fabwright`, and `/fabwright:start` appears in the slash-command menu.

**Requirements:**
- Claude Code ≥ 2.1.323, as the plugin manifest declares: the SubagentStart and SubagentStop hooks need it. Evals need ≥ 2.1.269.
- Node.js ≥ 18 on `PATH`. The plugin's `bin/` tools and hooks run with `node`.

The plugin works without `init`: it uses the defaults and creates `.fabwright/workflows/` on the first workflow.

### Optional integrations

| Integration | Used for | Install |
|---|---|---|
| `/grill-with-docs` | another way to run FULL-SPEC discovery, instead of the built-in interview; needs `discovery.provider: "grill-with-docs"` | `claude plugin install mattpocock-skills@claude-plugins-official`, or `npx skills add mattpocock/skills` |
| GitHub Spec Kit 1.x | FULL-SPEC specification (`speckit-specify`, `clarify`, `plan`) | `specify init --here --integration claude` in the repository |

Fabwright never installs them itself, and `fabwright-state providers` shows what it uses. Neither is needed: FULL-SPEC has its own interview, which also keeps `GLOSSARY.md` and ADRs, and its own spec templates.

## 2. Set up a repository: `/fabwright:init`

Run `/fabwright:init` inside Claude Code in the target repository. It:

1. **Inspects** the repository, read-only: git state, validation command candidates from `package.json`, `Makefile`, `pyproject.toml`, `Cargo.toml` and `go.mod`, existing settings and rules, Spec Kit, glossary and ADRs.
2. **Asks** which components you want and where the permission rules go.
3. **Shows a plan** with a preview of every change and a plan hash.
4. **Writes nothing until you approve.** It then applies exactly that plan (`fabwright-install apply --plan-hash …`, which refuses if anything changed since).
5. **Verifies:**
   - the config is valid;
   - the settings files parse;
   - the hooks are silent for a harmless command;
   - the receipt is valid.

| Component | File | Default |
|---|---|---|
| `config` | `.fabwright/config.json`: schema version plus the validation commands you confirmed | recommended |
| `gitignore-block` | marked block in `.gitignore` ignoring `.fabwright/workflows/` | recommended |
| `settings-permissions` | adds `Bash(fabwright-state *)` and `Edit(/.fabwright/**)` to `permissions.allow`, and `Bash(fabwright-state deliver *--approve*)` and `Bash(fabwright-state *--user-approved*)` to `permissions.ask`, in `.claude/settings.local.json` (or `.claude/settings.json`) | recommended |
| `settings-permissions` with deny rules | adds `Read(./.env)`, `Read(./.env.*)`, `Read(./**/*.pem)`, `Read(./**/*.key)`, `Read(./**/secrets/**)` and `Bash(git push *)` to `permissions.deny`. They apply in **every** session | optional |
| `discovery-permissions` | adds `Read(~/.claude/skills/domain-modeling/**)` to the same settings file, so `/grill-with-docs` can read its format files (`GLOSSARY-FORMAT.md`, `ADR-FORMAT.md`) without asking. Read only; writing `GLOSSARY.md` and `docs/adr/` still asks. Skipped when the skill is in the repository (no rule needed) or not in `~/.claude/skills/` | optional; only useful with `discovery.provider: "grill-with-docs"` and the skill installed in user scope |
| `rules` | `.claude/rules/fabwright-workflow.md`: short standing instructions | optional |
| `claude-md-block` | marked block in `CLAUDE.md` | optional; prefer `rules` |

**Why the allow rules.** A skill pre-approves its tools only for its own turn, and that approval ends once delegated workers return. Without the two rules, Claude Code asks every time the orchestrator records a result (ADR-0010). Both rules are narrow:
- `fabwright-state` only writes validated state under `.fabwright/`;
- the edit rule only covers `.fabwright/`.

**Why the ask rules.** The one `fabwright-state` command that reaches outside your checkout is `deliver --approve`, which commits, pushes and opens a pull request. Claude Code checks ask rules before allow rules, so it asks you before that command runs even though `Bash(fabwright-state *)` is allowed (ADR-0033). The second rule covers `--user-approved`, the flag with which Claude says you approved something, such as accepting a risk or deleting a workflow (ADR-0034). If you set the repository up before this rule existed, run `/fabwright:init` again.

What `init` records: `.fabwright/install.json`, a receipt with a hash of every file, block or set of entries it owns.

The same steps work from a shell:

```bash
fabwright-install inspect
fabwright-install plan --components config,gitignore-block,settings-permissions --test "npm test"
fabwright-install apply --plan-hash <hash> --components config,gitignore-block,settings-permissions --test "npm test"
fabwright-install status
```

**Browser checks.** If your repository is a web app, `/fabwright:init --verifier` sets up the verifier: the app's URL, a file for a test account and the Playwright MCP server, in one approved plan. `init` offers it when it finds the server ([Configuration](configuration.md#setting-it-up)).

(`fabwright-install` is on the `PATH` inside Claude Code. From a terminal, use `<plugin dir>/bin/fabwright-install`.)

## 3. Team rollout

Commit `.fabwright/config.json`, plus `.claude/settings.json` and `.claude/rules/fabwright-workflow.md` if you chose them. To offer the plugin to everyone who opens the repository, add this to `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "fabwright": { "source": { "source": "github", "repo": "leoarkiteto/fabwright" } }
  },
  "enabledPlugins": { "fabwright@fabwright": true }
}
```

- The marketplace key is the `name` in `.claude-plugin/marketplace.json`.
- `extraKnownMarketplaces` takes effect after a collaborator accepts the folder trust dialog.
- Each collaborator still installs the plugin once: `claude plugin install fabwright@fabwright --scope project`.
- Each collaborator approves the validation commands once, at the first run in their checkout (ADR-0034).

These shapes come from the Claude Code docs as of 2026-11-10. The kit has not exercised a team rollout.

## 4. Update

- **Plugin:** `claude plugin update fabwright@fabwright` (or marketplace auto-update).
- **Repository integration:** run `/fabwright:init` again.
  - Unmodified Fabwright-owned content is updated when the kit's version changed. Missing files are offered for re-creation.
  - Anything you edited is reported as `user-modified` and left alone.

### From 0.7 or earlier (AI Software Factory Kit)

Until 0.7.0-beta the kit was called AI Software Factory Kit: plugin `factory`, marketplace `ai-software-factory-kit`, state in `.factory/`. Since 0.8.0-beta it is Fabwright (ADR-0021).

1. Swap the plugin: `claude plugin uninstall factory`, then add the marketplace again and run `claude plugin install fabwright@fabwright` (section 1). GitHub redirects the old repository URL.
2. In each repository, run `/fabwright:init`. It finds the old `.factory/` and first shows a migration plan (`fabwright-install migrate`). Nothing is written until you approve it.
   - `.factory/` becomes `.fabwright/`, workflows included. Old paths and `factory:` agent names inside it are rewritten, so a paused workflow resumes with `/fabwright:resume`.
   - The old `.gitignore` and `CLAUDE.md` blocks, the old rules file and the two old permission rules are removed if you have not edited them. `init` then installs them again under the new names.
   - Anything you edited is left in place and reported, so you can remove it by hand.
3. If you shared `.claude/settings.json` or `enabledPlugins` with your team, update the plugin and marketplace names there too.

## 5. Removal

- `/fabwright:init --remove` (or `fabwright-install remove`) shows a removal plan, then deletes only intact Fabwright content:
  - whole files Fabwright created;
  - its marked blocks;
  - the permission entries it added.

  Your edits, your own permission entries and `.fabwright/workflows/` stay.
- Then `claude plugin uninstall fabwright`.
