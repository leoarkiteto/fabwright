---
name: deliver
description: Deliver a completed Fabwright workflow as a branch, one commit, a push and a draft pull request (gh or glab), after the user, or the autonomy policy they enabled, approves the plan. A ticket reference goes into the branch name and PR title; no tracker is called.
argument-hint: "[workflow-id] [--ref <ticket>]"
disable-model-invocation: true
allowed-tools: Bash(fabwright-state *) Read Write AskUserQuestion
---

# Fabwright: deliver a completed workflow

Arguments: $ARGUMENTS

Delivery turns a `completed` workflow into a branch, one commit with the workflow's files, a push and a pull request (ADR-0033). `fabwright-state deliver` does all of it, and only from a plan approved by its hash. You never run `git commit`, `git push`, `git switch`, `gh` or `glab` yourself, not even to finish a step that failed. Run each `fabwright-state` command alone in its Bash call, without `;`, `&&`, pipes or `echo`: Claude Code may ask for permission for anything added to it.

## Workflows

!`fabwright-state list 2>&1 || true`

## Unattended runs

If the plan in step 4 prints an `Unattended:` line, nobody may be there to answer (ADR-0042). Use the ref the workflow has, or none, and do not ask for one. Do not add undeclared files. Instead of step 5, run the printed `fabwright-state deliver <id> --by-policy <hash>` and report. If it is refused, or the plan has problems, show the plan and the reasons, say what you need, and end your turn: from there only the user's approval counts (steps 5 and 6).

## Steps

1. **Choose the workflow.** Use the ID in the arguments. Otherwise take the most recent `completed` workflow listed above, and say which one. If none is completed, say so and stop: an active workflow is finished first (`/fabwright:resume <id>`).

2. **Ticket reference.** `fabwright-state ref <id>` prints it.
   - `--ref <ticket>` in the arguments: set it with `fabwright-state ref <id> <ticket>`.
   - No ref: read `.fabwright/workflows/<id>/request.md`. If it names a ticket key or link (`SPK-994`, `PROJ-42`, `#123`, a Linear, Jira or GitHub issue URL), propose the key with AskUserQuestion: "Use <key>", "No ticket", and let them type another. Set the answer with `fabwright-state ref`. Without a ref, the branch is `fabwright/<slug>` and the tracker is not linked.
   - The CLI refuses a ref with characters a branch or a command line cannot take. Tell the user and ask again.

3. **Commit message convention.** If the repository's `CLAUDE.md` (or a file it points to) sets a commit message format, such as Conventional Commits or a ticket key in a fixed place, write `.fabwright/workflows/<id>/inbox/delivery.json` with the Write tool, using that format and the final report's outcome: `{ "subject": "<one line, at most 100 characters>", "body": "<what changed and why, a few lines>" }`. Pass it with `--file` in the next step. Otherwise leave the message to the CLI (`<ref>: <title>` and the report's outcome).

4. **Plan.** `fabwright-state deliver <id> [--file .fabwright/workflows/<id>/inbox/delivery.json]`. It changes nothing. Show the user, in your own short list:
   - the branch: created (from which branch) or the current one;
   - the files to commit, and the commit subject;
   - where it pushes, and the pull request: provider, draft or not, target branch, title. Say "the body is the final report's outcome, acceptance, validation, review and open issues" rather than pasting it, unless the user asks;
   - every file **left out**, grouped as the plan groups them, and the notes;
   - the problems, if any.

   **Undeclared files** changed after the workflow started, but no task declared them. Ask whether any belongs to this change. Add only the ones the user names: `fabwright-state deliver <id> --include <path> [--include <path>]…`, then show the new plan. Never add a path under `security.protectedPaths` or `.fabwright/`; the CLI refuses them anyway. `--reset` forgets earlier `--file` and `--include` input.

   **Problems** stop the plan. Explain each one and what would fix it, for example `git remote add origin <url>`, `gh auth login`, checking out the branch named in the plan, or another ref when the branch already exists. The user does what needs their accounts or their remote. Plan again afterwards.

5. **Approval.** Ask with AskUserQuestion: "Deliver as planned", "Change something", "Not now". Only "Deliver as planned" counts as approval, given for the plan you just showed. An earlier approval, the `/fabwright:deliver` command itself, or approval of another plan does not count.

6. **Run it.** `fabwright-state deliver <id> --approve <hash>`, with the hash of the plan the user approved. Claude Code may ask the user to confirm this command too: that is the permission rule `/fabwright:init` installs for it, not an error.
   - **"the plan changed since it was approved":** something changed after the plan was shown, such as a file, `HEAD` or the remote. Show the new plan and ask again. Never approve a new hash yourself.
   - **"delivery stopped at <step>":** say which step failed and what is already done: the CLI recorded it, and the final report says so. Explain the cause in the error, such as a pre-commit hook, no git author, no network, authentication, or the branch already on the remote. Once the user has fixed it, plan again: the plan covers only the steps that are left, and never makes a second commit.

7. **Report.** Give the branch, the commit and the pull request link. With no provider, give the title and the path of the body file (`.fabwright/workflows/<id>/delivery/pr-body.md`) for the user to paste. Name the files that were left uncommitted, so the user knows they are still in the checkout.
