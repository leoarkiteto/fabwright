# Changelog

What changed for people who use the plugin, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions before 1.0 are betas and may change behaviour in any release. Dates are the dates of the git tags; 0.8.0-beta was never tagged, so it carries its commit date.

Evidence for each release (evals, real sessions, costs) is in the [testing guide](docs/guide/testing.md), [`docs/research/`](docs/research/) and the [GitHub releases](https://github.com/leoarkiteto/fabwright/releases).

## [Unreleased]

### Changed

- **FULL-SPEC discovery no longer needs `/grill-with-docs`.** Fabwright now interviews you itself by default. The interview also keeps your domain documents: terms you settle go to `GLOSSARY.md`, and decisions that are hard to reverse become ADRs. It challenges terms that conflict with the glossary and tests your rules with concrete cases. The method is adapted from Matt Pocock's `grilling` and `domain-modeling` skills (MIT). If you use `/grill-with-docs` and want to keep it, set `"discovery": { "provider": "grill-with-docs" }` in `.fabwright/config.json`. The new text has not been tried in a real session yet ([ADR-0043](docs/adr/0043-run-discovery-as-a-native-interview-by-default.md)).

### Added

- **Unattended runs, off by default.** For a service that starts Fabwright on its own, `fabwright-state autonomy on` lets a policy approve STANDARD plans and deliveries that open a draft pull request. FULL-SPEC, open questions, security areas, low confidence, accepted risks and merging still wait for you, and the pull request says that nobody read the plan. Only you can turn it on, per checkout and outside Claude Code. It has unit and CLI tests, and two real issues were delivered with it ([ADR-0042](docs/adr/0042-let-a-policy-approve-plans-and-delivery-in-unattended-runs.md)).

### Fixed

- **`/fabwright:deliver` left out the glossary and ADRs written during discovery.** No task declares them, so they were listed as not committed. They are now part of the delivery when the workflow had a discovery (ADR-0043).
- **`red-check` and `probe` with `go -C DIR test`.** The monorepo guide recommends this form, but both commands passed file names to Go, which takes packages. `probe` always failed and `red-check` always ended as `not_run` (ADR-0027).
- **Fewer permission prompts in `/fabwright:deliver`.** Claude is now told to run each `fabwright-state` command alone. In one real run it added other commands to the delivery, and Claude Code asked for permission.

## [0.18.0-beta] - 2026-12-22

### Changed

- **A case the plan leaves out is checked, not predicted.** Fabwright could tell you that a case it left out would stay as it is, without trying it, and the change could make it worse. Now the plan says what the case does today and gives it a criterion, `Unchanged (<case>): …`, that quotes the exact result. A case that was run before the change is run again after it, with the same steps, and one that could only be read is reported as `not_verifiable`, never as met. Reviewers are also told to test the way a user would, not only through an inner function. In two real runs of a first version, one caught and fixed a defect this way and the other missed it; the rules about repeating, reading and quoting were added after that, and their effect has not been measured ([ADR-0041](docs/adr/0041-check-the-cases-a-plan-leaves-out.md)).

### Fixed

- **`red-check` and `probe` on Python projects.** With the project installed in its own `.venv` in editable mode, the tests imported your changed code even when the old code was wanted. `red-check` could say that a good regression test does not detect the bug, and `probe` could call a new defect an old one. An environment outside the repository (Poetry's default, Conda) is still not covered (ADR-0027).

## [0.17.0-beta] - 2026-12-22

### Added

- **You are told when a workflow changes a test that was already there.** Rewriting an assertion makes the suite pass without showing that the old behaviour still holds. Fabwright now lists existing tests that were rewritten, removed or turned off, gives the list to the reviewer, and does not complete the workflow until the final report explains each one. Added tests are not listed. It checks that a reason is given, not that it is a good one (ADR-0038).

- **The code reviewer can test the change instead of only reading it.** It writes small tests for cases yours do not cover, and the new `fabwright-state probe` runs them in a scratch copy with your approved test command, with and without the change. Your files are not touched. In the two runs measured, reviewers used it every time and it caught a bug the test suite missed. It can also add review rounds; its effect on cost is not established yet ([ADR-0039](docs/adr/0039-reviewers-run-probes-and-hold-the-plan-to-the-request.md)).

### Changed

- **What your request decides stands, even when the plan says otherwise.** If Fabwright wants to depart from an explicit decision in your request, it asks you in the plan approval. The reviewer treats an unasked departure as a required fix (ADR-0039).
- **STANDARD workflows waste a little less.** Reviewers' reports are saved by a hook instead of being written out again by the orchestrator, and are no longer sent back over the label of a command. When the extra round only added tests, Fabwright checks that they pass and fail without the change instead of paying for a second review. Expect a few percent, not a big drop: most of the cost is the reviews themselves ([ADR-0040](docs/adr/0040-spend-a-review-only-where-one-is-needed.md)).
- **A lint or typecheck failure you already had no longer stops the workflow.** If the check fails with the same output on the commit the workflow started from, Fabwright records an issue, names it in the final report and goes on. Failing tests still stop and ask (ADR-0040).
- **Versions before 0.17 cannot open some 0.17 workflows.** They reject the state of a workflow in which 0.17 skipped a review or let an old lint failure pass. If several people work on the same workflows, update everyone. (Added to this entry after the release.)

### Fixed

- **The review after the extra round asked for the architecture review again.** Only the code review is needed there, as ADR-0024 says.
- **`red-check` refuses test files separated by a space.** It took the first and ignored the rest without saying so. Separate them with commas.

## [0.16.0-beta] - 2026-12-22

### Changed

- **A QUICK change to shared code now gets an independent code review.** Before, QUICK was reviewed only when a risk dimension scored 2. The new policy value `on_shared_code`, the default of `review.code.quick`, also asks for a review when `regressionRisk` scored 1. In every mode, the orchestrator now looks for other implementations and wrappers of shared code when it plans, and reviewers check for them. One that would defeat the change goes into the scope, or becomes a question to you in the plan approval, instead of a line under "Out". These QUICK workflows cost more and take longer: on the one task measured, $1.30 to $1.56 instead of about $0.40, and all three runs were correct where earlier ones were not. To keep the old behaviour, set `review.code.quick` to `on_risk`. Versions before this one reject a config that uses `on_shared_code` ([ADR-0037](docs/adr/0037-review-quick-changes-to-shared-code.md)).

### Fixed

- **`red-check` could damage your `node_modules` in a pnpm project.** Recent pnpm versions install by themselves before running a script. In the scratch copy, that install could follow the link to your real `node_modules` and leave its packages pointing at a folder that is then deleted. `red-check` now turns that install off, and the equivalent sync of `uv run`. If packages went missing after a bug-fix workflow, run `pnpm install` again ([ADR-0027](docs/adr/0027-red-check-proves-regression-tests-in-a-scratch-copy.md), amendment).
- **`red-check` works with `go test`.** It passed test files to a command that takes packages, so a Go regression test was always reported as not proven. It now runs the packages of the given files, limited to their tests.

## [0.15.0-beta] - 2026-12-17

### Security

- **The command guard recognises many forms it let through:** a program given by path or behind `timeout`, `env`, `xargs`, `npx` or a shell keyword (`/usr/bin/git push`, `npx vercel deploy`), recursive deletes outside the repository, `find -delete`, `gh` commands that merge, release or delete, deploy scripts, and database resets. Secret files are also protected from `Grep`, shell globs (`cat .env*`), `curl -d @.env` and upper-case names, and your own credentials outside the repository (`~/.ssh` keys, `~/.aws/credentials`) are protected too. It is still a best-effort net, not a sandbox, and the README now says so. A command you relied on may now be denied during a workflow; run it yourself, or see [troubleshooting](docs/guide/troubleshooting.md).
- **A corrupt workflow manifest no longer turns the guards off** ([ADR-0011](docs/adr/0011-workflow-guards-deny-and-fail-open.md), amendment).
- **Validation commands need your approval once per checkout.** They come from `.fabwright/config.json`, which a cloned repository can bring, and they ran without a prompt. Existing repositories are asked once too. `fabwright-state approve-commands` approves them ahead of a headless session ([ADR-0034](docs/adr/0034-the-user-confirms-validation-commands-and-claimed-approvals.md)).
- **Claude Code asks you to confirm every `--user-approved`,** the flag with which Claude says you accepted a risk, cancelled or deleted a workflow. Run `/fabwright:init` again to add the matching ask rule.
- **The command guard sees through more hidden forms:** git aliases (`git -c alias.p=push p`, `git config alias.p push`), a git subcommand from a variable, `$(…)`, backticks or `xargs` input, a program from a variable followed by `push` or `deploy`, and commands inside code passed to `python -c`, `node -e`, `perl -e`, `ruby -e` and similar.
- **A workflow can no longer commit.** The rule was only in the instructions; now the guard denies `git commit`, `merge`, `rebase`, `cherry-pick`, `revert`, `am` and tagging while a workflow is active. `/fabwright:deliver` still commits after the workflow completes, and `security.allowGitPush: true` lifts this rule too ([ADR-0033](docs/adr/0033-deliver-a-completed-workflow-as-a-branch-and-pull-request.md), amendment).
- **More secret files are protected by default:** `.dev.vars`, `.git-credentials`, Terraform state, `*.p12`, `*.pfx`, `*.jks`, `*.keystore` and `service-account*.json`. Credentials in your home folder (`~/.npmrc`, `~/.docker/config.json`, `~/.kube/config` and the others) are now protected when the path is written in full (`/Users/you/.npmrc`), not only as `~/…`. If your config sets `security.protectedPaths`, it replaces the defaults: add the new entries yourself.

### Changed

- **A request that mentions an image Fabwright cannot see** (one that did not attach, for example) gets the same answer as a pasted one: it says so and asks you to save the image in the repository, instead of building from a guess. For a pasted image, it now tells you why it needs the file.
- When you offer a test account for the verifier, the orchestrator declines it without repeating the email or the password, and says why a signed-in session comes only from the Playwright MCP server's configuration.
- A task that runs again only because a task it depends on changed (a reopened dependant) now keeps its mode's effort level instead of being raised one level. It has not failed and no review asked it for changes; it re-checks its work against the change, and often changes nothing. A retry after a failure, rework and polish are still raised ([ADR-0018](docs/adr/0018-raise-effort-on-retry.md), amendment).
- **Each review round starts with `fabwright-state review-start`.** One call prints the round, the reviewers to launch with their model and effort, and the implementers for the brief, and records the working tree file by file. `fabwright-state review` then refuses a report if any file changed, including an extra edit to a file the workers had already changed, which the old `git status` comparison missed. The orchestrator makes about two fewer calls per round ([ADR-0036](docs/adr/0036-fabwright-state-checks-that-reviewers-left-the-tree-unchanged.md)).
- **Less context for the orchestrator.** The end-of-workflow steps are a guide of their own (`workflows/finish`), so STANDARD and FULL-SPEC no longer load the whole QUICK playbook (10 KB) to finish, and load it with the final report template in one call. `fabwright-state config` prints one line per setting, about half the size; `config --full` prints the JSON as before. Not yet measured in a real run.

### Fixed

- After a review approved a change with findings to polish, the orchestrator could apply the fix itself and integrate without a new review, so the code delivered was not the code reviewed. Now `fabwright-state start --orchestrator` refuses a task a worker implemented once a review round has run: the fix goes back to the worker, on its model. The workflow cannot move to `integrating` until a code review of the fix is recorded, unless you accept the risk. That round needs the code review only, even when the first round also had an architecture review ([ADR-0024](docs/adr/0024-fix-non-required-findings-in-one-extra-round.md), amendment).
- **Parallel `fabwright-state` calls could lose writes.** Claude Code runs tool calls in parallel, and two commands that changed the same manifest at once kept only one change: 10 parallel `issue` calls kept 5, with no error. Commands that change state now take a lock, `.fabwright/state.lock`, and the long ones (`run-validation`, `red-check`, `deliver`) take it only around each write ([ADR-0035](docs/adr/0035-serialise-fabwright-state-writes-with-a-lock.md)).
- The README and the installation guide asked for Claude Code 2.1.319, but the plugin requires 2.1.323.

## [0.14.0-beta] - 2026-12-15

### Added

- A role in `.fabwright/config.json` can have a `description` (up to 300 characters) that says what it owns. The orchestrator chooses the worker for each task by it, so a worker role you add is no longer judged by its name alone. The four built-in workers have one by default. Versions before 0.14 reject a config that uses this key and fall back to the defaults, so update everyone on the repository before you add it.
- A guide to customizing Fabwright: adding your own workers, replacing built-in agents, turning parts off and sharing agents between repositories ([Customize Fabwright](docs/guide/customize.md)).

## [0.13.0-beta] - 2026-12-15

### Added

- `/fabwright:deliver [id]` turns a completed workflow into a branch, one commit, a push and a draft pull request, after you approve its plan. It commits only the files the workflow's tasks changed, leaving out files that already had changes before the workflow, undeclared changes (unless you add them) and protected paths. It creates a branch when you are on the default branch or a protected one, never pushes with force, and opens the PR with `gh` or `glab` when the remote is on GitHub or GitLab and the CLI is signed in. Otherwise it saves the PR title and body for you to paste. The PR description comes from the final report, which gets a Delivery section with the branch, commit and link. If a step fails, running it again finishes only what is left. Settings: `delivery` in `.fabwright/config.json`. CLI: `fabwright-state deliver` ([ADR-0033](docs/adr/0033-deliver-a-completed-workflow-as-a-branch-and-pull-request.md)).
- A ticket reference: `/fabwright:start --ref SPK-994 …`, or the key `/fabwright:deliver` proposes from the request. It goes into the branch name and the PR title, so Linear, Jira and GitHub link the PR through their own git integration. Fabwright calls no tracker. CLI: `fabwright-state new --ref`, `fabwright-state ref`.
- `/fabwright:init --verifier` sets up the browser verifier in one approved step. It proposes `verification.baseUrl` from your dev server's port, sets `verification.secretNames`, creates `.fabwright/playwright-mcp/secrets/verifier.env` with placeholders, and registers the Playwright MCP server with the right arguments, keeping the ones you already had. You fill in the test account and restart Claude Code. `/fabwright:init` offers it when it finds the server. CLI: `fabwright-install verifier`, with `--check` to see which piece is missing and `--no-server` to run the `claude mcp` commands yourself ([ADR-0031](docs/adr/0031-set-up-the-verifier-in-one-approved-step.md)).
- Workers follow your repository's own skills. When `.claude/skills/` holds skills for the code a task touches (for example how components, stories or tests are written), the orchestrator lists their `SKILL.md` paths in the worker brief without reading them itself, the worker reads and follows them, and the review brief lists them so reviewers check the change against them. Workers still cannot invoke skills; a step they cannot carry out is reported as a limitation. When the orchestrator writes the code itself, as in QUICK, it reads the skills that apply ([ADR-0032](docs/adr/0032-workers-read-project-skills-from-the-brief.md)).

### Changed

- `/fabwright:init` adds an ask rule, `Bash(fabwright-state deliver *--approve*)`, so Claude Code asks before an approved delivery plan commits and pushes, although `Bash(fabwright-state *)` is allowed. Run `/fabwright:init` again in a repository set up before this version to add it.
- A new workflow records the files that already had changes or were untracked when it started (`preexisting` in the manifest), so delivery leaves them out.
- At the end of a completed workflow, the summary points to `/fabwright:deliver`. The workflow itself still never commits or pushes.

## [0.12.0-beta] - 2026-12-14

### Added

- `/fabwright:archive` moves completed and cancelled workflows to `.fabwright/workflows/.archive/`, so they no longer crowd `/fabwright:status`. It asks first, skips workflows with unresolved issues unless you say otherwise, and can restore a workflow or delete it for good after a separate confirmation. CLI: `fabwright-state archive`, `restore`, `delete`, `list --archived` ([ADR-0030](docs/adr/0030-archive-finished-workflows-and-link-follow-ups.md)).
- Follow-ups are linked to the issues they fix. The request at the end of a final report now carries `--follows <workflow>:I1,I2`. While the new workflow runs, the earlier one shows the issues as being fixed there. When it completes, the issues become `resolved` in the earlier workflow, and its final report gets a "Follow-up status" section saying which workflow fixed them. `fabwright-state issues` and `/fabwright:status` list the unresolved issues of every workflow ([ADR-0030](docs/adr/0030-archive-finished-workflows-and-link-follow-ups.md)).
- The verifier can sign in to pages behind a login without a saved session. Put a test account in a dotenv file read by the Playwright MCP server (`--secrets .fabwright/playwright-mcp/secrets/verifier.env`) and list the names, not the values, in the new config key `verification.secretNames`. The verifier types only the names; the server fills in the values, which reach neither the transcript nor the briefs. You set it up once and nothing expires. Plan approval now offers this first; the storage state remains for 2FA, SSO and sign-ins on another site ([ADR-0029](docs/adr/0029-verifier-signs-in-with-server-side-secrets.md)).

### Changed

- The credential hook lets the verifier type into a field labelled as a password only when the text is exactly one of `verification.secretNames`. Any other text is still denied, and so is a test account pasted into the conversation. The brief guard no longer treats those names as credentials ([ADR-0025](docs/adr/0025-verifier-credential-ban-enforced-by-hooks.md), amended).
- The guides say Fabwright was tested with `@playwright/mcp@0.0.87` (was 0.0.86).
- The orchestrator checks each diagram against the text before recording a plan or spec, and shows the diagrams when it asks for your approval.

## [0.11.1-beta] - 2026-12-12

### Added

- Review findings have a `test-coverage` category, for a requirement or criterion that no test checks ([ADR-0028](docs/adr/0028-severity-floor-for-untested-criteria.md)).

### Changed

- A review report is rejected when a `testing` or `test-coverage` finding names a criterion of the workflow (a task's `requirementRefs`, or an `AC-n`, `FR-n`, `SC-n` in its criteria) with severity `low` or `info`, or without a `taskId` and a `suggestedChange`, or when that criterion is marked `met` while such a finding names it. The finding is then sent back to its task in the polish round, unless `review.fixNonRequired` is `never`. In the SPK-988 replay, "AC-5 has no test" was rated `low` and became a follow-up instead of being fixed. Untested behaviour that is not a named criterion is not checked ([ADR-0028](docs/adr/0028-severity-floor-for-untested-criteria.md)).
- Planning gives the verifier every criterion about a web page that no unit, component or e2e test covers, not a sample: one criterion per page the request names. A hook or provider test no longer counts for a page it never renders. When the criteria need more browser calls than `verification.callBudget`, the orchestrator says so with the plan approval. In the same replay, the plan sent only `/subscription` to the verifier; `/profile` and `/meal-planner` were not checked in the browser.

## [0.11.0-beta] - 2026-12-12

### Added

- `fabwright-state new` also writes the request, verbatim, to `.fabwright/workflows/<id>/request.md`. Worker and review briefs point to it instead of repeating the request; hooks deny edits to it as they do for the manifest.
- `fabwright-state tasks` warns about scope patterns that are probably wrong: a glob-escaped bracket (`[[]slug]`), or a literal path whose folder does not exist. Warnings do not refuse the plan.
- The verifier starts each run with a preflight: the page renders without failed script loads and, for signed-in pages, a signed-in check from the plan passes. A failed preflight ends the run as `blocked` with the reason. After two runs in a row that observed nothing, `next` tells the orchestrator to stop and ask.
- `fabwright-state run-validation <id> --set preReview|final` (or `--kinds lint,test`) runs the validation commands recorded when the workflow started, records each result with the full output in a log, and does not run again a kind that passed on the same working tree ([ADR-0026](docs/adr/0026-fabwright-state-runs-the-validation-commands.md)). The orchestrator uses it instead of one call to run and one to record each command.
- `fabwright-state start <id> <task>` routes the task and marks it running in one call; `fabwright-state guide` takes several names; `transition`, `task` and `report` print the next action.
- `fabwright-state red-check <id> --tests <file>` checks that a regression test fails without the fix: it runs the test command on that file in a scratch copy of the base commit, with the change (must pass) and without it (must fail), and records a `regression` result. Your checkout is never touched ([ADR-0027](docs/adr/0027-red-check-proves-regression-tests-in-a-scratch-copy.md)). Bug-fix plans get a criterion for it, and the orchestrator runs it before the review.
- `validation.env`: placeholder environment variables per validation kind (for example the dummy values CI uses for a build), set by `run-validation` for that command. Fabwright still never reads `.env` files. When a check fails only because of the local environment, the orchestrator says so and offers this as an option.
- The final report has a "When you open the PR" section: CI checks to watch, criteria not verified at runtime, and the issues worth pointing reviewers to. Fabwright still opens no pull request and updates no ticket.
- `scripts/eval-usage.mjs` counts the orchestrator's requests, cache reads and tool calls in a session transcript.
- Hooks enforce the verifier's credential ban ([ADR-0025](docs/adr/0025-verifier-credential-ban-enforced-by-hooks.md)): typing into a field labelled as a password, token, API key, one-time code or PIN is denied, and so is dispatching the verifier with a brief that contains credentials. The PreToolUse hook now also runs on `Agent` calls; outside a workflow it does nothing.

### Changed

- `transition completed` refuses a final report written before the last change to issues, validation results or verifier runs, and a report that does not mention every unresolved issue by ID. Rewrite the report and record it again with `fabwright-state artifact`.
- Scope patterns are documented where the orchestrator writes them: `**`, `*` and `?` only, brackets literal, so `app/[slug]/page.tsx` is written as it is.
- When the verifier runs, `build` and `e2e` run after it, and the other final checks before it. A production build no longer replaces the output of a dev server running from the same checkout before the verifier opens it ([ADR-0023, amendment](docs/adr/0023-verifier-observes-the-running-app-through-playwright-mcp.md)).
- When verifier criteria need a signed-in page, the plan approval asks how the verifier's browser gets a session, and says that your own browser session does not carry over. The orchestrator declines a test account pasted into the conversation.
- Numbered options are worded so that an answer cannot mean both "I did it" and "I chose it"; an ambiguous answer is confirmed first.
- The code reviewer also checks duplication the change adds, whether code sits where the repository's `CLAUDE.md` or rules put it, and what a removed or rewritten test used to protect. Review briefs quote those instructions, and plans name the shared types and helpers a change introduces.
- While a workflow is active, hooks deny the model's writes to `.fabwright/config.json`: it holds the validation commands that `run-validation` runs without a permission prompt, and the hook toggles. Edit it yourself. `run-validation` also refuses commands that changed since the workflow started unless you approve.

### Fixed

- A final report could say "COMPLETED" while the workflow waited on the user, after a refused completion. It is now refused until rewritten.
- A worker brief could point to a `request.md` that did not exist.
- The orchestrator could put a test account's credentials in the verifier's brief when the user offered them.
- A worker report touching a Next.js dynamic-route file was rejected when the scope escaped the brackets; the rejection now names the escaped scope as the cause, and `tasks` warns before any worker runs.

## [0.10.0-beta] - 2026-12-11

### Added

- MIT license.
- An approved review's non-required findings can be fixed before the workflow ends: by default, findings of severity `medium` or worse with a suggested change go back to their task once, followed by a new review round. **On by default**; it can add worker runs and a review to a workflow. `"review": { "fixNonRequired": "never" }` turns it off ([ADR-0024](docs/adr/0024-fix-non-required-findings-in-one-extra-round.md)).
- `fabwright-state new` records the current branch and warns about uncommitted changes to tracked files, which the review would read as part of the workflow's diff.

### Changed

- A review report with a `correctness` finding rated `low` or `info` is rejected: wrong behaviour is at least `medium`.
- Regression tests must fail with an assertion in bounded time. A hang or a crash no longer counts as proof.
- Plans need a criterion per transition when a change involves state with a lifecycle (login, logout, the same user again, another user), and the QA worker derives edge cases from the requirement.
- A missing `verification.baseUrl` no longer leads to skipping the verifier: the plan approval asks for the URL.
- The orchestrator stays on the checked-out branch unless you or the repository's instructions ask for another.

### Fixed

- The final report's follow-up request was always in Portuguese. It now uses the report's language.
- A FULL-SPEC workflow can no longer skip discovery and specification: `fabwright-state` refuses `planning` and `executing` until both are done. This was only a prompt rule before. A workflow that escalates to FULL-SPEC now goes `replanning → discovering`.

## [0.9.0-beta] - 2026-12-06

### Added

- End-to-end tests as a validation kind: `validation.commands.e2e` runs your suite at the end of every workflow, and `fabwright-state validation --artifact` records its reports as evidence. With e2e configured, a change to a page or user flow gets an e2e criterion ([ADR-0022](docs/adr/0022-end-to-end-tests-as-a-validation-kind.md)).
- A read-only `verifier` that opens the running web app through the Playwright MCP server, for criteria no test can check and for design states ([ADR-0023](docs/adr/0023-verifier-observes-the-running-app-through-playwright-mcp.md)).
- A completion gate: a criterion the verifier did not observe blocks completion until it is fixed or you accept the risk.
- A browser guard: during a workflow, only the verifier may use Playwright MCP tools, and it may navigate only to `verification.allowedOrigins`.

### Changed

- **The verifier is on by default**, so it can be used if you already have the Playwright MCP server. Turn it off with `"roles": { "verifier": { "enabled": false } }`.

## 0.8.0-beta - 2026-12-06

### Changed

- **Breaking:** AI Software Factory Kit is now Fabwright. Plugin, commands and agents are `fabwright`, the CLIs are `fabwright-state` and `fabwright-install`, and state lives in `.fabwright/` ([ADR-0021](docs/adr/0021-rename-to-fabwright.md)). See [upgrading from 0.7](docs/guide/installation.md#from-07-or-earlier-ai-software-factory-kit).

### Added

- `fabwright-install migrate`, run through `/fabwright:init`, moves an existing `.factory/` to `.fabwright/`.

Entries below use the names of their time (`factory-state`, `.factory/`).

## [0.7.0-beta] - 2026-12-06

### Added

- Security criteria: the classification records the security areas a change touches, and a plan needs a `Security (<area>)` criterion for each ([ADR-0020](docs/adr/0020-security-as-requirements-and-scanners.md)).
- `validation.commands.security` runs your scanners at the end of every workflow. A finding blocks completion unless you accept the risk.

### Changed

- A task that runs again gets one effort level more, once. Turn it off with `execution.raiseEffortOnRetry: false` ([ADR-0018](docs/adr/0018-raise-effort-on-retry.md)).
- Reopening a completed task also reopens the completed tasks that depend on it ([ADR-0019](docs/adr/0019-reopen-dependants-on-rework.md)).

## [0.6.0-beta] - 2026-12-04

### Added

- Subagent effort by role kind and workflow mode, set in the config ([ADR-0017](docs/adr/0017-effort-routed-by-workflow-mode.md)).
- A guide for running a workflow in its own worktree.

### Fixed

- The search for `.factory/` stops at the root of a linked worktree, so a worktree no longer uses the main checkout's workflows.

## [0.5.0-beta] - 2026-12-01

Requires Claude Code 2.1.323 or later.

### Added

- `/factory:status`, a read-only overview of the workflows.
- An invalid worker or reviewer report is sent back once, with the errors ([ADR-0015](docs/adr/0015-check-subagent-reports-at-subagent-stop.md)).
- Workers and reviewers get their contract in context when they start ([ADR-0016](docs/adr/0016-worker-contract-from-subagent-start.md)).
- A notice after compaction, so the orchestrator carries on with the active workflow.

### Fixed

- QUICK always dispatches a design brief when the request cites Figma or an image in the repository.
- `/factory:resume` follows the right procedure for escalation and replanning.

## [0.4.0-beta] - 2026-12-01

### Added

- A read-only `design-worker` that maps a Figma frame or an image in the repository onto the project's theme and components ([ADR-0014](docs/adr/0014-design-reference-from-read-only-design-worker.md)).
- `factory-state fetch-design-image` stores design screenshots.

### Changed

- Review independence is checked against everyone who implemented a task, not only the latest.

## [0.3.0-beta] - 2026-11-16

### Added

- A read-only `research-worker` for current external documentation ([ADR-0013](docs/adr/0013-read-only-researcher-for-external-docs.md)).
- An optional `discovery-permissions` component in `/factory:init`.
- Optional Mermaid diagrams in plans and specs.
- User guides in Brazilian Portuguese.

## [0.2.2-beta] - 2026-11-16

### Fixed

- The provider recorded as requested always comes from the current config.
- A blocked task, once resolved, goes back to its worker instead of being finished by the orchestrator.
- Workers and the orchestrator no longer use `cd` in monorepos.

## [0.2.1-beta] - 2026-11-16

### Added

- `factory-state issue-status` records how an issue was resolved.

### Fixed

- A workflow with failing validation can be completed when you approve it and the risk is recorded as accepted.

## [0.2.0-beta] - 2026-11-16

First tagged release: the QUICK, STANDARD and FULL-SPEC workflows, delegated workers, independent review, safety guards and `/factory:init`. It includes the fixes of the untagged 0.1.1 to 0.1.4, found by running the kit on a real project:

- The command guard treats heredoc bodies as data unless a shell runs them.
- A workflow can be cancelled, with your approval.
- Review findings that do not block completion are recorded as open issues.

[Unreleased]: https://github.com/leoarkiteto/fabwright/compare/v0.18.0-beta...HEAD
[0.18.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.17.0-beta...v0.18.0-beta
[0.17.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.16.0-beta...v0.17.0-beta
[0.16.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.15.0-beta...v0.16.0-beta
[0.15.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.14.0-beta...v0.15.0-beta
[0.14.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.13.0-beta...v0.14.0-beta
[0.13.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.12.0-beta...v0.13.0-beta
[0.12.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.11.1-beta...v0.12.0-beta
[0.11.1-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.11.0-beta...v0.11.1-beta
[0.11.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.10.0-beta...v0.11.0-beta
[0.10.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.9.0-beta...v0.10.0-beta
[0.9.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.7.0-beta...v0.9.0-beta
[0.7.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.6.0-beta...v0.7.0-beta
[0.6.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.5.0-beta...v0.6.0-beta
[0.5.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.4.0-beta...v0.5.0-beta
[0.4.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.3.0-beta...v0.4.0-beta
[0.3.0-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.2.2-beta...v0.3.0-beta
[0.2.2-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.2.1-beta...v0.2.2-beta
[0.2.1-beta]: https://github.com/leoarkiteto/fabwright/compare/v0.2.0-beta...v0.2.1-beta
[0.2.0-beta]: https://github.com/leoarkiteto/fabwright/releases/tag/v0.2.0-beta
