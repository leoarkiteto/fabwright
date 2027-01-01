---
status: accepted
---
# Let a policy the user enabled approve plans and draft deliveries in unattended runs

The maintainer wants a service that picks up issues assigned to them in "Todo" (Linear first, GitHub Projects later), runs Fabwright on each one, opens a pull request, and calls them only when a decision is needed. The service would live in its own repository and run Claude Code with this plugin. Fabwright could not finish a workflow that way:

- STANDARD waited for the user to approve the plan, and FULL-SPEC for the spec and the plan.
- `/fabwright:deliver` needed the user's approval of each delivery plan (ADR-0033), and a hook returns `ask` for `deliver --approve` and `--user-approved` (ADR-0034). A headless session cannot answer.

The service could answer those prompts itself. The history would then say that the user approved something they never saw, which is what ADR-0034 set out to prevent.

## Decision

- **Autonomy is off by default, and nothing changes while it is off.** With it on, a policy can give two approvals: the plan of a STANDARD workflow, and a delivery that opens a draft pull request. QUICK has no plan approval, so there the policy approves only the delivery.
- **These always wait for the user:**
  - anything in FULL-SPEC, including an escalation to it;
  - a low-confidence classification, or a mode lighter than the one the rubric suggests;
  - a change that touches `securityAreas` (authentication, data, dependencies and so on), until real runs show that this is not needed. In STANDARD the user approves the plan. QUICK has no plan, so the user approves the start;
  - a question about behaviour or scope, a departure from the request, or a case the change makes worse;
  - everything `--user-approved` covers: accepted risks, failing checks, unresolved reviews, cancelling, deleting, and new or changed validation commands.

  Fabwright never merges, with or without the policy.
- **The policy is not the user.** It has its own commands, and `--user-approved` and `deliver --approve` keep their meaning and their prompts:
  - `fabwright-state policy-approve <id> plan` checks the conditions, records the approval and allows `executing`;
  - `fabwright-state deliver <id> --by-policy <hash>` runs a delivery plan under the rules of ADR-0033.

  The manifest records who approved (`planApproval.by`, and `approvedBy` in the history and the delivery). The final report and the pull request say that nobody read the plan before the code was written. A new task list or classification removes the plan's approval.
- **`fabwright-state` checks what it can, and refuses otherwise.** For a plan: autonomy is enabled, the mode is STANDARD, the workflow is not blocked, and none of the conditions above that it can see applies. For a delivery: autonomy is enabled, the mode is QUICK or STANDARD, the workflow completed without any `--user-approved` waiver or `accepted_risk` issue, the pull request is a new draft, and the plan has no problems, no undeclared files and none added by hand.
- **A person, or the service they run, enables it for one checkout, outside the model's session.** The record is in the git directory, next to the approved commands (ADR-0034), so a clone never brings it. It covers only workflows started while it is on, and turning it off stops both approvals at once. The hooks deny the model the command that enables it, and its file tools the record. `fabwright-state` also refuses to enable it when `CLAUDECODE` is set. `.fabwright/config.json` cannot enable it, because a committed config can come from someone else.
- **When the policy does not apply, the workflow stops as it does today:** `blockedOn` is recorded and the turn ends. The service passes the question on, and continues with `/fabwright:resume` and the user's answer.
- **Fabwright still calls no tracker** (ADR-0033). Reading issues, moving them and commenting belong to the service.

## Consequences

- **Tested only with unit and CLI tests,** against a local remote and a fake `gh`. No model has run a workflow under the policy yet.
- **The user reads the plan after the code is written.** A wrong plan costs a whole run, and the draft pull request becomes the first human check.
- **Whether a question is open is the model's judgement.** The CLI sees a recorded block, not a question the model decided not to ask. This is the main risk, and behavioural evals should measure it before the service runs unattended.
- In an interactive workflow, plan approval is still only a prompt instruction: `fabwright-state` lets `planning` move to `executing` without a record of it. With autonomy on, that transition needs the policy's approval or `--user-approved`.
- The guards read command text. A script that writes the record, or that runs the command without `CLAUDECODE`, gets past them.
- **Issue text is untrusted input**, and with autonomy on nobody reads the plan it led to. Fabwright's guards are not a sandbox. The service must isolate each run, limit its credentials to the repository, keep production secrets out, and cap time and cost.
- A new clone has no approved validation commands. The service's operator approves them, and the service must not approve changed ones by itself.
- Not verified: how the hooks' `ask` behaves in a session driven by the Agent SDK.

## Considered Options

- **The service answers the prompts as the user.** Rejected: it needs no change here, but it records approvals nobody gave.
- **Run with `bypassPermissions`.** Rejected: it removes Claude Code's other prompts too, and the playbooks would still stop for the plan.
- **A key in `.fabwright/config.json`.** Rejected: cloning a repository could turn it on, the same gap ADR-0034 closed for validation commands.
- **Let the policy cover FULL-SPEC.** Rejected: that mode exists for requests whose behaviour or architecture still needs the user's decisions.
- **Let the policy cover security areas in STANDARD.** Not chosen for now: it would call the user less often, but there is no evidence from real runs.
- **Turn Fabwright itself into the agent, with polling and tracker clients.** Rejected: it would need dependencies and a long-running process, against ADR-0002, and would tie the plugin to trackers, against ADR-0033.
