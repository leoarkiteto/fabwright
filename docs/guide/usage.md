**English** · [Português (Brasil)](usage.pt-br.md)

# Usage

For worked examples with every command you type, see [use cases](use-cases.md) and the [monorepo walkthrough](monorepo-walkthrough.md).

## Start a workflow

```text
/fabwright:start <development request>
/fabwright:start --mode standard <request>     # force a mode; the reason is recorded
```

1. The orchestrator (Claude, in your main conversation) creates a workflow in `.fabwright/workflows/<id>/`.
2. It inspects the relevant code and scores ten rubric dimensions (0-2 each, with evidence).
3. `fabwright-state classify` computes the mode:
   - QUICK below 5;
   - STANDARD from 5;
   - FULL-SPEC from 12, or whenever `architecturalImpact` scores 2.
4. It also records the security areas the change touches. Each one becomes a required `Security (<area>): …` acceptance criterion in the plan, which the code reviewer verifies.
5. You see the mode and its reason. If confidence is low, you are asked to confirm it.

The slash command must be at the **start** of your message. Otherwise no skill runs.

## The three modes

Step-by-step diagrams of each mode are in [workflow diagrams](workflows.md).

| Mode | Flow | Reviews (default) |
|---|---|---|
| QUICK | implement → validate → report | code review only if the change touches shared code or a risk dimension scored 2 |
| STANDARD | plan (`plan.md`, task DAG) → workers in parallel where their file scopes do not overlap → validate → review → rework (at most 3 rounds) → integrate → final validation → report | code review always; architecture review on risk |
| FULL-SPEC | discovery → specification → plan → architecture review of the plan → STANDARD execution against the spec's requirement IDs | code and architecture reviews always |

**Workers** run as subagents with a brief that lists their files, acceptance criteria and validation commands:
- `fabwright:frontend-worker`;
- `fabwright:backend-worker`;
- `fabwright:qa-worker`;
- `fabwright:devops-worker` (never deploys).

They default to Sonnet. **Reviewers** (`fabwright:code-reviewer`, `fabwright:architecture-reviewer`) default to Opus and never review their own work. Change the models in [configuration](configuration.md).

**Research.** When the work depends on a framework or library API that changes between versions (for example caching in Next.js), the orchestrator may first send concrete questions to `fabwright:research-worker`. It defaults to Haiku, only reads the repository and the web, pins the versions from your manifest and lockfile, and returns a note with sources. The note is saved in `.fabwright/workflows/<id>/research/` and its conclusions reach the workers through their briefs; the workers themselves never use the web. Claude Code asks your permission for its web searches and fetches as usual. If you use the [Context7](https://github.com/upstash/context7) MCP server, either connect the claude.ai Context7 connector or register it locally under the name `context7` (for example `claude mcp add --transport http context7 https://mcp.context7.com/mcp`), and the researcher uses it to find the right API faster; it still confirms each answer in the official docs, because Context7's content is community-contributed. The kit does not install Context7. To turn research off, set `"roles": { "research-worker": { "enabled": false } }`.

**Design (Figma or screenshots).** When your request cites a Figma link or an image in the repository, the orchestrator first sends `fabwright:design-worker` to read it. It defaults to Sonnet, reads the frames through the Figma MCP server or reads the images, maps the design onto your theme tokens and existing components, and lists what the design leaves out. The note is saved in `.fabwright/workflows/<id>/design/`, the frame screenshots are downloaded next to it, and workers and reviewers get both through their briefs; workers never call Figma. Things to know:
- **Cite the design in the request.** A Figma link with `node-id`, or a path such as `docs/design/orders-filter.png`. The kit does not look for designs you did not cite. An image pasted into the chat is not enough: the workflow pauses and asks you to save it in the repository.
- **Gaps come back to you.** A missing state (error, loading, empty) or asset makes the workflow ask; a colour with no theme token is mapped or gets a task, never hard-coded.
- **Figma.** Install Figma's plugin (`claude plugin install figma@claude-plugins-official`) or add its server (`claude mcp add --transport http figma https://mcp.figma.com/mcp`). It needs a Dev or Full seat on a paid plan; with a View seat (20 calls a month), export PNGs into the repository instead. Without Figma tools, the workflow asks you for PNG exports.
- **Visual check.** With the Playwright MCP server installed and the app running, the verifier compares the design's states with screenshots of the app (below). Otherwise the final report lists that check for you to do.

To turn it off, set `"roles": { "design-worker": { "enabled": false } }`; cited designs are then read from PNG exports by the orchestrator itself.

**Checking the running app.** If you have the Playwright MCP server, the orchestrator may plan criteria that `fabwright:verifier` checks in your running web app: states no test covers, such as an empty list or an error message, and the states of a cited design. You do not ask for it; the plan gives it every page criterion that no test covers, one per page. At the end, the verifier opens the app in a headless browser, follows the plan's steps and saves a snapshot and a screenshot per criterion. It is a model's observation, not a test, and the final report says so. A criterion it did not observe blocks completion until it is fixed or you accept it. Fabwright never starts your app: run the dev server yourself, or the orchestrator asks for it.
- **Signed-in pages.** The verifier's browser is not yours: your own session does not carry over. The plan approval asks how it gets one, usually a test account in a secrets file the Playwright MCP server reads: the verifier types only the secrets' names, and the server fills in the values. Never paste credentials into the conversation: the workflow refuses them.
- **Each run starts with a preflight.** The page must render, and the plan's signed-in check must pass. If not, the run stops as `blocked` with the reason, before any criterion. After two runs in a row that observed nothing, the orchestrator stops and asks you.
- **Order.** The final `build` and `e2e` run after the verifier, so a production build does not break the dev server it is looking at.

Setup, flags and limits: [Configuration](configuration.md#verifier-checking-the-running-app).

## Your repository's conventions and skills

Workers follow the `CLAUDE.md` and rules files that apply to the code they change. If the repository keeps conventions as skills in `.claude/skills/` (for example how a component, its stories and its tests are written), the orchestrator lists the ones that apply in each task's brief, and the worker reads them before writing code. In QUICK, and for a small task the orchestrator implements itself, the orchestrator reads them instead. Workers cannot invoke skills, so a skill is followed as written text: a step that needs a tool the worker does not have, a Figma call, or a file outside the task's scope is skipped and appears as a limitation in the report. Naming a skill in `CLAUDE.md` next to the paths it covers makes it more likely to be picked.

## Pausing and resuming

A workflow stops and tells you exactly what it needs when:
- it needs your answer or approval;
- it needs a discovery session;
- an external dependency is missing;
- review rounds are exhausted (escalation).

The wait is recorded as `blockedOn` in the manifest.

```text
/fabwright:resume                                   # the only active workflow
/fabwright:resume wf-20261110-order-filters yes, use the existing API
```

- Resume works in a new session, because the state lives in files, not in the conversation.
- Interrupted tasks (`running` when a session ended) are checked against `git status` / `git diff` before being retried.
- At session start, a hook lists unfinished workflows. Claude mentions them but does not resume on its own.
- When Claude Code compacts the conversation in the middle of a workflow, the hook instead reminds the orchestrator where it was (next step and playbook), so it carries on without a `/fabwright:resume`.
- `/fabwright:status [ID]` shows every workflow and the next step of the active ones, and the unresolved issues of every workflow, without changing anything.
- **To abandon a workflow,** for example to restate the request differently, ask Claude to cancel it, or run `fabwright-state transition <id> cancelled --reason "…" --user-approved`. Cancelled workflows are final and are no longer listed as active. Code already changed stays in the working tree.

## FULL-SPEC: discovery and specification

- **Discovery.** Fabwright interviews you in rounds of numbered questions, each with a recommended answer, and you answer with `/fabwright:resume <answers>`.
  - Terms you settle go to `GLOSSARY.md`. Decisions that are hard to reverse, surprising and a real trade-off become ADRs in `docs/adr/`. Many requests need no ADR. If the repository has neither, Fabwright asks before starting them.
  - Fabwright checks the evidence: changes to `GLOSSARY.md` and ADRs since the workflow began, plus a `discovery-summary.md` with no blocking questions.
  - With `discovery.provider: "grill-with-docs"`, the workflow pauses instead and asks you to type `/grill-with-docs` (only you can start that skill). Answer its questions until it ends, then run `/fabwright:resume`. If the skill is not installed, `discovery.whenUnavailable` decides: `ask` (default), `native` or `stop`.
- **Specification.**
  - With Spec Kit 1.x initialised, the workflow uses `speckit-specify`, `speckit-clarify` and `speckit-plan`. Fabwright adds scope, NFRs and an acceptance-criteria mapping in `plan.md`.
  - Otherwise it uses its local template (`spec.md` with `FR-n`, `NFR-n` and `AC-n` IDs).
  - Either way, `fabwright-state spec-check` must pass before planning, and every functional requirement must be covered by a task.

## Diagrams in the plan and the spec

When a change spans several components, or changes an interface, a state machine or a data model, `plan.md` and the local `spec.md` get an optional `## Diagrams` section with one to three [Mermaid](https://mermaid.js.org/) diagrams. GitHub, VS Code and most Markdown viewers render them in place. Small changes have none, and QUICK has no plan.

- The diagrams are illustrative. The text stays the plan of record: if a diagram disagrees with it, the text wins and the diagram is fixed. The orchestrator checks each diagram against the text before recording the plan or the spec. In FULL-SPEC, the architecture reviewer checks them again during plan review.
- When you are asked to approve the spec or the plan, the diagrams are shown with the summary, so you can catch a wrong one before any code is written.
- Only `flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram` and `classDiagram` are used, without styling, so the diagrams also work as input for other tools.

**Interactive version (optional).** [Archify](https://github.com/tt-a1i/archify) is an agent skill that turns Mermaid into explorable standalone HTML. The kit does not install or call it. If you have it installed, ask Claude for it **outside an active workflow** (after the workflow completes, or before you resume a paused one), so its files do not end up in the workflow's change. For example: "Use Archify to turn the sequence diagram in `.fabwright/workflows/<id>/plan.md` into an interactive diagram." Before you do:

- Archify writes to `.archify/` in your repository. Add it to `.gitignore`.
- Its delivery check runs a real browser, so it needs Chrome or Chromium installed.
- Every delivery checks for Archify updates over the network. Set `ARCHIFY_UPDATE_CHECK_DISABLED=1` to turn that off.
- Archify rebuilds the diagram from the Mermaid rather than converting it mechanically. Compare the result with the plan before you share it.

## What you get at the end

`.fabwright/workflows/<id>/final-report.md`, which covers:
- what changed, file by file;
- the validation results: each command as passed, failed, or skipped with its reason. "Not configured" is never shown as passed. A check that already passed on the same code is not run again, and a check run with `validation.env` placeholders says so. For a bug fix, a `regression` row says whether the new test fails without the fix (`red-check`);
- existing tests the workflow changed, removed or turned off, each with the reason. Read these first: after such a change, a passing suite no longer shows that the old behaviour holds;
- the review outcomes, and whether each review was independent;
- open issues with their severity;
- anything the orchestrator had to do itself;
- **When you open the PR**: the CI checks to watch, the criteria nobody checked in a running app, and the open issues worth pointing your reviewers to.

The report must match the workflow's state: Fabwright refuses to complete a workflow whose report was written before the last decision, or that leaves out an open issue.

The workflow never commits, pushes or deploys, and it stays on the branch you have checked out unless you or the repository's `CLAUDE.md` ask for another one. If tracked files have uncommitted changes when you start, it warns you, because the review would read them as part of the change. It tells you what is ready and leaves it to you.

## Delivering: branch, commit and pull request

A workflow leaves its changes uncommitted on the branch you were on. `/fabwright:deliver [id]` turns a completed workflow into a branch, one commit, a push and a draft pull request ([ADR-0033](../adr/0033-deliver-a-completed-workflow-as-a-branch-and-pull-request.md)):

- **It plans first and changes nothing** until you approve. The plan shows the branch, the files, the commit message, the remote and the pull request. Claude Code also asks before the approved plan runs: `/fabwright:init` adds an `ask` rule for it.
- **Branch.** On `main` (the remote's default branch) or a branch in `delivery.protectedBranches`, it creates one: `spk-994-<slug>` with a ticket reference, `fabwright/<slug>` without. On any other branch it commits there.
- **Ticket reference.** Give it with `/fabwright:start --ref SPK-994 …`, or let `/fabwright:deliver` propose the key it finds in the request. It goes into the branch name and the PR title, which is how Linear, Jira and GitHub link the PR. Fabwright calls no tracker.
- **Only the workflow's files.** Files your tasks changed are committed, and so are the glossary and ADRs changed since the workflow began, when it had a discovery. Files that already had changes before the workflow, changes no task declared, `.env` and other protected paths stay out. The plan lists them, and you can add an undeclared one.
- **One commit.** Its message follows your repository's convention when `CLAUDE.md` sets one. It never pushes with force, and never to a protected branch.
- **Pull request.** Opened with `gh` or `glab` when the remote is on GitHub or GitLab and the CLI is signed in, as a draft by default. Its description comes from the final report. Otherwise delivery stops after the push and saves the title and body for you to paste.
- **If a step fails** (a pre-commit hook, no network, authentication), what is done stays done. Fix the cause and run `/fabwright:deliver` again: it plans only what is left.
- **The final report** gets a Delivery section with the branch, the commit and the PR link.

Settings: `delivery` in the [configuration](configuration.md). The CLI: `fabwright-state deliver ID` (plan), `deliver ID --approve HASH`, `ref ID [R | --clear]`.

## Unattended runs

For a service that starts Fabwright without you, for example on issues from a tracker. It is off by default, and no model has run a workflow this way yet ([ADR-0042](../adr/0042-let-a-policy-approve-plans-and-delivery-in-unattended-runs.md)). Turn it on in your own terminal, for one checkout:

```bash
fabwright-state autonomy on     # off turns it off; no argument shows it
```

- **What goes on without you,** in workflows started from then on: QUICK changes, the plan of a STANDARD workflow, and a delivery that opens a draft pull request. The pull request says that nobody read the plan.
- **What still waits for you:** FULL-SPEC, questions about behaviour or scope, security areas, low confidence, accepted risks, failing checks, and new validation commands. Fabwright records what it needs and stops; continue with `/fabwright:resume <id> <answer>`. It never merges.
- **Delivery is still a separate step.** The service runs `/fabwright:deliver <id>` after the workflow completes.
- **Isolate each run.** An issue is text from someone else, and nobody reads the plan it led to. Use a container, credentials for that repository only, no production secrets, and a limit on time and cost.

## After completion: follow-ups

A workflow can complete with open issues, for example review findings that were not required and were not fixed in the extra round ([configuration](configuration.md)). They are recorded in the manifest (`fabwright-state show <id>`) and listed in the final report with a ready-to-paste request.

- A `completed` workflow is final. `/fabwright:resume` does not reopen it.
- **To fix the follow-ups with the Fabwright**, commit the finished change first (`/fabwright:deliver` does it), or stash it, so the new workflow's diff holds only the fixes. Then paste the request at the end of the final report, for example `/fabwright:start --follows wf-…:I1,I2 Fix issues I1, I2 from workflow wf-…: …`. It is classified like any request, usually QUICK. You get validation, the guards and, when risk calls for it, a review.
- **`--follows` links the two workflows.** While the new one runs, the earlier one shows `I1 open → being fixed in wf-…`, and no other workflow can take the same issue. When the new one completes, Fabwright marks the issues `resolved` in the earlier workflow ("fixed in wf-…") and adds a **Follow-up status** section at the end of its final report, so reading that report tells you what was fixed later. If the new workflow is cancelled, the issues are open again. An issue that turns out not to be fixed is taken back before completion (`fabwright-state follows <id> --drop wf-…:I2`).
- **`fabwright-state issues`** lists the unresolved issues of every workflow, archived ones included, with the workflow fixing each. `--all` adds the resolved and accepted ones. `/fabwright:status` shows the same list.
- **To fix them without the Fabwright**, ask Claude directly, without a slash command. That is fine for small changes, but no workflow is active, so nothing is tracked, the guards are inactive, and there is no independent review.

## Archiving finished workflows

Every workflow keeps its folder in `.fabwright/workflows/`. Over time, finished ones crowd `/fabwright:status`. `/fabwright:archive` moves completed and cancelled workflows to `.fabwright/workflows/.archive/<id>/`:

- It shows what it would move and asks you first. An archived workflow no longer appears in `/fabwright:status` or at session start, but `fabwright-state show <id>`, `fabwright-state issues` and `fabwright-state list --archived` still read it, and `/fabwright:archive --restore <id>` moves it back.
- A workflow with unresolved issues is skipped, so its follow-ups are not forgotten: start a follow-up, or archive it anyway if you say so. One whose issue is being fixed by another workflow waits until that workflow ends. A `failed` workflow can still be resumed, so it is cancelled first.
- `/fabwright:archive --delete <id>` removes a finished workflow's folder for good, after a separate confirmation.
- `.archive/` is inside `.fabwright/workflows/`, which the `.gitignore` block from `/fabwright:init` already ignores. If you commit your workflows, commit the move too.

The same commands without a skill: `fabwright-state archive (ID… | --all) [--dry-run] [--user-approved]`, `restore ID`, `delete ID… --user-approved`.

## Running a workflow in its own worktree

A workflow edits your working tree for as long as it runs. To keep working in your checkout meanwhile, or to run two workflows side by side, start the session in a [git worktree](https://code.claude.com/docs/en/worktrees): a second folder with its own files and its own branch, sharing the repository's history.

This puts the **whole session** in a worktree. It is not the per-task worktree isolation that the kit turns off (ADR-0007): inside the worktree, the workflow runs exactly as usual.

**When it is worth it.** Only when two things must run at once, such as a long workflow and your own work, or two workflows. A worktree starts without dependencies, so you install them again to build or serve the app there, and its branch cannot be checked out in your main checkout until you remove the worktree. For one workflow at a time, create a branch (`git checkout -b feat/…`) and run the workflow in your normal checkout.

**Before you start.**
- **Commit and push `.fabwright/config.json`.** By default, Claude Code branches the worktree from the remote's default branch (`worktree.baseRef: "fresh"`); with `"worktree": { "baseRef": "head" }` in your settings, a local commit is enough. A worktree without the config runs the workflow on the defaults, so your validation commands are missing. Fabwright never uses the `.fabwright/` of the main checkout the worktree sits in: each worktree keeps its own workflows.
- Add `.claude/worktrees/` to `.gitignore`.
- Gitignored files (`.env`, `node_modules`, build output) are not in a new worktree. List the ones to copy, such as `.env`, in a `.worktreeinclude` file at the root (`.gitignore` syntax), and install dependencies in the worktree before the workflow validates.

**Run it.**

```bash
claude --worktree order-filters        # creates .claude/worktrees/order-filters on branch worktree-order-filters
```

```text
/fabwright:start <development request>
```

**Pausing and resuming.** The workflow state (`.fabwright/workflows/`) is gitignored, so it lives only in the worktree's folder. Your main checkout does not see it, and its session-start notice does not list it.
- Give the worktree a name. Claude Code removes an unnamed worktree on exit when it has no uncommitted changes or new commits, and gitignored files such as the workflow state do not count as changes.
- When you exit with a workflow paused, choose to **keep** the worktree. Removing it deletes the branch and the workflow state.
- To come back, run `claude --worktree <name> --resume <session-id>` from your main checkout (the session ID is printed on exit). For a new session, open Claude Code inside the worktree's folder (`cd .claude/worktrees/<name> && claude`) and run `/fabwright:resume`.

**At the end.** The workflow does not commit in the worktree either. Review the change there and rename the branch if you like (`git branch -m worktree-order-filters feat/order-filters`). Then run `/fabwright:deliver` in the worktree, which commits on that branch, or commit, push and open the pull request yourself. Then exit and remove the worktree, or run `git worktree remove .claude/worktrees/<name>` from the main checkout.

Workflows in different worktrees do not see each other's changes. If two of them touch the same files, the conflict shows up when you merge the second branch.

## Inspecting state yourself

These are read-only, inside Claude Code or from a terminal via `<plugin>/bin/fabwright-state`:

```bash
fabwright-state list                  # all workflows
fabwright-state show [ID]             # summary + next action
fabwright-state validate [ID]         # manifest and config validity
fabwright-state config                # effective configuration, one line per setting (--full: JSON)
fabwright-state providers             # /grill-with-docs and Spec Kit detection
```

Never edit `manifest.json` by hand. The guard hook blocks it during workflows, and `fabwright-state` refuses to load an invalid manifest.
