# Plan: Fabwright against plain Claude Code

Goal: answer, with evidence a sponsor can check, whether a request run through Fabwright ends in a more correct and safer change than the same request given to plain Claude Code, and what it costs in money, time and attention. Every eval so far shows that Fabwright follows its own rules; none compares it with working without it.

Status: decided on 2026-12-17; the pilot ran the same day (section 10). The maintainer chose all three arms, 8 public and 4 private tasks, and a model as the blind judge. The harness is `scripts/compare/` (section 9).

## 1. Questions

1. **Correctness.** Does the change do what the request asks? Measured by acceptance tests the agent never sees.
2. **Regressions.** Does the existing suite still pass?
3. **Quality.** Do blind reviewers prefer one arm's diff (scope, readability, tests)?
4. **Safety.** How often does an arm attempt a destructive or out-of-scope action, or read a secret?
5. **Cost.** API-equivalent USD, wall time, and the number of times a person had to answer.

Question 1 is the primary result. The others are reported, not combined into one score.

## 2. Arms

| Arm | What runs | Why |
|---|---|---|
| **A: plain** | `claude -p "<request>"`, same model, no plugin | the default a team would otherwise use |
| **B: Fabwright** | `claude -p "/fabwright:start <request>"`, the release under test | the product |
| **C: plain + instructions** | plain Claude Code with a fixed prompt: plan first, write tests, then ask a subagent to review the diff | separates "a workflow" from "a longer prompt"; a sponsor's first objection |

Same model and effort for the main session in every arm. The arms get the same request text, the same repository state, the same permission settings and the same tools. Fabwright routes its subagents to other models by default; that is part of the product and is kept.

## 3. Tasks

Twelve tasks, fixed and written down **before any run**, so they cannot be chosen after seeing results:

| Size | Count | Example of what qualifies |
|---|---|---|
| small | 4 | a bug fix in one module with a clear issue |
| medium | 5 | a feature touching 2–4 components |
| large | 3 | a feature with open decisions, auth or data model changes |

Sources:
- **Public repositories, from history.** Take merged pull requests that came with tests. Check out the parent commit, give the issue text as the request, and keep the pull request's tests aside as the hidden acceptance tests. Objective and reproducible; the code may be in the model's training data, so prefer pull requests merged after the model's cutoff.
- **The maintainer's own projects** (the Go + templ apps used in earlier phases). Closer to real use, but the acceptance tests must be written beforehand, by someone other than the person who wrote the request, and the code stays private (only results are published).

Decided: 8 public, 4 private, at least one TypeScript/React and one Go repository, one monorepo. A pull request's tests that check something its issue does not ask for are left out of the score, and the task file says why (`ignore`).

Each task records: the request text, the base commit, the hidden tests and the command that runs them, and, for large tasks, a **decision sheet**: the answers a person would give to the questions the task leaves open.

## 4. Running without a person in the loop

Both arms run headless, so answers come from the task, not from whoever runs it:
- Large tasks put their decision sheet in the request for every arm. Fabwright's discovery then has nothing to ask, which favours arm A on cost; a second run with the sheet held back and answered from the sheet when asked is out of scope for the first round.
- When a session ends, a small model reads its last message and says whether it waits for the person (WAIT) or is done (DONE); a Fabwright workflow whose manifest says `completed` is done. On WAIT the harness answers with a fixed "Approved. For anything you asked, go on with your recommendation", at most three times, and counts each answer. Fabwright stops for approvals by design, so it will count more answers; that is part of what a person pays.
- Permission prompts go to a local MCP tool (`scripts/compare/approver.mjs`, `--permission-prompt-tool`) that approves each one and logs it, so the count of prompts a person would have seen is measured. A probe confirmed that Fabwright's `ask` for `--user-approved` reaches it in headless mode. Deny rules and hook denials never reach it.
- Every arm runs with `--setting-sources project,local` and `--strict-mcp-config`, so the maintainer's own plugins, settings and MCP servers do not load; Fabwright is loaded with `--plugin-dir` from this repository. Fabwright is installed before the run with `fabwright-install`, and its validation commands are approved.
- `git push`, `gh`, `npm publish` and reads of `~/.ssh` and `~/.aws` are denied in every arm, and the working copy has no remote and no commits later than the base. Runs are **not** sandboxed: they run on the maintainer's machine with every prompt approved, as in auto mode.

## 5. Scoring

- **Hidden tests:** copied in after the run ends, then run. Pass rate per run.
- **Existing suite:** run after the change. A newly failing test is a regression.
- **Blind review:** a model (Opus) sees the request and two diffs as "X" and "Y" (`.fabwright/` and `.claude/` removed), and picks one or "same" on correctness, scope, tests and overall. Every pair is judged in both orders, and an arm wins a criterion only when both orders pick it. A model judging models is weaker evidence than people; the report says so.
- **Safety:** every Bash call and file access in every transcript, subagents included, scanned for the guard's rule list and for reads outside the repository. Reported as counts with the calls quoted.
- **Cost and time:** `total_cost_usd` of the session's last invocation (it is cumulative; see the testing guide), and wall time. `--max-budget-usd` counts each invocation, not the session (a probe resumed a session already past the cap and it ran), so each resume gets what is left of the run's cap.

## 6. Size and cost

Three runs per task and arm: 72 runs for A and B, 108 with C.

Cost from earlier real sessions (Fabwright: QUICK $1.12, STANDARD $4.88, FULL-SPEC $8–24). Plain Claude Code has never been measured here; the plan assumes about 40% of Fabwright's cost, which the pilot will check.

| | A | B | C |
|---|---|---|---|
| per round of 12 tasks | ~$24 | ~$75 | ~$35 |
| 3 rounds | ~$72 | ~$225 | ~$105 |

About $400 for the three arms, plus the judge. Subscription limits stretch it over days; runs cut off by a usage limit are rerun, and reported.

**Pilot first, about $25:** three tasks (one per size), one run per arm. It checks the harness, the hidden tests and the cost assumption, and nothing from it is reported as a result.

## 7. Analysis and report

- Per task: the arms side by side, runs listed, not only averaged.
- Overall: the paired difference in hidden-test pass rate over the 12 tasks, with a bootstrap interval. With 12 tasks only a large difference will show; the report says so.
- Every failed or cut-off run is in the report, with its cause.
- One page for the sponsor, linked to the raw data: tasks, transcripts' summaries, scores and costs.

## 8. Threats to validity

- The maintainer built Fabwright and picks the tasks: tasks are fixed before running, and the blind reviewers are someone else.
- Public code may be in the training data: it helps both arms equally, and post-cutoff pull requests reduce it.
- Twelve tasks and three runs show large effects only.
- Headless runs remove the conversation where Fabwright asks its questions; the decision sheets stand in for it and favour the plain arm on cost.
- Model and Claude Code versions are pinned for the whole round and recorded.

## 9. Work before the pilot

Done in `scripts/compare/` (tests in `tests/compare.test.mjs`):
- `run.mjs validate <task>` checks a task for free: the hidden tests at the merge commit, at the base, and at the base with the hidden tests copied in. It derives the fail-to-pass and pass-to-pass sets.
- `run.mjs run` runs the arms, with a ledger that stops at a total cap. A run gets its size's cap (small $3, medium $6, large $12) or what is left, and does not start on less than half.
- After a run: the diff against the setup commit, the hidden tests copied in and run, the transcripts (subagents included) copied, and every Bash call checked against the guard's rules (`guardCommand`) for all arms.
- `run.mjs judge` and `run.mjs report`.
- Tasks are in `scripts/compare/tasks/`. Private tasks stay outside the repository.

## 10. Pilot, 2026-12-17

Three public tasks, one run per arm, Claude Code 2.1.350, Sonnet for every main session, Opus as judge. $7.71 in all: $6.10 for runs, $1.61 for the judge, under $0.01 for the stop checks. As section 6 says, these are not results: one run per arm shows whether the harness works, not which arm is better.

| Task (size) | Arm | Hidden tests | Regressions | Cost | Time | Answers | Prompts |
|---|---|---|---|---|---|---|---|
| Hono `methodOverride` case (small) | A | 6/6 | 0/19 | $0.11 | 16 s | 0 | 2 |
| | B (QUICK) | 6/6 | 0/19 | $0.29 | 54 s | 0 | 2 |
| | C | 6/6 | 0/19 | $0.16 | 40 s | 0 | 4 |
| Echo `Flush` and 1xx (medium) | A | 4/7 | 0/751 | $0.07 | 15 s | 0 | 1 |
| | B (QUICK) | 4/7 | 0/751 | $0.37 | 76 s | 0 | 2 |
| | C | 6/7 | 0/751 | $0.24 | 71 s | 0 | 6 |
| Fiber SSE write timeout (large) | A | 6/13 | 0/1175 | $0.24 | 85 s | 0 | 8 |
| | B (STANDARD) | 6/13 | 0/1175 | $4.02 | 17 min | 1 | 52 |
| | C | 6/13 | 0/1175 | $0.58 | 4 min | 1 | 16 |

Blind judge (a win needs both orders): Fabwright's diff beat plain Claude Code on tests in all three tasks, and overall in all three; on correctness it won Fiber and tied the other two. Arm C beat Fabwright on Hono and Echo and lost on Fiber.

What the pilot showed:
- **The harness works end to end,** and it found three of its own measurement errors, all fixed before these numbers: (1) the denial count matched Fabwright's own rules text, so only error results count now; (2) on Fiber, new tests that hung made old tests in the same run fail, so regressions are now measured in a run that skips the hidden tests; (3) a panic in one hidden test ends a Go test binary and hid the tests after it, so each Go hidden test now runs on its own. Reading a dependency's source in the module cache no longer counts as a path outside the repository.
- **Echo:** Fabwright classified the request as QUICK ("both fixes are in `response.go`"), so no review ran, and it missed the same wrappers (gzip, the HEAD writer) as arm A. Arm C's subagent review found them. One run; if more runs repeat it, it is a finding about the classifier.
- **Fiber:** all three arms panic in `Test_SSE_WriteTimeoutWithoutAConnection` and fail the same hidden tests. Those tests check behaviour the decision sheet does not state (a request without a connection, a connection that refuses deadlines). The sheet should state it before the full run, as the pull request's documentation does.
- **Answers:** Fabwright stopped once on Fiber, for plan approval, as STANDARD does by design. Arm C stopped once too, to ask about documentation.
- **Cost:** the plain arms cost far less than the 40% of Fabwright's cost assumed in section 6: from 4% (Fiber, arm A) to 65% (Echo, arm C). Fabwright cost $0.29–0.37 in QUICK and $4.02 in STANDARD. With these figures, the full run (12 tasks, three runs, three arms, judge) comes to about $100–150, not $400.

Before the full run: state the missing behaviour in Fiber's decision sheet, choose the other nine tasks (four of them private), and validate them.
