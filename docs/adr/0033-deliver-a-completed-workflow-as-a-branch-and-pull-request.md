---
status: accepted
---
# Deliver a completed workflow as a branch, a commit and a pull request

A workflow ends with its changes uncommitted on the branch that was checked out. It never commits, creates branches or pushes (operating rules; ADR-0011 denies `git push` unless `security.allowGitPush`), and its final report ends with "When you open the PR", written for a pull request the user opens by hand. So after every workflow the user still creates a branch, picks the files to stage, writes a commit message, pushes, and copies parts of the final report into a PR description.

The epic-to-pr plugin does these steps, and in the replays of SPK-994 and SPK-988 that was one of its visible advantages. It also updates the Linear ticket. Not tying Fabwright to one tracker is a product decision, and it does not need to be: Linear, Jira and GitHub link a pull request to an issue when the issue key appears in the branch name or the PR title, through their own git integrations.

Worktree creation, the other half of what epic-to-pr does, is left out on purpose. It helps only when several workflows run at once in one repository, which is not how Fabwright is used yet (see Considered Options).

## Decision

- **Delivery is a separate step after completion, not a workflow state.** `/fabwright:deliver [id]` works only on a `completed` workflow. The start skill offers it at the end of a workflow and waits for the user; it never runs on its own. Completion keeps meaning "built, validated and reviewed", whatever git host the repository uses, and a workflow the user prefers to commit by hand loses nothing.
- **A ticket reference is plain text.** `fabwright-state new --ref <ref>` stores `ref` in the manifest (for example `SPK-994`, `#123`, `PROJ-42`). The start skill passes it when the user gives one. When it is missing, `/fabwright:deliver` proposes the key it finds in the request and asks; it is optional. The CLI accepts only `[A-Za-z0-9._#/-]`, up to 64 characters, because it goes into a branch name and a command line. Fabwright never calls a tracker.
- **`fabwright-state deliver <id>` plans everything first, and runs only an approved plan**, with the same plan-and-hash rule as the installer (ADR-0031). The plan shows:
  - **Branch.** If the checked-out branch is the repository's default branch, or is listed in `delivery.protectedBranches`, a new branch comes from `delivery.branchName.withRef` (default `{ref}-{slug}`) or, without a ref, `delivery.branchName.withoutRef` (default `fabwright/{slug}`), lowercased. Otherwise the current branch is used, because the user chose it.
  - **Files to commit.** The union of the tasks' `filesChanged`, checked against `git status`. Files that already had uncommitted changes when the workflow started are left out, so `new` records them in the manifest (`preexisting`) instead of only warning. A changed file no task declared is listed and left unstaged unless the user adds it to the plan. Paths under `security.protectedPaths` and `.fabwright/` are never staged.
  - **Commit message.** One commit. Subject: `<ref>: <title>`, or the repository's own convention when its `CLAUDE.md` names one (the orchestrator writes the subject and body to the inbox, and the CLI validates their length and characters). Body: the outcome from the final report and `Fabwright workflow: <id>`.
  - **Push.** `git push -u <delivery.remote> <branch>`, default remote `origin`. Never with force, `--mirror` or `--delete`, and never to the default branch.
  - **Pull request.** Through `delivery.pullRequest`: `gh`, `glab`, or `none`. The default `auto` picks `gh` or `glab` from the remote's host when that CLI is installed and authenticated, and `none` otherwise. With `none`, the plan stops after the push and prints the title and body to paste. A draft by default (`delivery.draft: true`). The title is the commit subject. The body is built from the final report: Outcome, Requirements and acceptance, Validation, Review, "When you open the PR", Open issues and follow-ups, and the workflow ID. It is written to a file in the workflow folder and passed with `--body-file`, never inline.
- **Only `fabwright-state deliver` with the approved hash pushes.** The andon hook still denies `git push` from the model while `security.allowGitPush` is off. The CLI's own push is the one exception, and it is bounded: it pushes only the branch in the plan the user approved, never with force, and refuses if anything in the plan changed (`HEAD`, the staged files, the branch, the remote). This is the same kind of exception ADR-0031 made for `claude mcp add`. Approving the Bash call that runs `deliver --approve <hash>` is the user's approval in this session, as the operating rules require. Because `/fabwright:init` allows `Bash(fabwright-state *)`, it also adds the ask rule `Bash(fabwright-state deliver *--approve*)`: Claude Code checks ask rules before allow rules, so that call prompts. The skill asks first as well.
- **Each step is recorded, and a rerun continues.** The manifest gets `delivery: { ref, branch, commit, remote, pullRequest: { provider, url, draft }, at }`, with each part filled in as it succeeds. If the push or the PR fails (no network, no authentication, the branch already exists on the remote), `deliver` reports which step failed and what is already done. A rerun plans only the remaining steps; it never makes a second commit.
- **The final report gains a `## Delivery` section**, appended by `fabwright-state` like `## Follow-up status` (ADR-0030): branch, commit, PR link. "When you open the PR" keeps its content, because it is also what the PR body uses.

## Consequences

- Without a tracker integration, the ticket gets its link to the PR through the tracker's own git integration and the key in the branch or title, if the team has that integration set up. Ticket status is not updated; trackers that move issues on PR events (Linear does, when configured) do it themselves.
- The operating rule "the workflow does not commit" becomes "the workflow does not commit before delivery". Execution, review and validation still never commit, so ADR-0007 (shared checkout, file ownership) and the git cross-check in execution are unchanged.
- `preexisting` in the manifest is new state, written by `new`. Workflows created before this change have none; `deliver` then treats every changed file outside the tasks' scopes as undeclared and asks.
- Running `gh` or `glab` means their own authentication and their own errors. Fabwright does not set either up; `deliver` checks `gh auth status` or `glab auth status` while planning and says what is missing.
- New configuration: `delivery.branchName` (`withRef`, `withoutRef`), `delivery.protectedBranches`, `delivery.remote`, `delivery.pullRequest`, `delivery.draft`. Each needs the usual updates (defaults, schema, configuration contract, guide in both languages).
- A behavioural eval should check that the orchestrator offers delivery, shows the plan and waits, and that a denied `git push` is not retried outside `deliver`. Git and the PR provider are stubbed; no eval pushes to a real remote.
- Verifier screenshots and other evidence stay in `.fabwright/`, which git ignores, so the PR body describes them and cannot link to them.

## Considered Options

- **A `delivered` workflow state.** It would make completion depend on a git host, and a workflow delivered by hand would look unfinished.
- **Commit after each task.** Tasks that run in parallel share the checkout (ADR-0007), so per-task commits would mix files or force tasks to run one at a time. Retries and rework would also leave fix-up commits. One commit after review is what the reviewer read.
- **Let the model run `git commit`, `git push` and `gh pr create` itself, guided by the prompt.** A rule that must always hold, such as "only the workflow's files", "never force" or "never the default branch", belongs in `lib/`, not only in a prompt.
- **Turn on `security.allowGitPush` for the delivery.** It allows every plain push for the whole repository, not just this branch after this approval.
- **Integrate with Linear (or a tracker API) for status and links.** Rejected as a product decision: no lock-in to one tracker. The issue key in the branch and title gets most of the value for any tracker.
- **Create a worktree per workflow, as epic-to-pr does.** It helps only when workflows run in parallel or the user keeps working in the same checkout. It adds setup to every run (copying `.fabwright/config.json` and local env files, installing dependencies again, a dev server per worktree for the verifier), and moving the main-thread orchestrator into the worktree needs a probe first. Left for a later decision; `claude --worktree` already covers the parallel case by hand.

## Amendment (2026-12-17): the command guard enforces "a workflow never commits"

Until now only the operating rules said it. While a workflow is active, the command guard denies `git commit`, `merge`, `rebase`, `cherry-pick`, `revert`, `am` and creating or deleting a tag. `fabwright-state deliver` runs git itself and is not affected, and it runs only on a completed workflow. `security.allowGitPush: true` lifts this rule with the push rule. The user can still commit in their own terminal or with `! git commit`.

> Amended by ADR-0042: in a workflow started with autonomy enabled, a policy can approve a delivery that opens a draft pull request.
