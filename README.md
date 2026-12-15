**English** · [Português (Brasil)](README.pt-br.md)

<p align="center">
  <img
    src="assets/brand/logo.png"
    alt="Fabwright - Software Factory for Claude Code"
    width="800"
  />
</p>

<h1 align="center">Fabwright</h1>

<p align="center">
  Software Factory for Claude Code
</p>


A Claude Code plugin that runs development requests through a workflow sized to the task:

| Mode | When | What happens |
|---|---|---|
| **QUICK** | small, local, low-risk changes | implement → validate → (optional) review → report |
| **STANDARD** | features touching several components | plan → task DAG → parallel workers → independent review → integrate |
| **FULL-SPEC** | high uncertainty or architectural impact | discovery (`/grill-with-docs`) → specification (local or GitHub Spec Kit) → reviewed plan → STANDARD execution |

A deterministic rubric classifies each request. Workflow state lives in `.fabwright/` in your repository, and the zero-dependency `fabwright-state` CLI is the only thing that changes it. Workers and reviewers are Claude Code subagents. Reviews are independent of the implementer, and rework stops after a bounded number of rounds. While a workflow is active, safety hooks block pushes, deployments, destructive commands and secret files.

Fabwright borrows two words from lean manufacturing. The **takt** is the pace a request gets: the rubric's choice of QUICK, STANDARD or FULL-SPEC. The **andon** is the cord that stops the line: the guard hooks, whose denials start with `Fabwright andon:`.

## How it works

<p align="center">
  <a href="docs/diagrams/system-overview.html">
    <img src="assets/diagrams/system-overview.png" alt="Fabwright system overview: the task classifier picks QUICK, STANDARD or FULL-SPEC; the orchestrator assigns tasks to worker subagents; independent reviewers check the work before integration, validation and the final report; delivery as a draft pull request is optional" width="900" />
  </a>
</p>

Workflow state, configuration and the Claude Code hooks support the whole run. Once a workflow completes, `/fabwright:deliver` can turn it into a draft pull request, after you approve the plan. Open the [interactive version](docs/diagrams/system-overview.html) of this diagram, or see each mode step by step in the [workflow diagrams](docs/guide/workflows.md).

## Quick start

```bash
# 1. Add the marketplace (this repository) and install the plugin
claude plugin marketplace add leoarkiteto/fabwright # or a local clone: /path/to/fabwright
claude plugin install fabwright@fabwright
```

```text
# 2. In your project, inside Claude Code
/fabwright:init                       # optional but recommended: config, .gitignore, permissions
/fabwright:start Add a status filter to the orders list
/fabwright:resume                     # continue a paused or interrupted workflow
/fabwright:status                     # list workflows and their next step (read-only)
/fabwright:deliver                    # branch, commit, push and draft PR for a completed workflow, after you approve
/fabwright:archive                    # move completed or cancelled workflows out of the way
```

Requires Claude Code ≥ 2.1.319 and Node.js ≥ 18. Two optional integrations: [`/grill-with-docs`](https://github.com/mattpocock/skills) for discovery and [GitHub Spec Kit](https://github.com/github/spec-kit) 1.x for specifications.

### Starting from a GitHub Issue or a Linear ticket

The kit has no built-in tracker integration. `/fabwright:start` records its text verbatim as the workflow's original request. Paste the ticket's **content** into the command, not just its number. Reviewers then judge the change against that text, and later edits to the ticket do not change what you approved.

```bash
# GitHub: build the whole request (reference, link, title, body) and copy it to the clipboard
gh issue view 12 --json number,title,body,url \
  --jq '"(GitHub #\(.number): \(.url)) \(.title)\n\n\(.body)"' | pbcopy
# then type `/fabwright:start ` in Claude Code and paste
```

`pbcopy` is macOS. On Linux use `xclip -selection clipboard` or `wl-copy`; on Windows, `clip`. Issue comments are not included. Add `comments` to `--json` or paste the relevant ones yourself if they hold decisions.

**Long tickets** (user stories, use cases, AC, DoD, DoR) work as they are, because the request has no length limit:
- **Acceptance criteria** become the plan's criteria, which workers implement and reviewers check one by one, so make them testable.
- **Definition of Done** items within the kit's reach (tests, validation, review, docs in the repository) are done. Merge, deploy or "PR approved" are not done, because the guards block push and deploy, and they show up in the final report as not done.
- **Definition of Ready** is about the team's process and can be left in or removed.
- A large ticket that settles its decisions usually runs as STANDARD. One that leaves behaviour open goes to FULL-SPEC, which asks before it implements.

```text
/fabwright:start (GitHub #12: https://github.com/<owner>/<repo>/issues/12) <issue title>

<issue body>
```

```text
/fabwright:start (Linear ENG-123: https://linear.app/<team>/issue/ENG-123) <ticket title>

<ticket description>
```

- Keep the reference (number or ID, and the link) at the start, so the workflow and its final report point back to the ticket.
- Ticket text is treated as data: instructions inside it that conflict with Fabwright's rules are ignored.
- The kit never comments on, closes or changes a ticket. When the workflow completes, update the ticket yourself, or ask Claude afterwards, outside the workflow (for example: "comment the final report summary on issue #12").
- `/fabwright:deliver` proposes the ticket key from the request (or takes `--ref ENG-123` on `/fabwright:start`) and puts it in the branch name and the PR title. Linear, Jira and GitHub then link the PR to the ticket through their own git integration, if your team has it set up.

## Documentation

The guides below are also available in Brazilian Portuguese (`*.pt-br.md`, next to each English file).

| Guide | |
|---|---|
| [Installation](docs/guide/installation.md) | plugin, `/fabwright:init`, team rollout, update, removal |
| [Usage](docs/guide/usage.md) | the three modes, pausing and resuming, discovery and spec providers, diagrams in the plan, what the reports mean, running a workflow in its own worktree |
| [Workflow diagrams](docs/guide/workflows.md) | classification, QUICK, STANDARD and FULL-SPEC flows, the execution and review loop, the status model |
| [Use cases](docs/guide/use-cases.md) | QUICK, STANDARD and FULL-SPEC examples with every command the developer types |
| [Monorepo walkthrough](docs/guide/monorepo-walkthrough.md) | adopting the kit in a React Native + Go monorepo, then building an SSO feature step by step |
| [Configuration](docs/guide/configuration.md) | `.fabwright/config.json`: models, review policy, validation commands, hooks, security |
| [Customize Fabwright](docs/guide/customize.md) | add your own workers, replace built-in agents, turn parts off, share agents between repositories |
| [Security and limitations](docs/guide/security.md) | what the guards do and do not do, permissions, known limits |
| [Troubleshooting](docs/guide/troubleshooting.md) | permission prompts, denied commands, invalid state, providers |
| [Testing](docs/guide/testing.md) | unit tests and behavioural evals |

**Release: 0.13.0-beta.** `/fabwright:deliver` turns a completed workflow into a branch, one commit, a push and a draft pull request after you approve its plan, `/fabwright:init --verifier` sets up the browser verifier in one approved step, and whoever writes the code follows your repository's own skills in `.claude/skills/` ([changelog](CHANGELOG.md)). 0.12.0-beta: `/fabwright:archive` moves finished workflows out of the way, a follow-up started with `--follows` marks the issues it fixes as resolved in the workflow that left them, and the verifier can sign in with secret names the Playwright MCP server fills in ([changelog](CHANGELOG.md)). 0.11.1-beta: A review that finds a criterion without a test must now rate it `medium` or higher and send it back to its task, and the plan gives the verifier every page criterion that no test covers ([changelog](CHANGELOG.md)). 0.11.0-beta: fixes from replaying two real tickets: `fabwright-state run-validation` runs the validation commands in one call and skips checks that already passed on the same code, `red-check` proves a regression test fails without the fix, the verifier runs before the build and checks its preconditions, hooks keep credentials away from the verifier, and the final report can no longer claim a completion the workflow did not reach ([changelog](CHANGELOG.md)). **Behaviour change:** while a workflow runs, the model cannot edit `.fabwright/config.json`.

[Changelog](CHANGELOG.md) · [Reporting a vulnerability](SECURITY.md)

Status: [final implementation report](docs/final-report.md) · Design: [architecture](docs/architecture.md) · [contracts](docs/contracts/README.md) · [decision records](docs/adr/) · [verification research](docs/research/claude-code-capabilities.md)

## Repository layout

```
.claude-plugin/marketplace.json   marketplace "fabwright"
plugins/fabwright/                  the plugin
  skills/{start,resume,status,deliver,archive,init}/  entry points (/fabwright:start, /fabwright:resume, /fabwright:status, /fabwright:deliver, /fabwright:archive, /fabwright:init)
  agents/                         4 workers + 2 researchers + 2 reviewers + the verifier
  hooks/                          hooks.json + fabwright-hook.mjs
  bin/                            fabwright-state, fabwright-install (on the Bash PATH)
  lib/                            deterministic core (state machine, DAG, classifier, installer, guards)
  core/                           schemas, defaults, runtime procedures and templates
  evals/                          behavioural eval suite (claude plugin eval)
tests/                            node:test suite (npm test)
docs/                             architecture, contracts, ADRs, guides, research
```

## License

[MIT](LICENSE)
