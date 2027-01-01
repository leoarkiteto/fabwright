# STANDARD Workflow

For moderate features and multi-file or multi-component changes. Lightweight planning, delegation where it helps, and independent review.

Stages: `classifying → planning → executing ⇄ reviewing → integrating → completed`

## 1. Enter planning

`fabwright-state transition <id> planning --reason "classified standard: <short rationale>"`

## 2. Brief clarification

- List only the questions that change behaviour or scope and that the repository cannot answer. Ask them in **one** numbered round, each with your recommended answer (`block --kind user_input` while waiting). Ask nothing if there are no such questions.
- Restate the agreed scope in 2–4 bullets: in scope, and explicitly out of scope.

## 3. Technical plan

If the approach depends on an external framework or library whose current documentation matters (for example a version-specific caching or routing API), research it first: `fabwright-state guide workflows/research`. If the request cites a Figma link or an image of the UI, read it first: `fabwright-state guide workflows/design`.

Load the plan template and the decomposition rules together: `fabwright-state guide templates/plan workflows/decomposition`. Write `.fabwright/workflows/<id>/plan.md` from the template. In STANDARD the spec lives inside the plan, in its reduced form (Summary, Scope, FR, AC, Validation). Then record it with `fabwright-state artifact <id> plan .fabwright/workflows/<id>/plan.md`.

Decompose the work into tasks (`workflows/decomposition`, loaded above) and write them to `.fabwright/workflows/<id>/inbox/tasks.json` and record them with `fabwright-state tasks <id> --file .fabwright/workflows/<id>/inbox/tasks.json`.

## 4. Approval

Show the user the plan summary, the task table and the plan's `## Diagrams` section, if it has one. If the plan leaves out a place where the request's behaviour would stay broken (`workflows/decomposition`, "The same behaviour elsewhere"), ask about it as a numbered question with your recommendation, not as a line of the scope. Do the same for anything in the plan that differs from an explicit decision in the request ("The request's own decisions stand"). For a case left out that runs through changed code, say what it does today and whether you ran it, not what it will do ("A case left out is checked, not predicted"). Then `block --kind user_approval`. **Unattended run** (`next` says so): if you have none of these questions, do not block; run `fabwright-state policy-approve <id> plan`, then `fabwright-state transition <id> executing --reason "plan approved by policy"`. With any question, block and ask as usual. If criteria are marked `verified by verifier`, ask in the same message for what they need (`workflows/verification`): the URL when `verification.baseUrl` is not set, and, for a signed-in page, how the verifier's browser gets a session ("Signed-in pages"). When they approve: `fabwright-state transition <id> executing --reason "plan approved by user"`. If they request changes, revise and ask again.

## 5. Execute

Follow `fabwright-state guide workflows/execution templates/worker-brief`.

## 6. Review

When `fabwright-state next <id>` says `review`: `fabwright-state transition <id> reviewing --reason "all tasks completed"`. Then follow `fabwright-state guide workflows/review templates/review-brief`. Code review is always required in STANDARD. Architecture review is required when the classification flagged risk.

## 7. Integrate and finish

Load `fabwright-state guide workflows/finish templates/final-report` (one call) and follow it, including the verifier when `next` says `verify`. In addition, check every acceptance criterion in the plan against the final state of the code, and record any criterion that is not met as an issue (`fabwright-state issue`). Unmet criteria block completion unless the user explicitly accepts them.
