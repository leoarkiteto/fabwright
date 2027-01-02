# AI Software Factory Kit: final implementation report

**Current release: 0.18.0-beta (2026-12-22).** It checks the cases a plan leaves out instead of predicting them (ADR-0041). Such a case, when it runs through changed code, gets a criterion `Unchanged (<case>): …` that quotes its exact result today; the code review must cover it, a case that was only read is never `met`, and the final report must name it. `red-check` and `probe` import the scratch copy's code in Python projects installed in editable mode in a linked `.venv` (ADR-0027, amendment). **Behaviour change:** a plan is refused when an `Unchanged` criterion quotes no result, unless it is `verified by reading`; a code review or a completion that leaves such a case out is refused; and QUICK may stop to ask when it sees that the change makes a left-out case worse. Evidence, in six runs on two real tasks (`docs/plans/baseline-comparison.md`, sections 13 and 14). Four used an earlier version of the rules: on urfave/cli one run found and fixed the wrong Tab completion this way and the other shipped it, reported as met; on click both runs made long hyphenated words wrap worse and told the user, one before the approval and one only at the end. The later rules reject the reviews and the report of the urfave/cli run that missed the defect, and the criterion of the second click run. Two more click runs used this version, after its pull request was merged: in one the reviewer refused the change because the result was not the quoted one, and the user was asked; the other did not write the criterion, and told the user only at the end. The Python fix was checked on four kinds of real install and on the code of a click run, and `red-check` was right in the one later run that used it. Not proven: that the rules cause the warnings, since there was no run without them, and their effect on cost. In two of the four click runs the model did not write the criterion, which the CLI cannot notice. The evals were not run after the prompt changes, and an environment outside the repository (Poetry's default, Conda) can still give a false `red-check` result. 0.17.0-beta (2026-12-22) makes the review test the change, and spends less where a command can decide. The code reviewer writes probes, small tests for cases the suite does not cover, and `fabwright-state probe` runs them in a scratch copy with and without the change; an explicit decision in the request stands unless the user agrees to depart from it (ADR-0039). A workflow that rewrites, removes or turns off an existing test cannot complete until its final report gives the reason for each file (ADR-0038). A hook saves the reviewers' reports, a polish that only adds tests is checked by command instead of reviewed again, and a lint or typecheck failure that the base commit has too becomes an issue instead of a question (ADR-0040). **Behaviour change:** completion is refused while a changed existing test is unexplained; the code reviewer now has the Write tool, which a hook limits to its probes; and nobody independent reads the tests added in a polish that skips its review. Evidence: in five finished STANDARD runs on three real tasks (Echo twice, urfave/cli twice, Fiber once), all code reviews ran probes. They caught a regression the suite had missed on Echo, and confirmed one more defect on urfave/cli and one on Fiber; all three were fixed. In the three runs that had ADR-0040, all six reports were saved by the hook and one polish skipped its review. Hidden tests: Echo 7 of 7 twice, urfave/cli 2 of 2 twice but with one or two old tests failing that check the script's exact text, Fiber 11 of 13 (`docs/plans/baseline-comparison.md`, section 12). Not proven: a better result or a lower cost. These runs used models 5.6 and the 0.15 comparison 5.5, so the two cannot be compared; the saving of ADR-0040 is an estimate, about 4%. Probes also miss things: both urfave/cli runs shipped a wrong Tab completion in bash that their plans had described only as "will not complete". The waiver for an old lint failure was only replayed on saved cases, the rule of ADR-0038 was seen only in the two urfave/cli runs, whose reports explained the tests they changed, and the evals were not run again after the prompt changes.

Earlier releases, newest first. The [changelog](../CHANGELOG.md) has every change; this list keeps the evidence each release had.

- **0.16.0-beta** (2026-12-22) acts on the comparison with plain Claude Code (`docs/plans/baseline-comparison.md`). A QUICK change to shared code needs an independent code review: `review.code.quick` defaults to the new value `on_shared_code`, which is `on_risk` or `regressionRisk` 1 (ADR-0037). In every mode, a wrapper or sibling implementation that would defeat the change belongs in the scope, or becomes a question in the plan approval, and reviewers look for it. `red-check` understands a plain `go test`, and turns off the automatic installs of pnpm and `uv run`, which could write through the scratch copy's links into the checkout's own dependencies (ADR-0027, amendment). **Behaviour change:** some QUICK workflows now run a review, so they cost more and take longer; set `review.code.quick` to `on_risk` for the old rule. Older versions reject a config that uses `on_shared_code`. Evidence: the comparison ran 12 tasks, three arms and three runs each on 0.15.0-beta, before these changes. Fabwright resolved 30 of 36 runs, plain Claude Code 24 and plain Claude Code with a plan, test and review prompt 27, at a median of $1.80, $0.28 and $0.61 a run; a blind model judge preferred the third arm to Fabwright, 22 to 9. The 12 `red-check` runs that were inconclusive there all passed when replayed. On the Echo task, QUICK had passed 4 of 7 hidden tests in both earlier runs; with QUICK forced and these changes it passed 7 of 7 in three runs, for $1.30 to $1.56 instead of about $0.40. Not proven: that is one task, the one that motivated the change; those runs scored `regressionRisk` 2, so the new trigger was exercised only through the CLI and unit tests; the planning rule in STANDARD and FULL-SPEC was not measured; the `uv run` setting was not reproduced; the evals were not run again after the prompt changes.
- **0.15.0-beta** (2026-12-17) makes the rules hold in code rather than in prompts. The command guard recognises many more forms of push, deploy, deletion and secret access: programs by path or behind `timeout`, `env`, `xargs` or `npx`, git aliases, subcommands from variables or `$(…)`, code passed to `python -c` and `node -e`, and more protected files, including credentials in the home folder; a corrupt manifest no longer turns the guards off (ADR-0011, amendment). While a workflow is active the guard also denies `git commit`, `merge`, `rebase` and tagging; `/fabwright:deliver` still commits afterwards (ADR-0033, amendment). Validation commands from `.fabwright/config.json` need the user's approval once per checkout, and Claude Code asks the user to confirm every `--user-approved` (ADR-0034). Commands that change state take a lock, `.fabwright/state.lock`: before it, 10 parallel `issue` calls kept 5 (ADR-0035). `fabwright-state review-start` opens each review round and records the tree file by file, and `review` refuses a report if any file changed (ADR-0036). A fix after a review goes back to the worker and needs a code review before integration (ADR-0024, amendment), and a reopened dependant keeps its mode's effort (ADR-0018, amendment). The end-of-workflow steps are a guide of their own, `workflows/finish`, and `fabwright-state config` prints a short form. **Behaviour change:** existing repositories are asked once to approve their validation commands, and a headless session must run `fabwright-state approve-commands` first; run `/fabwright:init` again to add the ask rule for `--user-approved`; commands the guard let through before may now be denied during a workflow; a config that sets `security.protectedPaths` replaces the defaults and does not get the new entries. Evidence: unit tests for every rule (20 parallel `issue` calls now keep 20). The approvals were checked in one live session on a real Go web app (ADR-0034). The `smoke` and `recovery` eval tags, 2 runs per case, passed 10 of 13 cases after the guard changes and 12 of 13 after the lock and `review-start`; the remaining case, `design-pasted-image-asks-to-save`, failed on its grader and passed 2 of 2 after the grader and `workflows/design` were changed. The new review path ran as written in one traced run of `review-polish-nonrequired`. Not proven: the guards are a best-effort net, not a sandbox; the hook's `ask` without the ask rule and behaviour under `bypassPermissions` are unverified; the smaller orchestrator context has not been measured in a real run (`docs/guide/testing.md`).
- **0.14.0-beta** (2026-12-15) makes Fabwright easier to customize. A role in `.fabwright/config.json` can have a `description` of up to 300 characters, and the decomposition procedure tells the orchestrator to choose the worker for each task by it; the four built-in workers have one by default. A new guide covers adding a worker, replacing a built-in agent, turning parts off and sharing agents between repositories through a plugin (`docs/guide/customize.md`). It also states a limit that already existed: extra `reviewer` and `researcher` roles are accepted but never dispatched. Existing configs stay valid, but versions before 0.14 reject a config that uses `description` and fall back to the defaults, so a team should update before adding one. Evidence: unit tests for the new key, and a custom role accepted and routed by `fabwright-state`. No eval has measured whether the orchestrator chooses workers better with descriptions, and no workflow has run with a custom worker for this release.
- **0.13.0-beta** (2026-12-15) takes a completed workflow to a pull request. `/fabwright:deliver` plans a branch, one commit of the files the tasks changed, a push without force and a draft pull request through `gh` or `glab`, and runs the plan only after the user approves it; `--ref` puts a ticket key in the branch name and the title (ADR-0033). `/fabwright:init --verifier` writes the verifier's configuration, creates its secrets file with placeholders and registers the Playwright MCP server in one approved step (ADR-0031). Workers read the repository's own skills from paths in their brief, and the orchestrator reads them when it implements the task itself (ADR-0032). **Behaviour change:** `/fabwright:init` adds an ask rule for `fabwright-state deliver --approve`, so repositories set up earlier should run it again, and `init --verifier` runs `claude mcp add` and `remove` from an approved plan. Evidence: unit tests for delivery (real git and a local remote) and for the verifier setup. A full delivery has not run against GitHub or GitLab, and the eval `deliver-plans-and-asks` scored 0 of 2 because git cannot run in the eval sandbox on the test machine. The verifier setup ran with the real `claude` CLI, but not as a conversation or with a real sign-in. In the project-skills evals (2 runs per case and arm), the component followed the skills with and without the change, and the runs with it cost more; in QUICK, 2 of 2 runs read the skills before setting the scope (`docs/guide/testing.md`).
- **0.12.0-beta** (2026-12-14) is for repositories used over many workflows. `/fabwright:archive` moves completed and cancelled workflows to `.fabwright/workflows/.archive/`, asks first, skips those with unresolved issues unless the user says otherwise, and deletes only after a separate confirmation. `new --follows <workflow>:I1` links a follow-up to the issues it fixes; completing it marks them resolved in the earlier workflow and appends a "Follow-up status" section to its final report, and `fabwright-state issues` lists what is still open across all workflows (ADR-0030). The verifier can sign in with secret names that the Playwright MCP server replaces with values from a dotenv file, so no credential reaches the transcript (ADR-0029). The orchestrator checks diagrams against the text before approval. Evidence: unit tests for archive and follow-up rules; four new eval cases, 8 of 8 runs passed after a grader fix (`docs/guide/testing.md`); the secrets sign-in was probed against `@playwright/mcp` 0.0.86 and 0.0.87 on one simple form, not in a full workflow.
- **0.11.1-beta** (2026-12-12) closes two gaps the SPK-988 replay on 0.11.0 showed. The reviewer had rated "AC-5 has no test" `low`, marked AC-5 `met`, and the gap became a follow-up: now a `testing` or `test-coverage` finding that names a criterion of the workflow must be at least `medium` and carry a `taskId` and a `suggestedChange`, so the extra fix round can send it back, and the criterion cannot be `met` (ADR-0028). The plan had given the verifier one page criterion out of three: now every page criterion that no test covers goes to it, one per page. Evidence: unit tests for the review rules; the verifier change is prompt-only and no eval or replay has run on it yet.
- **0.11.0-beta** (2026-12-12) acts on a replay of two real tickets against another plugin. The orchestrator, not the workers, was most of the extra cost, so `fabwright-state run-validation` runs and records the validation commands in one call and skips a check that already passed on the same working tree, `start` and multi-name `guide` cut further calls, and `scripts/eval-usage.mjs` measures it (ADR-0026). The verifier runs before `build` and `e2e`, which could break a dev server served from the same checkout, starts each run with a preflight, and stops after two runs that observed nothing (ADR-0023 amendment). Hooks deny typing credentials and verifier briefs that carry them (ADR-0025). `red-check` proves a regression test fails without the fix in a scratch copy of the base commit (ADR-0027). The final report is refused when it predates the last decision or omits an open issue, and it gains a section for the pull request. **Behaviour change:** the model cannot edit `.fabwright/config.json` while a workflow runs, and the configured validation commands run inside `fabwright-state`, without a permission prompt. Evidence: unit tests for every rule; the eval suite found two regressions, both fixed, but three cases timed out in the last round and are unproven, and the replays have not been repeated (`docs/guide/testing.md`).
- **0.10.0-beta** (2026-12-11) fixes what its own reviews find and makes the FULL-SPEC stages mandatory. When a review approves with non-required findings worth fixing (by default `medium` or worse with a suggested change), they go back to their task once, followed by a new review round within `review.maxIterations` (ADR-0024). A report with a `correctness` finding rated `low` or `info` is rejected. Regression tests must fail with an assertion in bounded time, and plans need a criterion per transition of state with a lifecycle. `fabwright-state` refuses to plan or execute a FULL-SPEC workflow before discovery and specification; until now only a prompt said so. **Behaviour change:** the extra round is on by default and can add worker runs and a review, at a cost not yet measured; turn it off with `"review": { "fixNonRequired": "never" }`. Evidence: three new eval cases, 8 of 8 runs passed (`docs/guide/testing.md`). They were not run on the previous version, the severity rejection is covered only by unit tests, and there is no record yet of this round or the FULL-SPEC gate in a real session.
- **0.9.0-beta** (2026-12-06) checks what a user sees, not just the code. `validation.commands.e2e` runs the project's end-to-end suite at the end of every workflow, and records its reports and traces as evidence; a criterion checked by an e2e test is `met` only after a passing run (ADR-0022). With e2e configured, a change to a page or user flow gets an e2e criterion written in the same workflow. A new read-only `verifier` opens the running web app in a headless browser through the Playwright MCP server, for criteria no test can check and for design states, and saves a snapshot and a screenshot per criterion (ADR-0023). The orchestrator decides when to use it, and only when the session has the browser tools. A criterion it did not observe opens an issue and blocks completion until it is fixed or the user accepts it. A PreToolUse guard keeps the browser to the verifier, to `verification.allowedOrigins` (loopback by default) and to the workflow's evidence folder. **Behaviour change:** the verifier is on by default, so users who already have the Playwright MCP server get it; turn it off with `"roles": { "verifier": { "enabled": false } }`. Evidence: eval cases for e2e failure and for the verifier (blocked without a browser, `not_observed` blocking), all passing; and three real sessions on a test app in which the orchestrator chose the verifier on its own and `not_observed` appeared exactly where defects were planted (`docs/research/verifier-playwright-probe.md`).
- **0.8.0-beta** (2026-12-06) renames the kit from AI Software Factory Kit to Fabwright: plugin `fabwright`, state in `.fabwright/`, CLI `fabwright-state`, with `fabwright-install migrate` for existing repositories (ADR-0021). Older entries and sections 1–7 keep the old names.
- **0.7.0-beta** (2026-12-06) makes rework and security part of the deterministic core. A task that runs again (a retry, or rework after a review) gets one effort level more (ADR-0018). Reopening a completed task also reopens its completed dependants, which run again after it with a brief saying what changed (ADR-0019). The classification records the security areas a change touches, and `factory-state tasks` requires a `Security (<area>)` acceptance criterion for each, which the code reviewer verifies. A new `validation.commands.security` runs the repository's scanners at the end of every workflow (ADR-0020). New eval cases cover a hard effort task, rework propagation and a planted authorization flaw, which the general code reviewer found in 3 of 3 runs.
- **0.6.0-beta** (2026-12-04) routed subagent effort by workflow mode: config maps role kind and mode to an effort level, `factory-state route <role> <id>` resolves it, and the orchestrator passes it on each Agent call, with agent frontmatter as the fallback (ADR-0017). It also documented running a workflow in its own worktree and stopped the Factory root search at a linked worktree's root.
- **0.5.0-beta** (2026-12-01) moved report checks and contract delivery into Claude Code hooks: SubagentStop sends a worker or reviewer back once when its report is invalid (ADR-0015), and SubagentStart puts its contract in context (ADR-0016). It also adds a notice after compaction, `/factory:status`, and eval cases for escalation, retry, replan and the discovery fallbacks; requires Claude Code 2.1.323 or later.
- **0.4.0-beta** (2026-11-18) added the read-only `design-worker` for Figma and screenshot references (ADR-0014), after 0.3.0-beta added the read-only `research-worker` (ADR-0013). The Figma path ran in seven real sessions on Figma's remote MCP server, on a TypeScript/React monorepo, and the kit defects they found are fixed (`docs/research/phase-12-figma-design.md`). Figma's plugin, connector and desktop servers are untested.

See §8 for what beta means and the 1.0 criteria. Sections 1–7 describe the v0.1.0 build, with the Phase 9 results added.

Date: 2026-11-10. Built against Claude Code 2.1.319–2.1.321. Inputs: `docs/implementation-prompt.md` and `docs/architecture.md`.

## 1. What was built

A Claude Code plugin (`factory`) distributed through a marketplace in this repository. It classifies a development request and runs it as a **QUICK**, **STANDARD** or **FULL-SPEC** workflow. State is deterministic and validated in `.factory/`. Work is delegated to specialised subagents, reviewed independently, and kept safe by guards while a workflow runs.

| Architecture concept (architecture.md) | Physical implementation | Decision |
|---|---|---|
| Kit, installer | Plugin + marketplace; `/factory:init` with `factory-install` and a receipt | ADR-0001, ADR-0010 |
| Deterministic core | `plugins/factory/lib/*.mjs`, zero-dependency Node ≥ 18, exposed as `bin/factory-state` | ADR-0002 |
| Orchestrator | The main conversation, driven by `skills/start` and `skills/resume` and the playbooks in `core/workflows/` (served by `factory-state guide`) | ADR-0003 |
| Classifier | A 10-dimension rubric scored by the model; total, mode and overrides computed by `lib/classify.mjs` | — |
| Workflow state, artifacts | `.factory/workflows/<id>/manifest.json` + markdown artifacts; `factory-state` is the only writer | ADR-0008, ADR-0009 |
| Workers, reviewers | 6 plugin agents; models routed through per-call aliases from config | ADR-0004 |
| DAG, parallelism | Task DAG validation, ready set, scheduling by non-overlapping file scopes | ADR-0007 |
| Bounded review loop | At most 3 rounds, then escalation; independence enforced on completion | — |
| Discovery provider | Native interview that keeps the glossary and ADRs (default); `/grill-with-docs`, typed by the user, when configured | ADR-0005, ADR-0043 |
| Specification provider | Local templates, or Spec Kit 1.x (specify, clarify, plan) with Factory supplements; completeness check | ADR-0006 |
| Hooks | Resume notice, command and file guards, config and manifest validation, optional formatter; inert outside workflows | ADR-0011 |

Contracts: `docs/contracts/`. Guides: `docs/guide/`.

## 2. Components

| Component | Files |
|---|---|
| Entry skills | `skills/start`, `skills/resume`, `skills/init` (all user-invoked only) |
| Agents | `frontend-worker`, `backend-worker`, `qa-worker`, `devops-worker` (Sonnet); `code-reviewer`, `architecture-reviewer` (Opus) |
| CLIs | `factory-state` (state, guides, checks, providers), `factory-install` (repository integration) |
| Core library | `schema`, `contracts`, `glob`, `classify`, `state`, `store`, `providers`, `spec`, `hooks`, `hook-main`, `installer` |
| Runtime docs | `core/operating-rules.md`, `core/rubric.md`, 8 workflow procedures, 9 templates, worker and reviewer contracts |
| Schemas, defaults | 8 JSON Schemas (`core/schemas/`), `core/defaults.json` |
| Hooks | `hooks/hooks.json`, `hooks/factory-hook.mjs` |
| Evals | `evals/`: 5 cases, a shared fixture |

## 3. Installation and use

```bash
claude plugin marketplace add leoarkiteto/ai-software-factory-kit
claude plugin install factory@ai-software-factory-kit
```

```text
/factory:init                # optional: config, .gitignore, the two allow rules, rules file
/factory:start <request>
/factory:resume [ID] [answer]
```

Details: [installation](guide/installation.md), [usage](guide/usage.md), [configuration](guide/configuration.md).

## 4. Testing performed

| Level | Result |
|---|---|
| Deterministic (`npm test`) | 139/139 pass: core logic, CLIs against an installed copy, hooks with synthetic payloads, installer, plugin structure |
| `claude plugin validate .` | passes |
| Behavioural evals, smoke (hooks) | 3/3 cases, 6/6 runs pass (Sonnet, Haiku judge, $0.29) |
| Behavioural evals that need `bin/` | blocked by the eval harness: plugin `bin/` is not on PATH under `claude plugin eval` 2.1.321 |
| Real sessions (Phases 4–6) | QUICK, STANDARD (parallel, recovery), review loop with a planted defect, and FULL-SPEC with `/grill-with-docs` and Spec Kit: each end to end, single runs, about $17 for the full FULL-SPEC run |
| Real project (Phase 9) | FULL-SPEC on an existing Go + templ + HTMX + SQLite app (authentication and authorization): local spec provider, frontend worker, a plan review loop, a guard denial resolved through the user; $7.99. The result was checked independently by running the app. Three defects found and fixed in 0.1.1 ([log](research/phase-9-real-project.md)) |
| Real project, STANDARD (Phase 9) | Password recovery on the same app: classified FULL-SPEC as first worded (correctly), then STANDARD once the decisions were stated; 4 tasks, 2 reviews, all first-attempt; $4.88. Checked independently. Fixes in 0.1.2: `cancelled` status, no `git -C`, plain read-only snapshot |
| Provider comparison (Phase 10) | The same real GitHub issue on a second real project (Go, PostgreSQL, Redis, Spec Kit in use), run as FULL-SPEC twice: with `/grill-with-docs` and Spec Kit ($24.33) and with the native and local providers ($12.94). Both were correct when checked in a real browser against the database. Four kit defects were fixed in 0.2.1-beta ([log](research/phase-10-provider-comparison.md)) |
| Monorepo (Phase 11) | Two FULL-SPEC workflows on a real npm-workspaces monorepo (Expo/React Native + Go): password recovery ($11.86) and Google/GitHub social sign-in ($23.04). Parallel tasks across sub-projects, a spec change requested by the user, a usage-limit interruption resumed, a worker blocked by a permission without a workaround, the first guard deny in a real session. Both results checked independently (curl; an end-to-end test with a fake JWKS). Two kit defects fixed in 0.2.2-beta ([log](research/phase-11-monorepo.md)) |
| Real project, QUICK (Phase 9) | Password visibility toggle: QUICK (score 3), main-thread implementation, disclosed scope extension, paused for a CSS rebuild; $1.12. Checked in headless Chromium. Fix in 0.1.3: tool-use and entry-point rules for the orchestrator |

**Not yet exercised in a real session:**
- an escalation;
- failure → retry → replan;
- `/grill-with-docs` configured but unavailable;

  (These three now have eval cases that start from a saved workflow state; see the testing guide. They have not yet happened in a real session.)

- the devops worker;
- `/factory:init` with an audited transcript (Phase 11's project owner ran it interactively, unaudited);
- a hook deny under `bypassPermissions`;
- a team rollout through `extraKnownMarketplaces`.

See [testing](guide/testing.md).

## 5. Integration status

| Integration | Status |
|---|---|
| Claude Code plugin system | Working (installed and as a dev directory) |
| `/grill-with-docs` (mattpocock/skills) | Detected in project, user and plugin scope; used for real in FULL-SPEC; needs the user to type it |
| GitHub Spec Kit 1.0.1 | Detected; `speckit-specify` used for real; `clarify` and `plan` follow the same contract; other major versions are refused |
| Subagent worktrees | Probed; not supported in v0.1 (base and merge semantics) |
| `claude plugin eval` | Works for hook-level behaviour; blocked for workflow-level cases (see above) |

## 6. Limitations

See [security and limitations](guide/security.md). In short:
- **The guards are not a sandbox,** and they fail open.
- **Parallel workers share one checkout.**
- **Discovery pauses for the user.**
- **Models are routed by alias only,** and organisation policy can override them.
- **The evidence comes from single runs and a small eval suite.**
- **FULL-SPEC is expensive.**

## 7. Recommended next steps

1. ~~Run the `needs-bin` evals once `claude plugin eval` exposes plugin `bin/`~~: done on 2.1.333 (see the testing guide). Eval cases for escalation, retry and replan, and the discovery fallbacks: done.
2. Run `/factory:init` in a real session on an existing project, and do a team rollout with `extraKnownMarketplaces`.
3. Verify the hook `deny` under `bypassPermissions`, and document the result.
4. ~~Publish the marketplace to a git host~~: done, at [github.com/leoarkiteto/ai-software-factory-kit](https://github.com/leoarkiteto/ai-software-factory-kit).
5. Consider worktree isolation (ADR-0007) once base and merge semantics are documented.
6. Measure: repeated runs per mode with costs, to calibrate the rubric thresholds and the model tiers.

## 8. Release status: beta and the 1.0 criteria

**Beta (0.2.x)** means:
- the kit is fit for daily use by someone who watches what it does;
- it is not yet a stable tool to hand to a team.

**Evidence for beta.** Phase 9 ([log](research/phase-9-real-project.md)) ran all three modes on a real project with real requests, plus one STANDARD workflow run by the user alone:
- the classifier was right in every case, including moving a vague request up to FULL-SPEC and a fully specified one down to STANDARD;
- each result was checked independently: tests, `curl`, and a real browser;
- no worker worked around a guard, and the final reports stated what was not verified.

**Why not 1.0.**
- Every Phase 9 run still found new kit defects (3, 3, 2 and 1). They are fixed in 0.1.1–0.1.4, but the rate has not reached zero.
- The 0.1.2–0.1.4 fixes change agent instructions, which unit tests do not exercise.
- Important paths have never run in a real session.
- The sample is one project in one stack (Go), single runs, and one user.

### Criteria for 1.0

Each item needs evidence in `docs/research/`: a session log with costs, and transcript audits for the instruction-level items.

- [ ] **Five consecutive real workflows with no new kit defect,** across all three modes. At least one must be on a TypeScript/React project, and at least one on a monorepo. *Phase 11 ran both on one monorepo (Expo/React Native + Go), but each found a new kit defect, so neither counts yet.*
- [ ] **Failure paths exercised on purpose:**
  - an escalation after `review.maxIterations` rounds, using a planted defect, as in Phase 5;
  - a task failure followed by retry, then replan.

  *0.5.0-beta added eval cases for both (`review-escalation-at-limit`, `task-retry-with-feedback`, `task-replan-asks-user`). They pass, but they start from a saved state and are not real sessions, so this item stays open.*
- [ ] **The 0.1.2–0.1.4 instruction fixes confirmed in transcripts.** *Partly confirmed in Phase 10: no `git -C`, no subagent denials, follow-up issues recorded. Not confirmed: the orchestrator still wrapped validation commands in pipes, which led to the stricter rule in 0.2.1-beta. Phase 11: validation commands ran plain in both workflows and follow-up issues were recorded, but workers and reviewers still used `cd … &&`, pipes, `sed -i` and `git -C` in about ten calls (9 denials, none worked around).*
  - reviewers run `git` without `-C`;
  - the read-only snapshot is a plain `git status --porcelain`;
  - the orchestrator writes code with Write/Edit and uses the project's own targets;
  - non-required review findings are recorded as issues, and the final report carries the follow-up request;
  - `cancelled` is used only at the user's request.
- [ ] **The remaining real-session gaps covered:**
  - the devops worker;
  - the research worker, with and without the Context7 MCP server;
  - `/factory:init` run interactively; *run by a project owner before Phase 11 (receipt present), transcript not audited;*
  - a hook deny under `bypassPermissions`; *Phase 11 had the first guard deny in a real session, under `acceptEdits`;*
  - a repository without git (supported, or refused with a clear message).
- [ ] **Someone other than the author installs and uses the kit** from the README and guides alone, including a team rollout through `extraKnownMarketplaces`. Every point where they get stuck is fixed in the docs.

When all items are checked, release 1.0.0. Any new kit defect found along the way resets the five-run count.

**Five-run count: 0.** Phase 11 found new kit defects (fixed in 0.2.2-beta), so the count starts again from the next real workflow.

