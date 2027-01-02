# Contract: Configuration

Schema: `config.schema.json`. Defaults: `plugins/fabwright/core/defaults.json`. Loader: `lib/contracts.mjs` (`loadConfig`, `resolveConfig`, `resolveModel`, `resolveEffort`).

## Resolution

1. Load `plugins/fabwright/core/defaults.json`.
2. If `.fabwright/config.json` exists, validate it against the schema. **If it is invalid, Fabwright reports every error and uses defaults only**. It never applies a partially valid config.
3. Deep-merge the repo config over the defaults. Objects merge key by key. Arrays and scalars replace.
4. Run the semantic checks:
   - `fullSpec > standard`;
   - every enabled role has an `agent` and a `kind`;
   - at least one reviewer is enabled;
   - validation kinds exist.

A repo config needs only `{ "schemaVersion": 1 }` plus the keys it changes.

## Sections

| Section | Controls | Default highlights |
|---|---|---|
| `classification` | rubric thresholds, escalators, user confirmation | standard ≥ 5, fullSpec ≥ 12, escalate on `architecturalImpact = 2`, confirm when low confidence |
| `models.tiers` | alias per tier | `reasoning: opus`, `efficient: sonnet`, `light: haiku` |
| `effort` | effort level per role kind and workflow mode | workers `low` / `medium` / `high`, researchers `low` / `medium` / `medium`, reviewers `medium` / `high` / `high` (QUICK / STANDARD / FULL-SPEC); `design-worker` has its own map in `roles` |
| `roles` | role → agent, kind, description (what the role owns, at most 300 characters; the orchestrator chooses a worker role by it), model (tier, alias or `null`), effort (per-mode map or `null`), enabled | the built-in roles |
| `review` | iteration limit, per-mode policy, independence requirement, which non-required findings get one extra round (ADR-0024) | `maxIterations: 3`, `fixNonRequired: with_suggested_change` |
| `execution` | parallelism, concurrency, worktree policy, task retries, effort on retry | parallel on, 3 concurrent, worktrees opt-in, 2 attempts, raise effort on retry |
| `discovery` | provider (ADR-0043), and behaviour when `grill-with-docs` is configured but unavailable | `native`, `ask` |
| `specification` | provider | `auto` |
| `validation` | repo commands and when they run; `env`: placeholder variables per kind that `run-validation` sets (never secrets) | all commands `null` (unconfigured), `env: {}`. Commands and `env` are copied into the manifest when a workflow starts; `run-validation` refuses a later change unless the user approves (ADR-0026), and runs only commands approved in this checkout (ADR-0034) |
| `verification` | the verifier's app URL, allowed origins, browser call budget (ADR-0023) and the secret names it may type into sign-in fields (ADR-0029) | `baseUrl: null` (asked with the plan approval, or when needed in QUICK), `allowedOrigins` loopback on any port, `callBudget: 30`, `secretNames: []` (names of the Playwright MCP server's `--secrets` file, `^[A-Z][A-Z0-9_]{2,63}$`, at most 10; never values). With `roles.verifier` enabled, `baseUrl` must match an allowed origin |
| `hooks` | per-hook toggles (see [hooks.md](hooks.md)) | resume, command guard and manifest validation on; post-edit format off. The format hook runs `validation.commands.format`, with `{file}` replaced by the edited path when present |
| `security` | protected paths, extra blocked commands, push policy | `.env*`, keys, secrets; `allowGitPush: false` |
| `delivery` | branch name templates, protected branches, remote, pull request provider and draft, for delivering a completed workflow (ADR-0033) | `branchName.withRef: {ref}-{slug}`, `branchName.withoutRef: fabwright/{slug}`, `protectedBranches: []` (the remote's default branch is always protected), `remote: origin`, `pullRequest: auto`, `draft: true` |
| `artifacts` | whether workflows are committed | `false` |

## Model routing

- `resolveModel(config, role)` returns the alias to pass as the Agent tool's `model` parameter, or `null`. With `null`, the agent's frontmatter default applies.
- Only aliases (`opus`, `sonnet`, `haiku`, `fable`) are accepted, because that is all the per-call parameter accepts. The list lives once, in `common.schema.json#/$defs/modelAlias`.
- What actually runs can still differ: `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` and the org's `availableModels` take precedence. Reports record the *requested* alias.

## Effort routing

- `resolveEffort(config, role, mode)` returns the level to pass as the Agent tool's `effort` parameter, or `null`. With `null`, the agent's frontmatter `effort` applies.
- The role's own `effort.<mode>` wins, then `effort.<kind>.<mode>`. A role with `effort: null`, an unknown role, or a call without a mode gives `null`.
- `fabwright-state route <role> <id>` reads the mode from the workflow. Without the ID it returns no effort.
- `resolveEffort(config, role, mode, { priorAttempts })`: with `priorAttempts > 0` the level goes up one step (`low` → `medium` → `high` → `xhigh` → `max`), once, whatever the attempt number. `null` stays `null`; `max` stays `max`. `execution.raiseEffortOnRetry: false` turns this off. `fabwright-state route <role> <id> --task <T>` takes `priorAttempts` from the task's `attempts`, so a retry and rework after a review are both raised. A task with `recheck` (a dependant reopened because a task it depends on changed) is not raised (`{ recheck: true }`, ADR-0018 amendment). The result carries `baseEffort` (the mode's level) next to `effort`. See ADR-0018.
- Levels: `low`, `medium`, `high`, `xhigh`, `max` (`common.schema.json#/$defs/effortLevel`). A model that lacks a level runs at the highest level it supports below it.
- What actually runs can still differ: `CLAUDE_CODE_EFFORT_LEVEL` and the org's effort cap take precedence. The manifest records the *requested* level in `assignment.effort`. See ADR-0017.

## Delivery

- `branchName.withRef` must contain `{ref}`, so the tracker can link the PR through its git integration. `branchName.withoutRef` must contain `{slug}` or `{id}` and cannot use `{ref}`. Placeholders: `{ref}`, `{slug}` (the workflow ID without `wf-<date>-`), `{id}`. Other characters: letters, digits and `. _ / -`. The result is lowercased.
- A new branch is created only when the checked-out branch is the remote's default branch or matches `protectedBranches` (`*` within one path segment). Otherwise delivery commits on the current branch.
- `remote` and `protectedBranches` go on a command line, so they cannot start with `-` and allow no spaces or shell characters.
- `pullRequest`: `auto` picks `gh` or `glab` from the remote's host when that CLI is installed and signed in, otherwise `none`. `none` stops after the push and prints the title and body.
- Delivery runs only from a plan the user approved; none of these keys lets it run without one. `security.allowGitPush` is unrelated: it governs plain `git push` from the model, not delivery.

## Validation commands

- Fabwright never guesses commands. `init` proposes values detected from `package.json` scripts, `Makefile`, `pyproject.toml` and similar, and the user approves them.
- An unconfigured kind is reported as `skipped` with the reason "not configured". It is never reported as `passed`.
- Kinds: `format`, `lint`, `typecheck`, `test`, `build`, `e2e`, `security`. `e2e` (ADR-0022) is in `final` by default. Its command starts and stops whatever it needs and runs headless; Fabwright never starts servers. `init` proposes it only from an `e2e`, `test:e2e` or `e2e:test` script or an `e2e` / `test-e2e` Makefile target.

## Permissions

Claude Code permissions are **not** part of this file. Fabwright respects whatever `settings.json` allows. `init` can *propose* additive deny rules (for example `Read(./.env)`, `Bash(git push *)`), which the user approves before they are merged (installation.md).
