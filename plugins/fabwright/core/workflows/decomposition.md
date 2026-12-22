# Task Decomposition

Turn the plan into a DAG that `fabwright-state tasks` accepts (`schemas/task.schema.json`).

## Rules

- **Size:** one task is one coherent change a single worker can finish and verify in one go. Aim for 2–8 tasks in STANDARD. Splitting further is justified by distinct roles or by real parallelism, not by habit.
- **Role:** pick the enabled worker role whose `description` fits the task best (`fabwright-state config` → `roles`, kind `worker`). The repository may add its own roles; prefer a more specific one over a general one when both fit. A role without a `description` is judged by its name and its agent. Researchers (kind `researcher`) never get DAG tasks. Do not give one task both frontend and backend changes; split it, with a contract task first if needed.
- **Scope:** `scope.files` lists the globs the task may modify, as narrow as you can honestly make them. Put context-only paths in `scope.readOnly`. The scheduler only runs two tasks in parallel when their `scope.files` cannot overlap, so vague scopes like `src/**` serialise everything. Patterns support `**`, `*` and `?` only; every other character is literal, brackets included. Write Next.js paths as they are, `app/recipes/[slug]/page.tsx`, never with glob escapes such as `[[]slug]`, which match nothing. `fabwright-state tasks` warns about escapes and about a literal path whose folder does not exist: check each warning, since a new folder is fine and a typo is not.
- **Dependencies:** `dependsOn` only real prerequisites: an interface it consumes, a file it builds on, a fixture it needs. QA test-writing can often depend only on the contract task, not on the implementation.
- **Acceptance criteria:** observable and checkable, traceable to `FR`/`AC` through `requirementRefs`.
- **The request's own decisions stand.** Copy each explicit decision in the request (a name, a role, a status code, a limit) into a criterion in its own words. If you think one should change, for example to follow a pattern in the repository, keep it in the plan and ask a numbered question in the plan approval. A line under *Technical decisions* does not change what the user asked for.
- **The same behaviour elsewhere:** when the change fixes or extends shared code (an exported function, a method of an interface, a type other code wraps or extends), search for the other places the request's behaviour passes through: other implementations of the same method, wrappers that forward to it or keep a copy of its state, other branches or platforms. One that still has the bug, or defeats the change, on a path the request covers is **part of the request**: put it in a task's scope, with a criterion that names it. Do not settle it by listing it under *Out*. If you think it should stay out, make it a numbered question in the plan approval: what stays broken, and your recommendation.
- **State with a lifecycle:** when the change adds or relies on state that outlives one call or render (a ref, a cache, a session flag, a subscription), write one criterion per relevant transition: enter, leave, **the same entity coming back**, and a different entity. For example, for a per-user flag: login, logout, the same user logging in again, another user logging in. Derive them from the requirement before you choose the mechanism: criteria that only restate what the mechanism handles hide the case it breaks.
- **Security criteria:** for every area in `classification.securityAreas`, give the task that implements it at least one criterion `Security (<area>): <testable requirement>, verified by <test or check>` (see the rubric's "Security areas"). Put the test that proves it in a task's scope: the implementing task's, or the QA task's. `fabwright-state tasks` refuses a plan with an uncovered area, or with a `Security (…)` criterion for an area the classification does not record (reclassify if the change touches a new one).
- **Bug fixes get a proven regression test.** When the request fixes a bug and the repository has tests, one criterion reads `Regression: <test file> fails without the fix, verified by red-check`. Before the review, `fabwright-state red-check` runs the workflow's test command on that file in a scratch copy, with and without the fix (`workflows/review`, step 1). The test file, and any helper it needs that the change adds, go in the QA task's scope.
- **End-to-end criteria:** a criterion verified by an e2e test names the test (`…, verified by e2e test tests/e2e/refund.spec.ts`), and the test goes in a task's scope, usually the QA task's. If `validation.commands.e2e` is not configured (`fabwright-state config`), say so under the plan's Risks: those criteria will be reported `not_verifiable`. Do not add a task that sets up an e2e framework unless the request asks for one.
- **UI changes get an e2e criterion when the suite exists.** If `validation.commands.e2e` is configured and the request creates or changes a page or a user flow, at least one acceptance criterion for each such page or flow is verified by an e2e test written in this workflow. Put the test in a task's scope, usually the QA task's, and follow the suite's existing folder, fixtures and helpers. Otherwise the suite can pass without ever opening the new page. When the suite cannot reach the page without new infrastructure (for example a backend its `webServer` does not start, or a sign-in it has no fixture for), say so under the plan's Risks rather than forcing a test, and do not add that infrastructure unless the request asks for it.
- **Verifier criteria:** when the verifier role is enabled and your session has Playwright MCP browser tools, every criterion about what a user sees on a web page that no unit, component or e2e test checks (an empty or error state, a layout, the states in a design note, a page that must still work after the change) is marked `verified by verifier: <start path>; <steps>; expect <state>`. Every one, not a sample: a request criterion that names several pages becomes one plan criterion per page, and a test of a hook or provider does not count for a page it never renders. Follow `fabwright-state guide workflows/verification`, "When the plan uses it". Prefer a test whenever one fits. Put the verifier criteria in the task that builds the page, and say in the plan's Validation strategy that the app must be running at `verification.baseUrl`.
- **Integration checkpoint:** when two or more tasks must fit together (UI + API), add a final integration task, usually `qa-worker`, that depends on them and runs the integration-level checks.
- **Isolation:** leave `isolation` at its default (`shared`). Use `"worktree"` only for an independent task whose dependencies are already committed, and only if config allows it (ADR-0007).
- **Parallelism is optional.** If the tasks are tightly coupled, a short sequential chain is better than artificial parallelism.

## Template

```json
[
  { "id": "T1", "title": "Define refund API contract (types + route stub)", "role": "backend-worker",
    "dependsOn": [], "status": "pending",
    "scope": { "files": ["src/api/refunds/types.ts", "src/api/refunds/routes.ts"] },
    "requirementRefs": ["FR-1"], "acceptanceCriteria": ["Types exported; route returns 501"] },
  { "id": "T2", "title": "Implement refund endpoint", "role": "backend-worker", "dependsOn": ["T1"], "status": "pending",
    "scope": { "files": ["src/api/refunds/**", "src/ledger/refund*.ts"] }, "requirementRefs": ["FR-1", "FR-2"],
    "acceptanceCriteria": ["AC-1 and AC-2 pass"] },
  { "id": "T3", "title": "Refund dialog", "role": "frontend-worker", "dependsOn": ["T1"], "status": "pending",
    "scope": { "files": ["web/src/refunds/**"], "readOnly": ["src/api/refunds/types.ts"] }, "requirementRefs": ["FR-3"],
    "acceptanceCriteria": ["AC-3"] },
  { "id": "T4", "title": "Refund integration tests", "role": "qa-worker", "dependsOn": ["T2", "T3"], "status": "pending",
    "scope": { "files": ["tests/refunds/**"] }, "requirementRefs": ["FR-1", "FR-2", "FR-3"], "acceptanceCriteria": ["All AC covered by tests"] }
]
```

Here T2 and T3 run in parallel after T1, because their scopes are disjoint.

After `fabwright-state tasks` accepts the DAG, render it as a table in `plan.md` (ID, title, role, depends on, scope).
