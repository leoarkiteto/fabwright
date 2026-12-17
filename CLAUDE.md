# Fabwright

A Claude Code plugin that runs development requests as structured workflows (QUICK, STANDARD, FULL-SPEC). This repository is the plugin's source and its marketplace. Only `plugins/fabwright/` is shipped to users; everything else is development material.

## Commands

```bash
npm test                                       # full suite: offline, free, a few seconds
node --test tests/state.test.mjs               # one file; add --test-name-pattern "…" for one test
claude plugin validate .                       # manifest and marketplace
node scripts/sync-eval-fixtures.mjs --check    # eval scaffolds in step with evals/fixtures/
```

Run all three checks before calling a change done. CI (`.github/workflows/ci.yml`) runs the first and the last on Node 18 and 24 on Linux, and on Node 24 on macOS; the plugin validation runs only locally.

Behavioural evals (`claude plugin eval`, see `docs/guide/testing.md`) call real models and cost money. Ask before running them.

## Two layers

- **Deterministic:** `plugins/fabwright/lib/`, reached through `bin/fabwright-state`, `bin/fabwright-install` and `hooks/fabwright-hook.mjs`. State transitions, scheduling, validation and guards belong here, with tests.
- **Prompts:** `skills/`, `agents/` and `core/` (procedures, contracts, templates). They are product behaviour, not documentation, so change them with the same care as code.

A rule that must always hold goes in `lib/`, not only in a prompt.

## Constraints

- **Plain JavaScript (ESM), Node ≥ 18, no dependencies, no build step.** Users run the files exactly as committed (ADR-0002, ADR-0012).
- **Hooks run in every session that has the plugin enabled.** They stay inert without `.fabwright/`, the guards act only during an active workflow, and internal errors fail open with a visible message (ADR-0011). Keep the path outside a workflow cheap.
- **`lib/schema.mjs` supports only a subset of JSON Schema.** Check it before using a new keyword.
- **Plugin prompts load core files with `fabwright-state guide <name>`**, never by path. `core/agents/*-contract.md` must also fit the SubagentStart size limit. Tests enforce both.
- **The verifier's browser tools are listed by name**, with no wildcards (ADR-0023).

## What changes together

| Change | Also update |
|---|---|
| A guide in `docs/guide/`, or either README | its `.pt-br.md` pair, in the same change. Tests check that the pair, links, anchors and structure match, not that the translation is right: use the `sync-docs` skill |
| A config key | `core/defaults.json`, `core/schemas/config.schema.json`, `docs/contracts/configuration.md`, the configuration guide (both languages) |
| A report shape in `core/schemas/` | the example in the matching `core/agents/*-contract.md` |
| Behaviour covered by a contract | the file in `docs/contracts/` |
| `evals/fixtures/` | run `node scripts/sync-eval-fixtures.mjs`; never edit a case's `scaffold.sh` by hand |
| The version | `package.json`, `plugins/fabwright/.claude-plugin/plugin.json`, both root READMEs, `docs/final-report.md`, `CHANGELOG.md` (move Unreleased under the new version). The maintainer runs `/release`; `node scripts/release-version.mjs check` and a test confirm that they agree |
| Anything a plugin user would notice | an entry under Unreleased in `CHANGELOG.md` |

## Decisions and history

- Read the relevant ADR in `docs/adr/` before changing a design choice. A new architectural decision gets a new numbered ADR: use the `new-adr` skill.
- The kit was called "AI Software Factory Kit" until 0.8 (ADR-0021). `.factory/` and `factory-*` names in older ADRs, research notes and the migration code are intentional; do not rename them.

## Conventions

- Documentation, code and commits are in English; only `*.pt-br.md` files are in Portuguese.
- Write plainly, and report eval and test results as they happened, including failures and small samples.
- Work on a branch and open a pull request; do not commit to `main`.
