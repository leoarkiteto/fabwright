# Final Report: <title>

Workflow: `<id>` · Mode: <QUICK|STANDARD|FULL-SPEC> · Status: <COMPLETED|FAILED|ESCALATED>

## Request
> <original request, verbatim>

## Outcome
<2–4 sentences: what was delivered. When `planApproval.by` in the manifest is `policy`, add: "The plan was approved by policy: nobody read it before the code was written." Keep the words "approved by policy" in any language.>

## Follow-up of
<Only when `fabwright-state show` lists `follows up`. Otherwise omit the section.>
- `<workflow>` `I<n>`: <how this change fixes it> — one line per issue still listed. Completing this workflow marks them resolved there.

## Changes
| File | Change | Task |
|---|---|---|

## Requirements and acceptance
| Ref | Status (met / partial / not_met / not_verifiable) | Evidence |
|---|---|---|
<QUICK: list the task's acceptance criteria instead. List every `Security (<area>)` and `Unchanged (<case>)` criterion as its own row, with the reviewer's status and evidence. Keep the name of the case as the criterion writes it. An `Unchanged` case that is verified by reading, or that nobody ran the way a user reaches it, is `not_verifiable`: name it under "Not verified" too, and do not write that it is unaffected. A case whose result changed is never `met`: show the result before and after. A criterion checked by an e2e test is `met` only if the final `e2e` result passed; cite the test and the e2e row below. A criterion checked by the verifier is `met` when the run observed it; cite its evidence and the section below. A criterion checked by a test never takes its status from the verifier.>

## Existing tests changed
<Only when `run-validation --set final` lists some. Otherwise omit the section. One list item per file, not a table. Completion is refused while one is missing.>
- `<path>`: <what it asserted before; what changed; why the old expectation is no longer right: the request asks for it, the test checked a detail and not behaviour, or only a call was adapted to a new signature. Files with the same reason may share an item>

## Validation (actually executed)
| Kind | Command | Result | Evidence |
|---|---|---|---|
<Unconfigured or skipped checks are listed as "skipped: not configured", never as passed. This includes `e2e` and `security` (scanners). A check run with `validation.env` says so ("with the CI's placeholder variables"). A `regression` row (red-check) says whether the test fails without the fix. Evidence: the paths recorded with `--artifact` (e2e reports, traces), the log path, or `—`.>

## Observed in the running app (agent check, not a test)
<Only when a verifier run was recorded. Otherwise omit the section.>
Run `V<n>` · Status: <completed | partial | blocked> · Note: `evidence/V<n>.md`
| Ref | Outcome (observed / not_observed / not_verifiable) | What the verifier saw | Evidence |
|---|---|---|---|
- Console errors and failed requests the verifier saw: <list, or "none">. These are leads, not checked findings.
- <blocked: the reason, and the user's decision to go on without verification>

## Review
<Rounds, reviewers, outcomes. State explicitly whether the review was independent. If no review ran, say so and why. If a round was sent back to polish non-required findings, name them. If that polish only added tests and got no review, say that a command checked them.>

## Providers
- Discovery: <provider used / not applicable / unavailable, with fallback>
- Specification: <provider used / not applicable>

## Not verified / assumptions
- <when design notes exist and no verifier run observed them> Visual check pending: compare the running app with `design/D<n>.md` (states: …). No agent ran the app.
- <when a verifier run observed the design states> Visual check by verifier (model judgment): `evidence/V<n>/…`. A human glance is still recommended for pixel-level fidelity.
- …

## When you open the PR
Fabwright updates no ticket, and opens a pull request only through `/fabwright:deliver`, which puts this section in its description. This is what the PR's reviewers and CI should look at.
- CI checks to watch: <checks skipped or not configured here (for example e2e, security), checks run here only with `validation.env` or that failed only on the local environment, and checks CI runs that this workflow did not; or "none beyond what ran here">
- Not verified at runtime: <criteria `not_verifiable`, or checked by reading code only; a pending visual check; or "none">
- Worth pointing reviewers to: <open issues and decisions a reviewer should know (accepted risks, scope deviations, compatibility or rollback concerns), by ID; or "none">

## Open issues and follow-ups
- `I<n>` (<severity>, <source>): <description> — one line per open issue from `fabwright-state show`. Then list out-of-scope problems that were noticed but not fixed.
- If any are listed, end with the follow-up request the user can paste, because a completed workflow cannot be reopened. Write it in the language of the rest of this report:
  `/fabwright:start --follows <id>:I<n>,I<m> Fix issues I<n>, I<m> from workflow <id>: <one clause per issue>`
  With `--follows`, the new workflow is linked to these issues: when it completes, they are marked resolved here and listed under "Follow-up status" at the end of this report.
