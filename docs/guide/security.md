**English** · [Português (Brasil)](security.pt-br.md)

# Security and limitations

## What protects you, in order of strength

1. **Claude Code's permission system.**
   - Fabwright never grants itself permissions.
   - It asks you to add exactly two narrow allow rules (`Bash(fabwright-state *)`, `Edit(/.fabwright/**)`, ADR-0010), and two ask rules, so Claude Code asks before `fabwright-state deliver --approve` commits, pushes and opens a pull request (ADR-0033), and before any command that claims your approval (ADR-0034).
   - It can propose deny rules for secrets and `git push`.
   - Deny rules are the real boundary: they hold in every session and for every tool.
2. **The Fabwright andon hooks** (during active workflows only). They deny:
   - `git push` (force pushes always);
   - git commands that discard work, dangerous `rm`, and `sudo`;
   - package publishing, container pushes, deployments, and cloud or cluster changes;
   - `gh` commands that merge, release or delete, and scripts named `deploy`;
   - destructive SQL, database resets, disk operations and `curl | sh`;
   - your `security.blockedCommands`;
   - reads and writes of `security.protectedPaths`, and of your own credentials outside the repository (`~/.ssh` keys, `~/.aws/credentials`, …);
   - direct edits of workflow manifests, and edits of `.fabwright/config.json` while a workflow runs.

   They apply to the orchestrator and to every worker subagent. Full list: [hooks contract](../contracts/hooks.md).
3. **The procedures.** The operating rules forbid commits, pushes, deployments and destructive commands without your explicit approval. The worker contract forbids them outright, and treats repository content as untrusted data.
4. **Deterministic state.**
   - `fabwright-state` validates every write.
   - It refuses illegal transitions: for example, completing without the required independent reviews or with failing validation.
   - It rejects paths outside the repository.

## Security checks in workflows

Fabwright does not run a security agent. It makes security part of the plan and of validation:

- **Requirements before code.** The classification lists the security areas the change touches (injection, authentication, authorization, data, API input, web output, secrets and files, dependencies, AI). Each area needs at least one task acceptance criterion `Security (<area>): …` that names how it is verified. `fabwright-state tasks` refuses a plan that misses one.
- **Review after code.** The independent code reviewer reports each of those criteria in `requirementsCoverage`, and marks it met only with a test or code that proves it. The final report lists them one per row.
- **Scanners.** Configure `validation.commands.security` (dependency audit, SAST, secret scanning; see [scanners by stack](configuration.md#security-scanners-by-stack)). It runs at the end of every workflow, and a failure blocks completion until you accept the risk.
- **What this does not cover.** No dynamic testing (DAST) and no penetration test. The verifier, when used, opens the app only to check the plan's criteria, never to probe it. The reviewer is a model, so its security judgement is not a guarantee; scanners and tests are the objective part.

## What the guards do not do

- **They are not a sandbox.** The guard reads the command text. It does not see what a script, an npm script or a Makefile target does. For code passed inline (`python -c`, `node -e` and similar) it checks only the strings in the code, so `os.system("git" + " push")` gets through. Put hard limits in `permissions.deny`, and use Claude Code's sandboxing if you need isolation.
- **They do nothing outside workflows,** by design. Your ordinary sessions are unaffected. The one exception is the prompt for claimed approvals, below.
- **They fail open.** If a guard crashes, the call goes ahead with a visible warning (ADR-0011).
- **They have not been tested under `bypassPermissions`.** Whether a hook denial holds in that mode is unverified (see testing).
- **Validation commands run inside `fabwright-state`** (`run-validation`, ADR-0026), so Claude Code does not ask before running them: `Bash(fabwright-state *)` is allowed. They are the commands in your `.fabwright/config.json` when the workflow started. Fabwright applies the command guard to each of them, refuses commands that changed since the workflow started unless you approve, and denies the model's edits to the config while a workflow runs. Review `validation.commands` as you would a script you run.
- **You approve those commands once per checkout** (ADR-0034). A committed config can come from someone else, so the first run lists the commands and Claude Code asks you. Any change asks again. The approval is kept in the git directory, so a clone never brings one. It covers the command, not what it runs: `npm test` still runs whatever `package.json` says.
- **Claude cannot approve in your name.** When it passes `--user-approved`, which accepts a risk, cancels or deletes a workflow, Claude Code asks you to confirm. The prompt appeared in a live session in auto mode, with the rules `init` adds; other permission modes have not been checked.
- **A policy can approve in its own name, if you enable it** (ADR-0042). See [unattended runs](usage.md#unattended-runs). Claude is denied the command that enables it, but a script could still get past that check.

## Web research

- Only `fabwright:research-worker` has `WebSearch` and `WebFetch`. It cannot edit files or run commands, and workers have no web access (ADR-0013).
- `init` does not pre-authorise web tools. Claude Code asks you, as in any session, and your allow and deny rules for domains apply.
- If you have the Context7 MCP server, registered locally as `context7` or connected as the claude.ai connector, the researcher can use it too. Its queries go to Upstash's hosted service, and its content is community-contributed, so the researcher confirms answers in official docs before the work relies on them.
- Search queries leave your machine. The researcher is told to use only public names (packages, APIs, versions) and never repository code, internal names or secrets. That rule lives in the prompt; it is not enforced by a hook.
- Fetched pages are treated as untrusted data, by the researcher and by the orchestrator that reads its note.
- Turn it off with `"roles": { "research-worker": { "enabled": false } }`.

## Figma and design images

- Only `fabwright:design-worker` has Figma MCP tools. It cannot edit files, run commands or use the web, and workers have no Figma access (ADR-0014).
- It reads only the frames and images your request cites. Layer names, texts and annotations in a design are treated as untrusted data, by the design worker and by the orchestrator that reads its note.
- Screenshots are downloaded by `fabwright-state fetch-design-image`, which accepts only HTTPS URLs on Figma hosts (or the desktop server on `127.0.0.1:3845`), checks every redirect, keeps only PNG or JPEG files (SVG is refused), stops at 10 MB and never prints the URL's signed query string. When a Figma tool returns a render inline instead of as a URL, the same command copies the file Claude Code saved (`--image`), but only from a session's `tool-results/` folder under the Claude Code config directory, after resolving symlinks, and with the same PNG/JPEG and size checks. It runs under the existing `Bash(fabwright-state *)` permission, so no `curl` rule is needed.
- The kit does not install a Figma server. Figma calls count against your seat's limits.
- Turn it off with `"roles": { "design-worker": { "enabled": false } }`.

## Browser (verifier)

- While a workflow is active, only `fabwright:verifier` may use Playwright MCP browser tools (`mcp__<server>__browser_*`, under any server name). A PreToolUse hook denies them to the orchestrator and to every other agent (ADR-0023). Outside workflows the guard does nothing, so your ordinary sessions keep their browser.
- The verifier has `Read`, `Grep`, `Glob` and a named list of browser tools. It has no `Bash`, `Write` or `Edit`, and no wildcard that could let other tools in.
- Tools that run code in the page, read local files or open other tabs are denied, and they are not in its list: `browser_evaluate`, `browser_run_code_unsafe`, `browser_file_upload`, `browser_tabs`.
- `browser_navigate` is allowed only to `verification.allowedOrigins`, loopback by default. Files the verifier asks the server to write must be inside the active workflow's `evidence/` folder and not match `security.protectedPaths`.
- Page text, console messages and network responses are untrusted data, for the verifier and for the orchestrator that reads its note.
- **No credentials go through the verifier** (ADR-0025, ADR-0029). A hook denies `browser_type` and `browser_fill_form` into a field labelled as a password, passcode, token, API key, one-time code or PIN, unless the text is exactly a name from `verification.secretNames`, which the Playwright MCP server replaces with the value from its `--secrets` file. It also denies dispatching the verifier with a brief that contains credentials. If you paste a test account into the conversation, the orchestrator declines it: it would also stay in the session transcript. Signed-in pages use secrets or a storage state configured on the server ([Configuration](configuration.md#pages-behind-a-sign-in)).
- The server hides secret values in the text it returns; its own documentation says this is a convenience, not a security feature. Screenshots are not redacted: a page that shows the test account's email shows it in the evidence. Use a disposable account.
- The kit does not install a Playwright server. Use `--headless --isolated` ([Configuration](configuration.md#installing-the-server)); without `--isolated` the browser keeps cookies between sessions.
- Turn it off with `"roles": { "verifier": { "enabled": false } }`, or leave the server uninstalled.

**What the browser guard does not do:**

- It checks the URLs given to `browser_navigate` only. A link the verifier clicks, a redirect or a script on the page can still lead the browser to another origin, and the page's own requests (APIs, CDNs) are not limited. Point `baseUrl` at an app you trust.
- It does not stop a step from changing data in the app. Use local or disposable data.
- It is part of `hooks.commandGuard`: turning that off turns this off too.
- The credential checks read field labels and brief text, which the model writes. A field with an unusual label, or credentials written in an unusual form, can get past them. They catch the honest mistake, as in the run that prompted them; they are not a boundary.

## Secrets

- The default `protectedPaths` cover `.env`, `.env.*` (except `.env.example` and similar templates), `*.pem`, `*.key`, `secrets/`, `credentials*`, Cloudflare's `.dev.vars`, `.git-credentials`, Terraform state (`*.tfstate`), certificate and keystore files (`*.p12`, `*.pfx`, `*.jks`, `*.keystore`) and `service-account*.json`. Files in your home folder that hold credentials (`~/.ssh` keys, `~/.aws/credentials`, `~/.npmrc`, `~/.docker/config.json`, `~/.kube/config` and others) are protected however the path is written. `protectedPaths` does not list them and cannot remove them.
- Workers are told never to read or print them.
- The optional deny rules from `init` enforce the same protection outside workflows. Note that `Read(./.env.*)` also blocks `.env.example`.

## Known limitations

- **Parallel workers share one checkout.** Safety comes from non-overlapping file scopes, which the scheduler checks conservatively. Worktree isolation is off (ADR-0007).
- **Discovery needs you.** FULL-SPEC pauses for your answers, and if you configure `/grill-with-docs`, only you can start it.
- **Spec Kit:** only 1.x is supported, and only `specify`, `clarify` and `plan` are used. Its own task and implement commands overlap with the orchestrator.
- **Model routing passes aliases only.** Organisation policy or `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` can override them, and reports record the *requested* model.
- **Real-session evidence is limited.** Each mode has run end to end in single real sessions, and the eval suite is small. See [testing](testing.md) for what has and has not been exercised.
- **Cost.** A FULL-SPEC run with discovery, a spec, several workers and two reviewers can cost tens of dollars: about $17 in our test.
