**English** · [Português (Brasil)](README.pt-br.md)

# fabwright: Fabwright plugin for Claude Code

Classifies development requests into **QUICK**, **STANDARD** or **FULL-SPEC** workflows and runs them with tracked, validated state in `.fabwright/` inside your repository.

Install from GitHub (or pass the path of a local clone to `marketplace add`):

```bash
claude plugin marketplace add leoarkiteto/fabwright
claude plugin install fabwright@fabwright
```

- `/fabwright:init`: optional per-repository setup (config, `.gitignore`, permissions, rules). It writes only what you approve, and `--remove` undoes it. `--verifier` sets up browser checks.
- `/fabwright:start <request>`: classify the request and run the matching workflow (`--mode` to force one, `--follows <workflow>:I1,I2` to fix an earlier workflow's issues, `--ref <ticket>` for the branch and PR).
- `/fabwright:resume [workflow-id] [answer]`: continue a paused or interrupted workflow.
- `/fabwright:status [workflow-id]`: list the workflows and the next step of each active one, and the unresolved issues of every workflow. Read-only.
- `/fabwright:deliver [workflow-id]`: turn a completed workflow into a branch, one commit, a push and a draft pull request (gh or glab), after you approve the plan.
- `/fabwright:archive [workflow-id...]`: move completed or cancelled workflows to `.fabwright/workflows/.archive/`, restore one, or delete them for good after you confirm.

Requires Node.js ≥ 18 (deterministic state tooling, exposed as `fabwright-state` on the Bash `PATH`). Full documentation, contracts and design decisions live in the kit repository under `docs/`.

## Permissions

Workflows that delegate to workers need two allow rules in your project settings, because skill-level pre-approval ends once subagents return (ADR-0010):

```json
{ "permissions": { "allow": ["Bash(fabwright-state *)", "Edit(/.fabwright/**)"] } }
```

`fabwright-state` only writes validated workflow state under `.fabwright/`, and also serves the plugin's procedures (`fabwright-state guide`). Without these rules, Claude Code asks each time.

Optional integrations need their own access:
- If you configure `/grill-with-docs` for discovery, it reads its format files from where it is installed (for example `~/.claude/skills/domain-modeling/`), and writes `GLOSSARY.md` and `docs/adr/`. For a user-scope install, `/fabwright:init` offers the optional `discovery-permissions` component, which adds `Read(~/.claude/skills/domain-modeling/**)`.
- Spec Kit's `speckit-specify` writes `specs/` and `.specify/feature.json`.

## Safety hooks

While a workflow is active, the plugin's hooks deny the following in the main session and in workers, with a reason the model has to report:
- `git push` (unless `security.allowGitPush` is set; force pushes are always denied);
- destructive git and `rm` commands, `sudo`;
- package publishing, container pushes, deployments, and cluster or infrastructure changes;
- destructive database statements;
- files that match `security.protectedPaths` (`.env`, keys, `secrets/`, …);
- direct edits of workflow manifests and of the request file, and edits of `.fabwright/config.json`;
- browser tools for anyone but the verifier, pages outside `verification.allowedOrigins`, typing into password, token or one-time-code fields, and a verifier brief that carries credentials.

Each new session also gets a short notice listing workflows that can be resumed. After an edit, the hooks validate `.fabwright/config.json` and the manifests. When a worker or reviewer starts, a hook hands it its contract; when it finishes, a hook checks its JSON report and, if `fabwright-state` would reject it, sends it back once to be fixed. In repositories without `.fabwright/`, the hooks do nothing. Every hook can be switched off under `hooks` in `.fabwright/config.json`, except one: when Claude claims your approval (`fabwright-state … --user-approved`, `deliver --approve`), Claude Code asks you to confirm it. The first validation run in a checkout asks this way too, and lists the commands (ADR-0034).

The guards are a best-effort safety net, not a sandbox. Put hard limits in `permissions.deny`. See `docs/contracts/hooks.md` and ADR-0011.

Status: beta (the release is in the kit's README; the 1.0 criteria are in docs/final-report.md). All three modes are implemented and have each been exercised end to end in real sessions. A small behavioural eval suite lives in `evals/` (see the kit's docs/guide/testing.md).
