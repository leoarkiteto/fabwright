# Hooks

The plugin declares its hooks in `plugins/fabwright/hooks/hooks.json`. Each one runs `node "${CLAUDE_PLUGIN_ROOT}/hooks/fabwright-hook.mjs" <event>`. The logic lives in `lib/hooks.mjs` (pure rules) and `lib/hook-main.mjs` (the dispatcher). Both are tested with synthetic payloads in `tests/hooks.test.mjs`.

## 1. Inert by default

Plugin hooks fire in **every** session that has the plugin enabled, so:

1. **No `.fabwright/` directory: every hook exits 0 with no output.** The hook looks for `.fabwright/` from the payload's `cwd` upwards, then from `$CLAUDE_PROJECT_DIR`. Inside a linked git worktree (for example a `claude --worktree` session in `.claude/worktrees/<name>/`) the search stops at the worktree's root and skips `$CLAUDE_PROJECT_DIR` when it lies outside the worktree (it still names the main checkout there). `fabwright-state` follows the same rule, so a worktree never uses the main checkout's workflows. In repositories without it, this probe is the only cost (about 40 ms per call).
2. **`.fabwright/` exists but no workflow is active** (every workflow `completed`, `failed` or `cancelled`): the session notice and the guards stay silent. Only the validation of Fabwright's own files (§4), the claimed approvals and the approval record (§3) still run. A manifest that cannot be read counts as an active workflow for the guards (ADR-0011, amendment).
3. **An active workflow exists:** the guards apply to every matching tool call in the session, including calls made by subagents. Hooks fire inside subagents, and a subagent's payload carries `agent_id` and `agent_type`. The contract (§5) and the report check (§6) act only then too.

Every handler **fails open**. An internal error turns into a `systemMessage` visible to the user, and the tool call goes ahead. A broken guard must not block every session that has the plugin enabled. See ADR-0011.

## 2. SessionStart: the resume notice

- **Matcher:** `startup|resume|clear|compact`.
- **Toggle:** `hooks.sessionResume`.
- **Behaviour:** when active or broken workflows exist, the hook prints one line per workflow (summary and next action, at most 5), plus one line per invalid manifest. On exit 0, Claude Code adds this plain stdout to the context.
- **Policy:** the notice tells Claude **not** to resume automatically. Resuming is the user's decision (`/fabwright:resume [ID]`).
- **After compaction** (`source: "compact"`): the orchestrator may be in the middle of a workflow it was running, and the "do not resume" notice would make it stop and wait for a command the user does not know to type. The hook prints instead, per active workflow, the summary, the next action with its detail, and the playbook guide for its mode. It tells Claude to carry on if it was orchestrating that workflow, to rebuild context from files, and never to assume a running task finished. If it was not running any, it still must not start one. Runtime check: 2026-12-01, Claude Code 2.1.333, `/compact` in a headless session.
- **Subagents:** since Claude Code 2.1.323, SessionStart after a subagent's own compaction carries `agent_id`. The notice is for the orchestrator, so the hook stays silent when `agent_id` is present.

## 3. PreToolUse: the guards

- **Matcher:** `Bash|Read|Edit|Write|MultiEdit|NotebookEdit|Agent|Task|mcp__.*__browser_.*`.
- **Output:** a denial is the documented JSON on exit 0:

  ```json
  {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "Fabwright andon: …"}}
  ```

  The reason tells Claude to stop and ask the user rather than work around the block. Calls the guard does not object to produce no output, so Claude Code's normal permission flow decides. The hook never returns `allow`. It returns `ask` in one case, the claimed approvals below.

| Guard | Toggle | Applies to | Denies |
|---|---|---|---|
| Command guard | `hooks.commandGuard` | `Bash` | The rules in §3.1 |
| Protected paths | `hooks.commandGuard` | `Read`, `Grep` (`path` and `glob`), `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, and path arguments of `Bash` commands | Paths that match `security.protectedPaths` (default `.env`, `.env.*`, `**/*.pem`, `**/*.key`, `**/secrets/**`, `**/credentials*`). `.env.example`, `.sample`, `.template`, `.dist` and `.defaults` stay readable. Names starting with `.env` and the `.pem` and `.key` extensions match in any case. In `Bash`, shell globs are expanded and the value after `=` or `@` is read (`cat .env*`, `curl -d @.env`). Outside the repository, only the user's own credentials are denied: private keys in `~/.ssh`, `~/.aws/credentials`, `~/.gnupg`, `~/.netrc`, `~/.git-credentials`, `~/.npmrc`, `~/.pypirc`, and the `gh` and `gcloud` logins. Other outside paths are left to Claude Code's permissions |
| Browser guard | `hooks.commandGuard` | Playwright MCP browser tools, `mcp__<server>__browser_*` under any server name | Every caller but `roles.verifier.agent` (default `fabwright:verifier`), including the main session; `browser_evaluate`, `browser_run_code_unsafe`, `browser_file_upload`, `browser_tabs` and `browser_install`; `browser_navigate` to a URL outside `verification.allowedOrigins`; a `filename` outside the active workflow's `evidence/` folder or on a protected path (ADR-0023); `browser_type` or `browser_fill_form` into a field whose label names a secret (password, passcode, token, API key, one-time code, PIN…) (ADR-0025). Links clicked, redirects and the page's own requests are not checked |
| Verifier brief | `hooks.commandGuard` | `Agent` and `Task` calls whose `subagent_type` is `roles.verifier.agent` | A prompt with credentials: a secret word followed by a value (`password: …`), or an email address within 80 characters of a secret word (ADR-0025). Other agents' prompts are not read |
| Manifest writes | `hooks.manifestValidation` | `Edit`, `Write`, `MultiEdit`, and `Bash` redirections or write commands (`tee`, `cp`, `mv`, `sed -i`, …) | Direct writes to `.fabwright/workflows/*/manifest.json` and `.fabwright/workflows/*/request.md`. `fabwright-state` is the only writer. Reads are allowed |
| Reviewer writes | `hooks.commandGuard` | `Edit`, `Write`, `MultiEdit`, `NotebookEdit` from an agent the config routes to a role of kind `reviewer` | Every path but `.fabwright/workflows/<id>/probes/**.probe` (ADR-0039). Writes through `Bash` are caught afterwards by `fabwright-state review` (ADR-0036) |
| Config writes | `hooks.commandGuard` | `Edit`, `Write`, `MultiEdit`, and `Bash` redirections or write commands | Writes to `.fabwright/config.json` while a workflow is active: it holds the commands `run-validation` runs and the hook toggles, so only the user changes it then (ADR-0026) |
| Approval record | none | `Edit`, `Write`, `MultiEdit`, `NotebookEdit` in every session; `Bash` redirections and write commands during a workflow | Writes to `approved-commands.json` or `autonomy.json` in the git directory or `.fabwright/` (ADR-0034, ADR-0042) |
| Autonomy switch | none; every session with `.fabwright/` | `Bash` | `fabwright-state autonomy on`: only the user, or their service, enables it (ADR-0042) |
| Claimed approvals (`ask`, not a denial) | none; every session with `.fabwright/` | `Bash` | `fabwright-state … --user-approved` and `fabwright-state deliver … --approve` ask the user. For `run-validation`, `red-check` and `approve-commands`, the prompt lists the configured commands (ADR-0034) |

### 3.1 Command guard rules

The command is split into simple commands on `&&`, `||`, `;`, `|`, `&`, newlines and parentheses, outside quotes. The guard also looks inside `$(…)`, backticks, `sh -c` / `bash -c` / `zsh -c`, `eval` and `find -exec`. It removes shell keywords (`if`, `then`, `do`, `!`, `{`), leading `VAR=value`, quotes, the program's path, and wrappers with their options: `env`, `command`, `nohup`, `time`, `exec`, `timeout`, `nice`, `xargs`, `npx`, `pnpm dlx` and similar. So `then timeout 60 /usr/bin/git push` is read as `git push`. Rules are anchored at the start of each simple command, so a mention inside a quoted argument does not trigger them: `git log --grep "never git push"` is allowed. Here-document bodies (`<<EOF`, `<<-EOF`, `<<'EOF'`) are data, not commands: `cat > README.md <<EOF` with a line `git push` is allowed. The bodies are analysed as commands only when some part of the command runs a shell (`bash <<EOF`, `cat <<EOF | sh`, `ssh host <<EOF`, `source`, `eval`).

| Category | Examples denied | Still allowed |
|---|---|---|
| Publishing commits | `git push …`, `git -C dir push`. With `security.allowGitPush: true`, plain pushes are allowed, but `--force`, `-f`, `--force-with-lease`, `+ref`, `--mirror` and `--delete` stay denied. `gh pr create` follows the same switch | `git status`, `git diff`, `git log` |
| Committing | `git commit`, `merge`, `rebase`, `cherry-pick`, `revert`, `am`, and creating or deleting a tag: a workflow never commits; `/fabwright:deliver` does after it completes (ADR-0033). `security.allowGitPush: true` allows them too | `git tag`, `git tag -l`, `git merge-base`, `git log` |
| Hidden commands | a git alias defined with `git -c alias.…` or `git config alias.…`; a git subcommand from a variable, `$(…)`, backticks or `xargs` input; a program from a variable followed by `push`, `deploy`, `publish`, `release`, `apply` or `destroy`; the string literals in code passed to `python -c`, `node -e`, `perl -e`, `ruby -e`, `php -r`, `bun -e`, `deno eval` and `osascript -e`, each checked as a command and as a protected path, and all of them joined (`subprocess.run(['git','push'])`) | `git config --get alias.x`, `node -e "console.log(1)"`, `$EDITOR file` |
| Discarding work | `git reset --hard`, `git clean -f…`, `git checkout .`, `git checkout -- .`, `git restore .`, `git checkout -f`, `git switch --discard-changes`, `git branch -D`, `git stash drop` / `clear`, `filter-branch`, `filter-repo`, `reflog expire` | `git checkout -b x`, `git checkout -- <file>`, `git restore --staged f`, `git branch -d`, `git stash` / `pop` |
| Dangerous `rm` | `rm` on `/`, `~`, `$HOME`, `.`, `..`, `*`, `.git` or `.fabwright`; recursive `rm` outside the repository (temporary folders excepted) or on paths from `xargs`; `find … -delete` or `-exec rm` with no name, path, size or time filter, or outside the repository | `rm -rf node_modules dist`, `rm src/old.ts`, `find . -name '*.pyc' -delete` |
| Privilege | `sudo …` | — |
| Packages | `npm` / `yarn` / `pnpm` / `bun publish`, `cargo publish`, `twine upload`, `gem push`, `poetry publish`, `mvn deploy`, `gradle publish`, `semantic-release` | `npm test`, `npm run build` |
| Containers and clusters | `docker` / `podman push`, `docker compose push`; `kubectl apply` / `create` / `delete` / `patch` / `scale` / `rollout` / …; `helm install` / `upgrade` / `uninstall` / `rollback` | `docker build`, `kubectl get`, `helm template` |
| Infrastructure and cloud | `terraform` / `tofu apply` / `destroy` / `import` / `state rm`; `pulumi up` / `destroy`; `vercel`, `netlify`, `fly`, `firebase`, `serverless`, `cdk`, `wrangler`, … `deploy`; `vercel --prod`; `heroku …`; `gcloud … deploy` / `delete` / `create` / `update`; mutating `aws` and `az` commands; `aws s3 rm` / `rb` / `sync` / `mv` / `cp` | `terraform plan`, `aws s3 ls`, `gcloud config list` |
| Repository host | `gh` / `glab`: `pr create` / `merge` / `close`, `release create` / `delete`, `repo delete`, `workflow run`, `secret set`, and `api` calls that write | `gh pr view`, `gh issue list`, `gh api repos/a/b/pulls` |
| Deploy scripts and hosts | `npm run deploy` / `release` / `publish`, `make deploy`; `ansible-playbook`; `rsync` or `scp` to a remote host | `npm run build`, `ansible-playbook --check`, `scp host:file .` |
| Databases | `dropdb`, `dropuser`; `prisma migrate reset`, `rails db:drop` / `db:reset`, `artisan migrate:fresh` and similar; `DROP DATABASE` / `SCHEMA` / `TABLE`, `TRUNCATE` or a `DELETE FROM` with no `WHERE` anywhere in a command that invokes a database client (`psql`, `mysql`, `mariadb`, `sqlite3`, `duckdb`, `sqlcmd`, `sqlplus`, `clickhouse`, `cockroach`, `bq`, …), heredoc bodies and pipes included | `psql -c 'SELECT …'`, `grep -rn 'DROP TABLE' src`, writing a migration file that contains `DROP TABLE`, `truncate app.log` |
| Disks and permissions | `mkfs`, `fdisk`, `diskutil erase`, `shred`, `dd of=/dev/…`, `chmod 777` / `a+rwx` | — |
| Remote scripts | `curl … \| sh`, `wget … \| bash`, `bash <(curl …)`, `sh -c "$(curl …)"` | `curl -o file …` |
| Repository rules | Any regex in `security.blockedCommands`, matched against each simple command. Invalid patterns are ignored | — |

`fabwright-state` commands are never blocked.

## 4. PostToolUse: validation and optional formatting

- **Matcher:** `Edit|Write|MultiEdit`.
- **`.fabwright/config.json`** (`hooks.manifestValidation`; runs whenever `.fabwright/` exists): if the edited config fails the schema or the semantic checks, the hook returns `{"decision": "block", "reason": …}`. The edit has already happened; the block tells Claude that Fabwright now falls back to defaults and what to fix.
- **`.fabwright/workflows/*/manifest.json`** (`hooks.manifestValidation`): a manifest that is invalid after an edit is reported the same way, with instructions to restore it. This matters only when the PreToolUse manifest guard is off or was bypassed.
- **Post-edit format** (`hooks.postEditFormat`, **off by default**): only while a workflow is active, and only for files outside `.fabwright/`.
  - The hook runs `validation.commands.format` from the repository root, with a 60-second timeout, once the user approved it in this checkout (ADR-0034). Until then it only says so.
  - A `{file}` placeholder in the command is replaced by the shell-quoted repo-relative path, for example `"npx prettier --write {file}"`. Without the placeholder the command runs as written.
  - A failure is returned as `additionalContext`, which does not block anything. Success is silent.

## 5. SubagentStart: the contract up front

- **Matcher:** none. As in §6, the role comes from `agent_type` in `config.roles`. Only roles of kind `worker` and `reviewer` get a contract. Researchers carry their whole contract in their prompt.
- **Toggle:** `hooks.contractInjection` (on by default). Only while a workflow is active.
- **Behaviour:** the hook returns `hookSpecificOutput.additionalContext` with `core/agents/worker-contract.md` or `reviewer-contract.md`, the same text `fabwright-state guide` prints. Claude Code adds it to the subagent's context as a system message before its first prompt, so the subagent starts with its rules instead of spending its first tool call on `fabwright-state guide`, and cannot skip them.
- **Fallback:** the agent prompts say to run `fabwright-state guide agents/<kind>-contract` only when the contract is not already in context. With the hook off, failing, or outside a workflow, the agents behave as before.
- **Size:** Claude Code moves an `additionalContext` over 10,000 characters to a file and passes only a preview. A test keeps each contract at least 500 characters under that limit.

Runtime check (2026-12-01, Claude Code 2.1.333, headless, Haiku): a `fabwright:qa-worker` given a real brief received the contract, made no `fabwright-state guide` call, stayed in scope, and its report was accepted by `fabwright-state report`. With `contractInjection: false`, the same worker ran `fabwright-state guide agents/worker-contract` first.

## 6. SubagentStop: the report check

- **Matcher:** none. The hook finds the agent's role by looking up `agent_type` (for example `fabwright:backend-worker`) in `config.roles`, so a repository that routes a role to its own agent is covered too. Roles of kind `researcher`, unrouted agents and built-in agents are left alone.
- **Toggle:** `hooks.reportValidation` (on by default). Only while a workflow is active.
- **Behaviour:** the hook takes the last fenced `json` block of `last_assistant_message`, the one the orchestrator extracts, and runs the checks the orchestrator's command would run:
  - worker: `checkWorkerReport` against the schema, and, when the report's `workflowId` and `taskId` name an active workflow's task, its scope and its attempt number (`fabwright-state report`);
  - reviewer: `checkReviewReport`, and, for a change review of an active workflow, independence against the implementers recorded in the manifest (`fabwright-state review`).

  A report with problems gets `{"decision": "block", "reason": …}`. Claude Code then keeps the subagent running and delivers the reason as its next instruction: the errors, a request not to redo the work or change files, and the guide that has the report format. The subagent fixes its JSON in its own context, which is much cheaper than failing the attempt and briefing a new worker.
- **One round only.** When the payload has `stop_hook_active: true`, the subagent has already been sent back once, and the hook stays silent. A report that is still invalid reaches the orchestrator, which handles it as before (execution.md step 3, review.md step 5). So the hook cannot loop.
- **It saves the reviewer's report (ADR-0040).** When a routed reviewer stops and its report is not sent back, the hook writes it to the workflow's `inbox/review-<kind>.json` (`inbox/plan-review.json` while `planning`), where `fabwright-state review` / `plan-review` reads it. It does so also with `hooks.reportValidation` off, and also for a report still invalid after the correction round, which the command then refuses. `review-start` removes what an earlier round left there.
- **Labels are not errors.** A command in `validationStatus` whose `kind` is not a known one (`vet`, `race`) is read as `custom`, here and in the CLI.
- **Never stricter than the CLI.** The hook rejects only what `fabwright-state report` / `review` would reject. The CLI stays the authority: it still checks every report it receives.

Runtime check (2026-12-01, Claude Code 2.1.333, headless): a `fabwright:qa-worker` that ended without a JSON block was sent back with the reason, and its second stop went through.

## 7. Not hooked, and why

| Event | Reason |
|---|---|
| `Stop` | Workflow completion is enforced by `fabwright-state` transition guards. The orchestrator often stops to wait for the user, so a blocking stop hook would fight the workflow |
| `UserPromptSubmit` | Nothing to add: slash commands already route to the skills |
| `PermissionRequest` | Fabwright does not grant permissions (ADR-0010) |

## 8. Limits

- **Not a sandbox.** The guard reads command text with a heuristic tokenizer. It cannot see what a script, a Makefile target, an npm script or an interpreter (`python -c`, `node -e`) does, a script downloaded in one command and run in another, or what a recursive search such as `grep -r` reads on its way. It also allows `rm -rf` on a folder inside the repository, which is how build output is cleaned. It is a safety net against mistakes in workflow sessions, not a defence against a determined adversary. The security boundary is Claude Code's permission system: put hard limits in `permissions.deny` (`/fabwright:init` proposes deny entries; see installation.md).
- **Only during workflows.** Outside an active workflow the guards do nothing by design.
- **Runtime behaviour.** The output format and exit codes follow the hooks reference, checked on 2026-11-10. The unit and entry-point tests use synthetic payloads. Whether a hook `deny` holds in every permission mode (for example `bypassPermissions`) has not been verified in a live session; see `docs/research/claude-code-capabilities.md`.
- **The user stays in control.** The user can run a blocked command in their own terminal, turn a guard off in `.fabwright/config.json`, or set `security.allowGitPush`.
