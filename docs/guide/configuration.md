**English** · [Português (Brasil)](configuration.pt-br.md)

# Configuration

Per repository: `.fabwright/config.json`. Every section is optional; omitted values come from `plugins/fabwright/core/defaults.json`. Schema: `plugins/fabwright/core/schemas/config.schema.json`. Reference contract: [configuration.md](../contracts/configuration.md).

A config needs only the schema version plus what you change:

```json
{
  "schemaVersion": 1,
  "validation": {
    "commands": { "lint": "npm run lint", "typecheck": "npm run typecheck", "test": "npm test", "build": "npm run build" }
  }
}
```

Check it with `fabwright-state config`. **An invalid config is never partially applied.** Fabwright reports every error and uses the defaults, and a hook flags the problem right after you edit the file.

## Common changes

**Validation commands.** Without them, checks are reported as `skipped: not configured`, never as passed. Claude Code asks you to approve the commands the first time they run in a checkout, and again when they change (ADR-0034). For a headless session, approve them first with `fabwright-state approve-commands --user-approved`.

```json
"validation": {
  "commands": { "format": "npx prettier --write {file}", "lint": "npm run lint", "test": "npm test", "build": null },
  "preReview": ["lint", "typecheck", "test"],
  "final": ["lint", "typecheck", "test", "build", "e2e", "security"],
  "timeoutSeconds": 600
}
```

**Placeholder variables for a check (`validation.env`).** A build that needs environment variables fails in a checkout without your untracked env file, while CI passes with dummy values. Fabwright never reads `.env` files. To get CI's behaviour, declare the same placeholders per kind; `run-validation` sets them for that command only, and the final report says the check ran with them.

```json
"validation": {
  "commands": { "build": "yarn --cwd client build" },
  "env": { "build": { "NEXT_PUBLIC_SUPABASE_ENDPOINT": "https://placeholder.supabase.co" } }
}
```

Use placeholders only: the values are stored in the config and in each workflow's manifest. They override the app's own env files for that command (for Next.js, process variables win over `.env.local`). A workflow keeps the values it started with; a change in the middle of one needs your approval.

**Security scanners.** `security` runs your scanners: a dependency audit, SAST, secret scanning. Fabwright never picks a scanner for you, and `init` proposes one only from a `security` script in `package.json` or a Makefile target. The command must exit non-zero on a finding. It is in `final` by default, so a failure blocks completion until you accept the risk. Add it to `preReview` to give the reviewers its output. Worked examples for React + Go and GoTTH: [Security scanners by stack](#security-scanners-by-stack).

```json
"validation": {
  "commands": { "security": "npm audit --audit-level=high && npx --no-install semgrep scan --error --config auto && gitleaks detect --no-banner" },
  "preReview": ["lint", "test", "security"]
}
```

**End-to-end tests.** `e2e` runs your end-to-end suite, such as Playwright, and records the report it wrote as evidence. It is in `final` by default. The command must start and stop the app itself and run headless. See [End-to-end tests](#end-to-end-tests).

**Models.** A role's `model` can be a tier (`reasoning`, `efficient`, `light`), an alias (`opus`, `sonnet`, `haiku`, `fable`) or `null` (the agent's own default).

```json
"models": { "tiers": { "reasoning": "opus", "efficient": "sonnet", "light": "haiku" } },
"roles": { "qa-worker": { "model": "light" }, "devops-worker": { "enabled": false } }
```

**Your own roles.** Add a worker, replace a built-in one or turn parts off: see [Customize Fabwright](customize.md). A role's `description` tells the orchestrator which tasks to give it.

**Effort.** The effort level each subagent gets depends on its role kind and on the workflow mode. A role can override its kind for any mode, or set `effort: null` to use its agent file's level. Levels are `low`, `medium`, `high`, `xhigh` and `max`.

```json
"effort": {
  "worker":     { "quick": "low",    "standard": "medium", "full_spec": "high" },
  "researcher": { "quick": "low",    "standard": "medium", "full_spec": "medium" },
  "reviewer":   { "quick": "medium", "standard": "high",   "full_spec": "high" }
},
"roles": { "qa-worker": { "effort": { "standard": "high" } } }
```

The `design-worker` is a researcher, but it has its own effort map in the defaults, because reading a design is different work from reading documentation (and runs on a different model). Change it under `roles.design-worker.effort`, not under `effort.researcher`.

A task that runs again, after a failure or a review that asked for changes, gets one level more than its mode's level (`medium` becomes `high`), once. A task that only runs again because a task it depends on changed keeps its mode's level. Set `"execution": { "raiseEffortOnRetry": false }` to keep the same level.

The orchestrator itself runs at your session's effort (`/effort`). The `CLAUDE_CODE_EFFORT_LEVEL` environment variable overrides every level above.

**Classification.**

```json
"classification": { "thresholds": { "standard": 5, "fullSpec": 12 }, "escalateToFullSpecWhenMax": ["architecturalImpact"], "confirmWithUser": "when_low_confidence" }
```

`confirmWithUser` takes one of:
- `always`;
- `never`;
- `when_not_quick`;
- `when_low_confidence`.

**Review policy.** Per mode, each value is `never`, `on_risk` (`risk`, `regressionRisk` or `architecturalImpact` scored 2), `on_shared_code` (the same, or `regressionRisk` scored 1: the change touches shared code) or `always`. To review QUICK changes less often, as in 0.15 and earlier, set `code.quick` to `on_risk`.

```json
"review": {
  "maxIterations": 3,
  "code": { "quick": "on_shared_code", "standard": "always", "full_spec": "always" },
  "architecture": { "quick": "never", "standard": "on_risk", "full_spec": "always" },
  "requireIndependentReviewer": true,
  "fixNonRequired": "with_suggested_change"
}
```

`fixNonRequired` decides what happens when a review approves the change but still lists findings. The selected ones go back to their workers and are fixed in one extra round, followed by a code review of the fix (or, when the fix only added tests, by a check that they pass and fail without the change, [ADR-0040](../adr/0040-spend-a-review-only-where-one-is-needed.md)), at most once per workflow and within `maxIterations`; the rest become follow-up issues ([ADR-0024](../adr/0024-fix-non-required-findings-in-one-extra-round.md)).

- `with_suggested_change` (default): findings of severity `medium` or worse for which the reviewer wrote a concrete change.
- `always`: findings of severity `low` or worse.
- `never`: none. This is the cheapest option: the extra round runs the affected tasks and the review again.

**Execution.**

```json
"execution": { "parallel": true, "maxConcurrentTasks": 3, "worktreeIsolation": "never", "maxTaskAttempts": 2, "raiseEffortOnRetry": true }
```

`worktreeIsolation` is `never` in v0.1: worktrees start from the committed base and do not see uncommitted prerequisites (ADR-0007).

**Providers.**

```json
"discovery": { "provider": "native", "whenUnavailable": "ask" },
"specification": { "provider": "auto" }
```

- `discovery.provider` is `native` (Fabwright interviews you itself) or `grill-with-docs` (the workflow pauses for you to run that skill). The default was `grill-with-docs` until 0.18 (ADR-0043).
- `whenUnavailable` is `ask`, `native` or `stop`. It matters only with `grill-with-docs`, when the skill is not installed.
- `specification.provider` is `auto` (Spec Kit when detected, otherwise local), `spec-kit` or `local`.

**Hooks and security.**

```json
"hooks": { "sessionResume": true, "commandGuard": true, "manifestValidation": true, "postEditFormat": false, "reportValidation": true, "contractInjection": true },
"security": {
  "protectedPaths": [".env", ".env.*", "**/*.pem", "**/*.key", "**/secrets/**", "**/credentials*", "**/.dev.vars", "**/.git-credentials", "**/*.tfstate", "**/*.tfstate.*", "**/*.p12", "**/*.pfx", "**/*.jks", "**/*.keystore", "**/service-account*.json"],
  "blockedCommands": ["^make\\s+release\\b"],
  "allowGitPush": false
}
```

- `protectedPaths` replaces the default list; it does not extend it.
- `blockedCommands` takes regexes, matched against each simple command.
- `postEditFormat` runs `validation.commands.format` after each edit during a workflow. `{file}` stands for the edited path.
- `reportValidation` (on by default) checks each worker's and reviewer's final report as the subagent stops. A report that `fabwright-state` would reject goes back to the subagent once, with the errors, so it can fix the JSON without a new attempt.
- `contractInjection` (on by default) gives each worker and reviewer its contract as it starts, so it does not need a `fabwright-state guide` call first.

See [security](security.md) and [hooks contract](../contracts/hooks.md).

**Delivery.**

```json
"delivery": {
  "branchName": { "withRef": "{ref}-{slug}", "withoutRef": "fabwright/{slug}" },
  "protectedBranches": [],
  "remote": "origin",
  "pullRequest": "auto",
  "draft": true
}
```

These keys shape `/fabwright:deliver`, which turns a completed workflow into a branch, one commit and a pull request after you approve its plan ([ADR-0033](../adr/0033-deliver-a-completed-workflow-as-a-branch-and-pull-request.md)).

- `branchName` is used only when you are on the default branch or a protected one; otherwise the commit goes on the branch you are on. With a ticket reference (`SPK-994`) the default gives `spk-994-<slug>`, which Linear, Jira and GitHub link to the issue through their own git integration. Without one, `fabwright/<slug>`.
- `protectedBranches` adds branches that never get a direct commit, for example `["develop", "release/*"]`. The remote's default branch is always protected.
- `pullRequest` is `auto` (`gh` or `glab`, depending on the remote), `gh`, `glab` or `none`. With `none`, delivery stops after the push and prints the PR title and body to paste.
- `draft: false` opens a ready-for-review PR.

**Artifacts.**

```json
"artifacts": { "commitWorkflows": false }
```

With `false`, `init` proposes ignoring `.fabwright/workflows/` in `.gitignore`.

## Security scanners by stack

`validation.commands.security` is one command. Fabwright runs it once at the end of each workflow (and before each review, if it is in `preReview`). Any exit code other than 0 counts as a failure. This section shows how to build that command for two common stacks.

### One entry point: a `make security` target

Point the config at a single target rather than a chain of commands:

```json
{ "schemaVersion": 1, "validation": { "commands": { "security": "make -k security" } } }
```

- **One permission.** Claude Code checks each part of a compound command (`a && b`) separately, so a chain asks for several permissions. Allow `Bash(make -k security)` once.
- **Detected by `init`.** `/fabwright:init` proposes a `security` Makefile target (or `package.json` script) as this command.
- **Every result.** `make -k` runs every sub-target even when one fails, and still exits non-zero. The final report, and the reviewers when it is in `preReview`, see every problem, not only the first.

### React + Go

The layout assumed here is a Go module at the root and React in `web/`. Makefile recipes are indented with a tab.

```make
.PHONY: security sec-go-vuln sec-go-sast sec-web-deps sec-secrets

security: sec-go-vuln sec-go-sast sec-web-deps sec-secrets

sec-go-vuln:   # Go dependencies and stdlib: only vulnerabilities your code reaches
	go tool govulncheck ./...

sec-go-sast:   # Go SAST: SQL and command injection, path traversal, SSRF, open redirect…
	go tool gosec -quiet -exclude-generated -severity medium ./...

sec-web-deps:  # npm dependencies that ship to production, high and critical only
	cd web && npm audit --audit-level=high --omit=dev

sec-secrets:   # keys, tokens and passwords in the working tree
	gitleaks dir . --no-banner --redact
```

| Tool | Covers | Why this way |
|---|---|---|
| `govulncheck` | known vulnerabilities in Go modules and the standard library | It follows the call graph and reports only what your code can reach, so it stays quiet about unused code |
| `gosec` | Go SAST | Exits 1 on an unsuppressed finding. A `#nosec G… -- reason` suppression shows up in the diff, where the reviewer sees it |
| `npm audit` | known vulnerabilities in the React app's dependencies | `--omit=dev` skips build tooling that never ships |
| `gitleaks` | secrets | Exits 1 when it finds one; `--redact` keeps the secret out of the output, and so out of the transcript |

Optional: `semgrep scan --error --metrics=off --config p/react web/src` adds React patterns such as `dangerouslySetInnerHTML` and `javascript:` URLs. It needs Python and downloads its rules.

### GoTTH (Go, templ, Tailwind CSS, HTMX)

```make
.PHONY: security sec-go-vuln sec-go-sast sec-templ-escapes sec-secrets

security: sec-go-vuln sec-go-sast sec-templ-escapes sec-secrets

sec-go-vuln:
	go tool govulncheck ./...

sec-go-sast:
	templ generate
	go tool gosec -quiet -exclude-generated -severity medium ./...

sec-templ-escapes:  # a heuristic: the places where templ's escaping is switched off
	@if grep -rn --include='*.templ' -e 'templ.Raw' -e 'templ.SafeURL' . ; then \
	  echo "templ escaping is bypassed above: justify each use or remove it"; exit 1; fi

sec-secrets:
	gitleaks dir . --no-banner --redact
```

- **templ** escapes output by default, so the XSS risk sits in the explicit escape hatches (`templ.Raw`, `templ.SafeURL`). No ready-made scanner reads `.templ` files, hence the `grep`. If you use them on purpose, replace the target with a list of allowed files, or leave the check to the reviewer.
- **`-exclude-generated`** makes gosec skip `*_templ.go`, which carry the "Code generated … DO NOT EDIT" header. `templ generate` first keeps the package compiling when the generated files are not committed.
- **Tailwind CSS** has no runtime code to audit. As the standalone CLI there is nothing to scan; through npm it is a dev dependency.
- **HTMX:** a vendored `htmx.min.js` is invisible to every scanner here. Pin its version and watch its advisories, or install it through npm so `npm audit` covers it.

### What scanners cannot see: security areas

A scanner knows packages and code patterns, not your rules: who may read an order, which requests need a CSRF token. That part belongs in the plan. The classification records the security areas a change touches, and each one needs a task criterion `Security (<area>): …` that the code reviewer verifies ([classification contract](../contracts/classification.md)). For a GoTTH change, for example:

- `Security (web): hx-post, hx-put and hx-delete requests carry the CSRF token, verified by a test that gets 403 without it`
- `Security (authorization): the /orders/{id} fragment handler checks that the order belongs to the session, verified by a test with another user`. Fragment endpoints often miss the check that the full page does.
- `Security (web): no hx-on or inline attribute builds JavaScript from user data`

Scanners cover what can be checked objectively; criteria and the reviewer cover the application's own logic.

### Before you turn it on

1. **Pin the Go tools in the module** (Go 1.24 or later): `go get -tool golang.org/x/vuln/cmd/govulncheck` and `go get -tool github.com/securego/gosec/v2/cmd/gosec`. `go tool …` then runs the pinned versions with no global install. gitleaks is a separate binary.
2. **Use `gitleaks dir`, not `gitleaks git`.** Workers do not commit, so a workflow's changes are only in the working tree.
3. **Keep `.env` out of the secret scan.** Your local `.env` holds real secrets and would fail every workflow. Exclude it, `node_modules/` and build output with a path allowlist in `.gitleaks.toml`.
4. **Clear the backlog first.** Run `make -k security` once, and fix or baseline what it finds (`gitleaks --baseline-path`, a justified `#nosec`, a higher `--audit-level`). Otherwise an old finding blocks every workflow until you accept the risk again.
5. **Network and time.** `govulncheck` and `npm audit` query online databases. The command has `validation.timeoutSeconds` (600 by default).

## End-to-end tests

`validation.commands.e2e` runs your end-to-end suite (Playwright, Cypress, Maestro, Detox…) and checks what a user sees and does, not just the code (ADR-0022). Fabwright runs it as one command, records the exit code, and records the evidence files it wrote. An acceptance criterion checked by an e2e test is reported `met` only when that run passed. Without it, the criterion is `not_verifiable`.

### What the command must do

- **Start and stop everything it needs.** Fabwright never starts a dev server, database or simulator, and never leaves one running. Use your tool's own lifecycle: Playwright's `webServer`, Cypress with `start-server-and-test`.
- **Run headless and never wait for input.** A command that opens a browser window or a report server never returns, and the workflow hangs until the timeout.
- **Exit non-zero on any failure**, including a server that did not start.
- **Finish within 10 minutes.** The Bash tool stops a foreground call at 10 minutes, so `validation.timeoutSeconds` above 600 does not help. Scope a longer suite for workflows, for example with `--grep @smoke` or a single project, and run the full suite in CI.

### Playwright

`package.json`:

```json
"scripts": { "test:e2e": "playwright test" }
```

`playwright.config.ts`:

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // 'never' matters: the default opens a report server on failure and the command never returns.
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
  },
});
```

`.fabwright/config.json`:

```json
{ "schemaVersion": 1, "validation": { "commands": { "e2e": "npm run test:e2e" } } }
```

`init` proposes it by itself from a `test:e2e`, `e2e` or `e2e:test` script, or an `e2e` or `test-e2e` Makefile target. It never proposes a script named after the tool (`playwright`, `cypress`).

The orchestrator then records the run with its evidence:

```bash
fabwright-state validation <id> --kind e2e --command 'npm run test:e2e' --status failed --exit 1 --artifact playwright-report --artifact test-results
```

The final report lists `playwright-report` and `test-results` next to the e2e row. Open them with `npx playwright show-report` and `npx playwright show-trace`. Keep both folders in `.gitignore`: they are local evidence, and Fabwright does not commit them.

### Other tools

- **Cypress:** `"test:e2e": "start-server-and-test dev http://localhost:3000 'cypress run'"`. `cypress run` is headless by default; record `cypress/screenshots` and `cypress/videos`.
- **React Native / Expo:** Maestro (`maestro test .maestro/`) or Detox, when the machine has a simulator or emulator running. The command still has to exit on its own, and Fabwright never boots the simulator.

### New pages get an e2e test

With `e2e` configured, a request that creates or changes a page or a user flow gets at least one acceptance criterion verified by an e2e test written in the same workflow, usually by the qa-worker, in your suite's folder and style. Otherwise the suite could pass without ever opening the new page. If the suite cannot reach the page without new infrastructure (a backend its `webServer` does not start, a sign-in with no fixture), the plan says so under Risks instead of adding that infrastructure.

### When to run it

`e2e` is in `final` by default: it runs once, at the end of each workflow. Reviewers never run it, because it starts servers and writes reports. During review, e2e criteria are `not_verifiable`, and the final report marks them `met` when the final run passes. If the suite takes under a minute, add it to `preReview` so the reviewers see the result:

```json
"validation": { "commands": { "e2e": "npm run test:e2e" }, "preReview": ["lint", "typecheck", "test", "e2e"] }
```

## Verifier: checking the running app

The `verifier` is a read-only agent that opens your running web app in a headless browser through the Playwright MCP server (ADR-0023). It follows the steps the plan gives it, and saves a snapshot and a screenshot for each criterion. What it returns is a model's observation, not a test result. The final report lists it in its own section, *Observed in the running app (agent check, not a test)*.

### When it helps

- The project has no e2e suite, or the suite does not reach the new page.
- States that tests rarely cover: an empty list, an error message, long text, a layout.
- Design notes: the states in `design/D<n>.md`, compared with screenshots of the app.

It does not replace tests. A criterion that a test can check gets a test, and an e2e test when `validation.commands.e2e` is configured ([End-to-end tests](#end-to-end-tests)). It does not work on React Native/Expo apps: the server drives browsers, not simulators.

### Who decides

You do not ask for it. The orchestrator decides while planning, and marks a criterion `verified by verifier: <start path>; <steps>; expect <state>` when all of these hold:

- the `verifier` role is enabled (it is by default);
- its session has the Playwright MCP browser tools;
- the criterion is about what a user sees or does on a web page;
- no unit, component or e2e test in the plan checks it.

When they hold, every such criterion goes to the verifier, not a sample: a request that names several pages gets one criterion per page. A test of a hook or provider does not count for a page it never renders. Without the server installed, nothing changes. The plan's *Validation strategy* says which criteria the verifier checks.

### Setting it up

Run `/fabwright:init --verifier`. It asks where your app runs and whether the pages need a sign-in, shows one plan, and after you approve it (ADR-0031):

- sets `verification.baseUrl` and `verification.secretNames`;
- creates `.fabwright/playwright-mcp/secrets/verifier.env` with a `REPLACE_ME` placeholder per name, if you asked for a sign-in;
- registers the Playwright MCP server for you in this repository (`claude mcp add -s local`). A server you already have keeps its arguments and gains the missing ones.

Then replace the placeholders in your editor and restart Claude Code. `/fabwright:init --status` says which piece is still missing. From a shell:

```bash
fabwright-install verifier --base-url http://localhost:3000 --secret-names TEST_USER_EMAIL,TEST_USER_PASSWORD
fabwright-install verifier --base-url http://localhost:3000 --secret-names TEST_USER_EMAIL,TEST_USER_PASSWORD --apply --plan-hash <hash>
fabwright-install verifier --check
```

Add `--no-server` to get the `claude mcp` commands printed instead of run. The next two sections explain each piece, for setting it up by hand.

### Installing the server

By hand, from the repository root:

```bash
claude mcp add playwright -- npx @playwright/mcp@latest --headless --isolated --output-dir .fabwright/playwright-mcp
```

- `--headless`: the browser opens no window on your screen. Without it, a window opens at every check.
- `--isolated`: the browser profile lives in memory, so no cookies or storage are kept between sessions.
- `--output-dir`: where the server writes its own files. Without it, each navigation leaves files in `.playwright-mcp/` at the repository root. `init` adds `.fabwright/playwright-mcp/` to `.gitignore`. A relative path resolves against the folder Claude Code runs in, so start Claude Code in the repository root, or give an absolute path.
- Keep the name `playwright`. The verifier's tool list names `mcp__playwright__…` tools, so under another name it finds no browser and reports `blocked`.
- `@latest` follows new server versions. Fabwright was tested with `@playwright/mcp@0.0.87`; pin that version if a newer one misbehaves.

The server's own `--allowed-origins` flag is not a security boundary, as its help says. Fabwright limits navigation with its own guard ([Security](security.md#browser-verifier)).

### Pages behind a sign-in

The verifier's browser is not yours: the session in your own browser does not carry over. Fabwright never passes a password to the verifier, and it refuses a test account pasted into the conversation, since it would stay in the session transcript (ADR-0025). There are two ways to give the verifier a session. Use a test account with disposable data in both, never a real user's account.

**Secrets the server fills in (recommended).** The verifier signs in through your sign-in form, typing only the *names* of the secrets. The Playwright MCP server replaces each name with its value, and the value appears neither in the verifier's tool calls nor in what the server returns (ADR-0029). You set it up once, and nothing expires. `/fabwright:init --verifier` does steps 1 to 3 for you ([Setting it up](#setting-it-up)); by hand:

1. Write the test account in a dotenv file. The path below is already ignored by git after `init` and protected by the default `security.protectedPaths` (`**/secrets/**`), so agents are denied reading it:

   ```bash
   mkdir -p .fabwright/playwright-mcp/secrets
   printf 'TEST_USER_EMAIL=qa@example.com\nTEST_USER_PASSWORD=change-me\n' > .fabwright/playwright-mcp/secrets/verifier.env
   ```

   Edit the values in your editor rather than in the conversation. Create the file before step 2: the server does not start if it is missing.
2. Add `--secrets` to the server. If it is already installed, remove it first with `claude mcp remove playwright`:

   ```bash
   claude mcp add playwright -- npx @playwright/mcp@latest --headless --isolated --output-dir .fabwright/playwright-mcp --secrets .fabwright/playwright-mcp/secrets/verifier.env
   ```
3. List the names, never the values, in `.fabwright/config.json`:

   ```json
   "verification": { "secretNames": ["TEST_USER_EMAIL", "TEST_USER_PASSWORD"] }
   ```
4. Restart Claude Code.

A hook lets the verifier type into a field labelled as a password only when the text is exactly one of those names. The plan records the sign-in steps (the path, which name goes in which field, the button) and a signed-in check. The verifier signs in at the start of every run, which takes about four browser calls out of `callBudget`. The server hides the values in the text it returns, but not in screenshots: a page that shows the account's email shows it in the screenshot too.

This does not work for sign-ins the verifier cannot type: 2FA, SSO, or a sign-in on another site.

**A saved session (storage state).** For those cases, sign in by hand once and give the server the saved session:

```bash
npx playwright codegen --save-storage=.fabwright/playwright-mcp/secrets/storage-state.json http://localhost:3000/login
```

Sign in in the window it opens, then close it. Add `--storage-state .fabwright/playwright-mcp/secrets/storage-state.json` next to `--isolated` in the server's arguments and restart Claude Code. The file works like a password: keep it out of git (the path above already is). When the session expires, the verifier reports `blocked` ("preflight: not signed in"), and you save it again.

When a plan has criteria on signed-in pages, the plan approval asks which of these you want: secrets, a storage state, moving the criteria to a public page or a test, or no verifier for them. The plan then records a signed-in check, a page that shows something only when signed in, which the verifier opens before the criteria.

### Configuring

```json
"verification": {
  "baseUrl": "http://localhost:3000",
  "allowedOrigins": ["http://localhost:*", "http://127.0.0.1:*"],
  "callBudget": 30,
  "secretNames": []
}
```

- `baseUrl`: where your app runs. If it is not set, the orchestrator asks you together with the plan approval, or, in QUICK, when it is about to run the verifier.
- `allowedOrigins`: the origins the verifier may open, as `scheme://host`, with an optional port or `*` for any port. The default allows loopback only. `baseUrl` must match one of them, or the config is rejected. Add a staging host only if its data is disposable.
- `callBudget`: about how many browser calls one run may make (5–200). Past it, the remaining criteria are `not_verifiable`.
- `secretNames`: the names of the secrets in the server's `--secrets` file that the verifier may type into a sign-in field ([Pages behind a sign-in](#pages-behind-a-sign-in)). Upper case, digits and underscores, 3 to 64 characters, at most 10. Never the values.
- To turn the verifier off: `"roles": { "verifier": { "enabled": false } }`.

### Running the app

Fabwright never starts your app. Start the dev server yourself before the workflow reaches integrating; the plan says when it is needed. If the app is not reachable, the run is `blocked`. The orchestrator then asks you to start the app and run the verifier again, or to go on without verification, which needs your approval.

Use local or disposable data. When a step submits a form or creates an item, the change is real.

**A dev server running from the same checkout** serves the build output in that checkout (`.next/`, `dist/`). A production build there replaces it, and the dev server then answers 404 for its scripts. So, when the verifier runs, Fabwright runs `build` and `e2e` after it, and the other final checks before it. Before each run, the verifier does a short preflight: the page renders without failed script loads, and, for signed-in pages, the signed-in check passes. If it fails, the run is `blocked` with the reason, and after two runs in a row that observed nothing, the orchestrator stops and asks what you want to do.

### What you get

- The note `.fabwright/workflows/<id>/evidence/V<n>.md` and, for each criterion, `evidence/V<n>/<slug>.md` (the page snapshot) and `<slug>.png` (the screenshot). They stay in `.fabwright/workflows/`, which is not committed by default.
- An `observed` criterion is reported `met`, with its evidence.
- A `not_observed` criterion opens an issue and blocks completion. Either it is fixed, and the verifier runs again after the fix, or you accept it as a risk.
- Console errors and failed requests the verifier saw are listed as leads to look into, not as findings.

## Merge rules

- Objects merge key by key.
- Arrays and scalars replace the default. For example, setting `protectedPaths` replaces the whole default list.

Semantic checks:
- `fullSpec > standard`;
- every enabled role has an agent;
- at least one reviewer is enabled;
- validation lists name known kinds.
