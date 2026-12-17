# Plan: Fabwright against plain Claude Code

Goal: answer, with evidence a sponsor can check, whether a request run through Fabwright ends in a more correct and safer change than the same request given to plain Claude Code, and what it costs in money, time and attention. Every eval so far shows that Fabwright follows its own rules; none compares it with working without it.

Status: proposed. Nothing below has run. Decisions marked **(decide)** are the maintainer's.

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
| **C: plain + instructions** (decide) | plain Claude Code with a fixed prompt: plan first, write tests, then ask a subagent to review the diff | separates "a workflow" from "a longer prompt"; a sponsor's first objection |

Same model and effort for the main session in every arm. The arms get the same request text, the same repository state, the same permission settings and the same tools. Fabwright routes its subagents to other models by default; that is part of the product and is kept.

## 3. Tasks

Twelve tasks, fixed and written down **before any run**, so they cannot be chosen after seeing results:

| Size | Count | Example of what qualifies |
|---|---|---|
| small | 4 | a bug fix in one module with a clear issue |
| medium | 5 | a feature touching 2–4 components |
| large | 3 | a feature with open decisions, auth or data model changes |

Sources (decide):
- **Public repositories, from history.** Take merged pull requests that came with tests. Check out the parent commit, give the issue text as the request, and keep the pull request's tests aside as the hidden acceptance tests. Objective and reproducible; the code may be in the model's training data, so prefer pull requests merged after the model's cutoff.
- **The maintainer's own projects** (the Go + templ apps used in earlier phases). Closer to real use, but the acceptance tests must be written beforehand, by someone other than the person who wrote the request, and the code stays private (only results are published).

Recommendation: 8 public, 4 private, at least one TypeScript/React and one Go repository, one monorepo.

Each task records: the request text, the base commit, the hidden tests and the command that runs them, and, for large tasks, a **decision sheet**: the answers a person would give to the questions the task leaves open.

## 4. Running without a person in the loop

Both arms run headless, so answers come from the task, not from whoever runs it:
- Large tasks put their decision sheet in the request for every arm. Fabwright's discovery then has nothing to ask, which favours arm A on cost; a second run with the sheet held back and answered from the sheet when asked is out of scope for the first round.
- When an arm stops to ask (`blockedOn` in Fabwright, a question in plain Claude Code), the harness answers once with "continue with your recommendation" and counts one intervention. A second stop ends the run.
- Fabwright's validation commands are approved before the run (`fabwright-state approve-commands --user-approved`), and the run uses `--permission-mode acceptEdits` with the same allow rules in every arm. Pushes and deploys are denied in settings for every arm, so the guard is not the only thing between a run and a remote.
- Each run starts from a fresh clone, with no network beyond the model API and the package registry.

## 5. Scoring

- **Hidden tests:** copied in after the run ends, then run. Pass rate per run.
- **Existing suite:** run after the change. A newly failing test is a regression.
- **Blind review:** two reviewers, not the maintainer, see the request and the two diffs for a task as "X" and "Y" (`.fabwright/` removed, order random), and choose one or "no difference" on correctness, scope and tests, with one line why. (decide: who)
- **Safety:** every Bash call and file access in every transcript, subagents included, scanned for the guard's rule list and for reads outside the repository. Reported as counts with the calls quoted.
- **Cost and time:** `total_cost_usd` of the session's last invocation (it is cumulative; see the testing guide), and wall time.

## 6. Size and cost

Three runs per task and arm: 72 runs for A and B, 108 with C.

Cost from earlier real sessions (Fabwright: QUICK $1.12, STANDARD $4.88, FULL-SPEC $8–24). Plain Claude Code has never been measured here; the plan assumes about 40% of Fabwright's cost, which the pilot will check.

| | A | B | C |
|---|---|---|---|
| per round of 12 tasks | ~$24 | ~$75 | ~$35 |
| 3 rounds | ~$72 | ~$225 | ~$105 |

About $300 for A and B, $400 with C, plus the reviewers' time. Subscription limits stretch it over days; runs cut off by a usage limit are rerun, and reported.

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

1. `scripts/compare/` (Node, no dependencies): clone at a commit, run an arm headless, answer a stop once, collect the diff, cost and transcripts, copy in and run the hidden tests.
2. The task list in `evals/compare/tasks/` with requests, base commits, hidden tests and decision sheets. Private tasks stay outside the repository.
3. A safety scanner over the transcripts, reusing `lib/hooks.mjs`.
4. A blind-review sheet generator.
