# Contract: Installation, Update and Removal

Schema: `install-receipt.schema.json`. Decision record: ADR-0001. Implementation: the `fabwright:init` skill, the `fabwright-install` CLI (`bin/`) and `lib/installer.mjs`, tested in `tests/installer.test.mjs`. User guide: [docs/guide/installation.md](../guide/installation.md).

Approval binding: `fabwright-install plan` prints a hash of everything it would write. `apply` recomputes the plan from the same choices and refuses on a mismatch, so what runs is exactly what the user approved. `remove` works the same way.

## 1. Two layers

| Layer | How it gets installed | Who owns it |
|---|---|---|
| **Plugin** (skills, agents, hooks, `bin/`, schemas, templates) | `claude plugin marketplace add <this repo>` + `claude plugin install fabwright@<marketplace>` | Claude Code's plugin manager. Updates and removal are native. Nothing is written into the target repo |
| **Repository integration** (optional, per repo) | `/fabwright:init` | The Fabwright, tracked in `.fabwright/install.json` |

The plugin works without `init`. It falls back to the defaults and creates `.fabwright/workflows/` on the first workflow, after telling the user. `init` exists to tailor config and to optionally add rules and permissions.

## 2. Repository components

| Component | Path | Ownership | Default |
|---|---|---|---|
| `config` | `.fabwright/config.json` | whole file | proposed |
| `gitignore-block` | `.gitignore` | marked block | proposed when `artifacts.commitWorkflows` is false |
| `rules` | `.claude/rules/fabwright-workflow.md` | whole file | optional |
| `claude-md-block` | `CLAUDE.md` | marked block | **off**; the rules file is preferred because it needs no edit to `CLAUDE.md` |
| `settings-permissions` | `.claude/settings.json` (or `.local.json`, user's choice) | specific array entries: **allow** `Bash(fabwright-state *)` and `Edit(/.fabwright/**)` (needed for delegated workflows, ADR-0010), **ask** `Bash(fabwright-state deliver *--approve*)` and `Bash(fabwright-state *--user-approved*)` (ask is checked before allow, so running a delivery plan or claiming the user's approval prompts, ADR-0033, ADR-0034), plus optional **deny** entries for protected paths and push/deploy | proposed (allow), optional (deny) |
| `discovery-permissions` | same settings file as `settings-permissions` | one **allow** entry, `Read(~/.claude/skills/domain-modeling/**)`, so `/grill-with-docs` reads `GLOSSARY-FORMAT.md` and `ADR-FORMAT.md` without a prompt. Only when that skill is in user scope; a project-scope skill needs no rule, and a plugin install is skipped with a note | optional |

Marked blocks use comment delimiters:

- in Markdown, `<!-- fabwright:begin v1 -->` … `<!-- fabwright:end -->` (Claude Code strips HTML block comments before injection, so the markers cost no context);
- in `.gitignore`, `# fabwright:begin v1` … `# fabwright:end`.

JSON settings get no markers. The receipt records exactly which array entries were added (`permissions.allow`, `permissions.ask` and/or `permissions.deny`).

## 3. Procedure (`/fabwright:init`)

1. **Inspect, read-only.** Git state, language and tooling, candidate validation commands, `CLAUDE.md`/`.claude/` contents, existing skills and agents (names that collide with Fabwright roles), `.specify/`, `GLOSSARY.md`, `docs/adr/`, an existing `.fabwright/`.
2. **Detect conflicts:**
   - a target path exists but is not in the receipt (unknown ownership);
   - a receipt entry's current hash differs from the recorded `sha256` (user-modified);
   - malformed JSON in `.claude/settings.json`;
   - repo agents with the same name as a configured role agent.
3. **Plan.** Present a table: component · path · action (`create`, `insert block`, `add entries`, `update`, `skip`) · reason, plus a diff preview for every edited file.
4. **Approve.** The user approves components individually. Nothing is written before approval. Conflicts default to `skip`.
5. **Apply.** Writes are atomic per file (write to a temp file, then rename). JSON is edited structurally, never with text replacement. Unrelated keys and formatting are preserved where possible.
6. **Validate.**
   - The config passes `resolveConfig`.
   - Rules files parse.
   - Settings JSON parses, and the added deny entries are present.
   - `claude plugin validate` runs, if available.
   - Probe hooks with a synthetic payload: they must be silent outside a workflow.
7. **Report.** List what was written, what was skipped and why, and how to undo it. Write or refresh `.fabwright/install.json`.

### Verifier setup (`/fabwright:init --verifier`, ADR-0031)

`fabwright-install verifier` follows the same procedure with its own plan and hash, and needs an existing config. It is not a component and is not recorded in the receipt.

| Piece | What it does | Refuses or skips |
|---|---|---|
| `.fabwright/config.json` | Sets `verification.baseUrl` and `verification.secretNames`; other keys are kept. The file then counts as edited by the user (section 4) | Refuses if the result is invalid, for example a URL outside `allowedOrigins` |
| `.fabwright/playwright-mcp/secrets/verifier.env` | Creates it (mode 0600) with each name set to `REPLACE_ME`, or appends the missing names | Refuses if git does not ignore it or `security.protectedPaths` does not cover it. Never prints a value |
| Playwright MCP server | Runs `claude mcp add -s local`, after `claude mcp remove -s local` when a local registration needs new arguments. Restores the old one on failure | Skips a registration with environment variables or that is not a local command, and everything with `--no-server`; prints what to run |

`fabwright-install verifier --check` reads the three pieces and exits 1 if they do not agree. `--remove` leaves the secrets file and the server registration in place.

## 4. Update

Re-running `init` after a plugin update compares the receipt against the files on disk:

| State | Action |
|---|---|
| Hash matches and the kit template changed | Propose an update (diff shown) |
| Hash differs (user edited) | Show a three-way summary; default `skip`; never overwrite silently |
| File missing | Propose re-create, or drop it from the receipt |
| Receipt entry for a component no longer shipped | Propose removal |

### Migration from the pre-0.8 layout (ADR-0021)

A repository set up before 0.8.0-beta has `.factory/` instead of `.fabwright/`. `fabwright-install plan` refuses to run there, and `init` starts with `fabwright-install migrate`, which follows the same rules: a plan with a hash, written only after approval.

| Legacy piece | Migration |
|---|---|
| `.factory/` (workflows, config, receipt) | Renamed to `.fabwright/`. `.factory/` paths, `factory:` agent types and `factory-state` inside it are rewritten. The receipt keeps a rewritten file intact only if it was intact before |
| `.claude/rules/factory-workflow.md`, `# factory:` and `<!-- factory: -->` blocks | Removed if intact, then re-installed under the new names. If edited: left in place, reported, dropped from the receipt |
| `Bash(factory-state *)`, `Edit(/.factory/**)` | Removed from the settings file the receipt names; other entries are kept |
| Both `.factory/` and `.fabwright/` present | Refused: the user resolves it by hand |

The hooks recognise a repository that still has only `.factory/`. At session start they print one line pointing to `/fabwright:init`, and do nothing else.

## 5. Removal (`/fabwright:init --remove`)

- Removes only receipt entries whose hash still matches.
- Removes marked blocks and their markers, and the `permissions.allow`, `permissions.ask` and `permissions.deny` entries listed in `addedEntries`.
- Leaves `.fabwright/workflows/` alone unless the user explicitly asks.
- Modified entries are listed for manual handling.
- Uninstalling the plugin itself is `claude plugin uninstall fabwright`.

## 6. Never

The installer never:

- overwrites or reformats a file it does not own;
- deletes user content;
- edits `~/.claude/` or `~/.claude.json` itself. It reads the latter to find the Playwright MCP server;
- installs third-party skills or plugins on its own (it prints the command instead). The one command it runs is `claude mcp` for the Playwright MCP server, from an approved verifier plan;
- runs `specify init`;
- adds any `permissions.allow` entry other than the two Fabwright rules from ADR-0010. Those two are shown verbatim and approved individually.
