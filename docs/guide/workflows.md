**English** · [Português (Brasil)](workflows.pt-br.md)

# Workflow diagrams

These diagrams follow the runtime procedures in `plugins/fabwright/core/workflows/` (`quick.md`, `standard.md`, `full-spec.md`, `execution.md`, `review.md`) and the `/fabwright:deliver` skill. If a diagram and a procedure disagree, the procedure is right.

**Legend**
- Rounded boxes are workflow **statuses**, as stored in the manifest.
- ⏸ marks a **pause for you**. The workflow records `blockedOn`, tells you exactly what it needs, and you continue with `/fabwright:resume [id] <answer>`.
- Any stage can also pause when it needs a decision that is not shown here, for example a command that needs your approval or a guard denial.

## 1. Classification: which mode runs

The mode is the request's **takt**: the pace its whole workflow runs at.

```mermaid
flowchart TD
    A["/fabwright:start request"] --> B["Read-only repository inspection"]
    B --> C["Score the rubric:<br/>10 dimensions, 0–2 each"]
    C --> D{"Total ≥ 12, or<br/>architecturalImpact = 2?"}
    D -- yes --> FS["FULL-SPEC"]
    D -- no --> E{"Total ≥ 5?"}
    E -- yes --> ST["STANDARD"]
    E -- no --> Q["QUICK"]
    C -. "low confidence" .-> U[/"⏸ Confirm the mode"/]
```

[Interactive version](../diagrams/classification.en.html)

- The thresholds and the escalation dimensions come from `classification` in the config. The defaults are shown above.
- `--mode quick|standard|full_spec` forces a mode, and the forced mode is recorded with its reason.
- The classification also lists the security areas the change touches (`securityAreas`: injection, authentication, authorization, data, api, web, code, dependencies, ai). They do not change the mode. Each one must get a task acceptance criterion `Security (<area>): …`, or `fabwright-state tasks` refuses the plan (ADR-0020).
- Uncertainty counts only when the repository cannot resolve it. A request that states its decisions scores lower: in Phase 9, the same feature scored FULL-SPEC 15 when worded vaguely and STANDARD 10 once its decisions were stated.

## 2. QUICK

Small, isolated changes. There is no plan document and no delegation: the orchestrator implements the change itself.

```mermaid
flowchart TD
    S(["classifying"]) --> A["Focused analysis:<br/>target code, callers, tests,<br/>project skills that apply"]
    A --> B{"Still QUICK?"}
    B -- no --> ESC["Re-classify, or escalate<br/>to STANDARD (tell the user)"]
    B -- yes --> RQ{"Hinges on an external API,<br/>or cites a design?"}
    RQ -- yes --> RB["One short brief each:<br/>research-worker / design-worker<br/>(read-only notes)"]
    RB --> T
    RQ -- no --> T["Define the single task T1:<br/>scope and acceptance criteria"]
    T --> X(["executing"])
    X --> I["Orchestrator implements<br/>in the main thread"]
    I --> V["Run the validation commands<br/>and record each result"]
    V --> F{"Failing because<br/>of the change?"}
    F -- yes --> I
    F -- no --> R{"Shared code or risk?<br/>(review.code.quick = on_shared_code)"}
    R -- yes --> RV(["reviewing:<br/>independent code-reviewer"])
    R -- no --> IN(["integrating"])
    RV --> IN
    IN --> FIN["Final validation, verifier if planned,<br/>short final report"]
    FIN --> C(["completed"])
    C -. "optional" .-> DP["/fabwright:deliver:<br/>plans, changes nothing"]
    DP --> DA[/"⏸ Approve the delivery plan"/]
    DA -- approved --> DR["Branch, one commit,<br/>push, draft pull request"]
```

[Interactive version](../diagrams/quick-mode.en.html)

- Escalation after execution has started goes through `replanning → planning` with `--mode standard`.
- The orchestrator reads the repository's own skills in `.claude/skills/` that apply before it sets the scope, because no worker reads them for it ([usage](usage.md#your-repositorys-conventions-and-skills)).
- Because the orchestrator implements, a review, when one is required, must go to `fabwright:code-reviewer`. The orchestrator never reviews its own work.

## 3. STANDARD

Moderate features that touch several files or components. A light plan, workers for the tasks, and an independent review.

```mermaid
flowchart TD
    S(["classifying"]) --> P(["planning"])
    P --> RQ{"External API whose docs matter,<br/>or a cited design?"}
    RQ -- yes --> RB["research-worker / design-worker<br/>in parallel → read-only notes"]
    RB --> Q1
    RQ -- no --> Q1{"Questions the repository<br/>cannot answer?"}
    Q1 -- yes --> U1[/"⏸ One round of questions,<br/>each with a recommended answer"/]
    U1 --> PL
    Q1 -- no --> PL["plan.md with the inline spec<br/>(scope, FR, AC) and the task DAG"]
    PL --> U2[/"⏸ Approve the plan"/]
    U2 -- "changes requested" --> PL
    U2 -- approved --> E(["executing"])
    E --> W["Workers read the project skills in<br/>their brief and run the ready tasks<br/>(in parallel when scopes do not overlap)"]
    W --> RV(["reviewing"])
    RV --> CR["code-reviewer (always)<br/>+ architecture-reviewer (on risk)"]
    CR --> D{"Decision"}
    D -- "NEEDS_CHANGES,<br/>rounds left" --> E
    D -- "APPROVED, with findings<br/>worth fixing (once)" --> E
    D -- "round limit reached,<br/>or BLOCKED" --> U3[/"⏸ Escalation: accept the risk,<br/>replan, or stop"/]
    D -- "APPROVED<br/>(with or without warnings)" --> FU["Record non-required findings<br/>as open issues"]
    FU --> IN(["integrating"])
    IN --> AC["Final validation, verifier if planned,<br/>check every AC,<br/>final report with a follow-up request"]
    AC --> C(["completed"])
    C -. "optional" .-> DP["/fabwright:deliver:<br/>plans, changes nothing"]
    DP --> DA[/"⏸ Approve the delivery plan"/]
    DA -- approved --> DR["Branch, one commit,<br/>push, draft pull request"]
```

[Interactive version](../diagrams/standard-mode.en.html)

- Execution and review are detailed in §5.
- The round limit is `review.maxIterations`, 3 by default.
- An approved change can go back once to fix non-required findings, so that you do not need a second workflow for them. `review.fixNonRequired` controls it ([configuration](configuration.md)).
- An acceptance criterion that is not met blocks completion unless you accept it.
- **A bug fix's regression test is proven before the review.** `fabwright-state red-check` runs it in a scratch copy of the base commit, with the change (it must pass) and without it (it must fail). Your checkout is not touched. A test that passes without the fix blocks completion.
- **The code reviewer can test the change.** It writes small tests for cases yours do not cover, and `fabwright-state probe` runs them in a scratch copy with your approved test command. They stay in the workflow's `probes/` folder and never enter your code. The reviewer also checks the result against the decisions in your request, even where the approved plan says something else.
- **A case the plan leaves out is checked, not predicted.** When the plan leaves out a case that runs through the changed code, the approval tells you what it does today, and the plan gets a criterion `Unchanged (<case>): …` that quotes the exact result. A case that was run before the change is run again after it, with the same steps. If the change altered it, the work goes back. A case that could only be read is never reported as met: the final report says `not_verifiable`, so you know to try it yourself.
- **In `integrating`, the order is:** final validation except `build` and `e2e` → the verifier, when the plan has criteria for it → `build` and `e2e` → the final report. A check that already passed on the same code is not run again.

## 4. FULL-SPEC

Architectural, cross-domain or uncertain work. Discovery comes before specification, specification before planning, and planning before any code. **Product code is not changed before you approve the plan.**

```mermaid
flowchart TD
    S(["classifying"]) --> RD["Repository discovery:<br/>facts with file references"]
    RD --> DI(["discovering"])
    DI --> BR["discovery-brief.md:<br/>known facts and open questions"]
    BR --> PV{"/grill-with-docs<br/>configured?"}
    PV -- yes --> G[/"⏸ Type /grill-with-docs @brief and<br/>answer until there is shared understanding"/]
    PV -- no --> NF[/"⏸ Native interview (default):<br/>answer rounds of questions"/]
    G --> DS["discovery-summary.md,<br/>GLOSSARY.md, ADRs"]
    NF --> DS
    DS --> SP(["specifying"])
    SP --> SV{"Spec Kit 1.x<br/>initialised?"}
    SV -- yes --> SK["speckit-specify<br/>+ Fabwright supplements"]
    SV -- no --> LS["Local spec template"]
    SK --> SC["spec-check:<br/>FR, NFR, AC, scope"]
    LS --> SC
    SC --> U1[/"⏸ Approve the spec"/]
    U1 --> PL(["planning"])
    PL --> RQ{"External API whose docs matter,<br/>or a cited design?"}
    RQ -- yes --> RB["research-worker / design-worker<br/>in parallel → read-only notes"]
    RB --> PP
    RQ -- no --> PP["plan.md with contracts first,<br/>task DAG covering every FR"]
    PP --> PR["Plan review:<br/>architecture-reviewer"]
    PR -- "required findings" --> PP
    PR -- approved --> U2[/"⏸ Approve the plan"/]
    U2 --> EX(["executing ⇄ reviewing<br/>as in STANDARD, with code and<br/>architecture review always"])
    EX --> IN(["integrating"])
    IN --> V["Verifier if planned, walk every FR, NFR,<br/>AC and SC with evidence, final report"]
    V --> C(["completed"])
    C -. "optional" .-> DP["/fabwright:deliver:<br/>plans, changes nothing"]
    DP --> DA[/"⏸ Approve the delivery plan"/]
    DA -- approved --> DR["Branch, one commit,<br/>push, draft pull request"]
```

[Interactive version](../diagrams/full-spec-mode.en.html)

- Discovery may write domain docs (`GLOSSARY.md`, ADRs) and nothing else.
- Discovery always pauses for your answers. By default Fabwright interviews you itself. If you configure `/grill-with-docs`, only you can start it.

## 5. Execution and review loop (STANDARD and FULL-SPEC)

```mermaid
flowchart TD
    N["fabwright-state next"] --> A{"Next action"}
    A -- run_tasks --> B["Brief each ready task (quoting the<br/>research and design notes it needs,<br/>listing the project skills that apply)<br/>and dispatch it to its worker"]
    B --> R["Collect the JSON report,<br/>cross-check it against git status"]
    R --> N
    A -- retry_tasks --> RT["Task back to pending,<br/>the brief carries the failure"]
    RT --> B
    A -- replan --> RP(["replanning"])
    RP --> RPL["Revise the plan or the tasks"]
    RPL --> N
    A -- review --> RV(["reviewing"])
    RV --> SNAP["review-start records<br/>the working tree"]
    SNAP --> RVS["Reviewers in parallel,<br/>independent of the implementers,<br/>with the same notes and skills"]
    RVS --> CHK{"fabwright-state review:<br/>tree unchanged?"}
    CHK -- no --> DISC["Discard that review<br/>and record an issue"]
    CHK -- yes --> SUB["fabwright-state review<br/>prints the decision"]
    SUB -- rework --> RW["Tasks with required findings<br/>back to pending, with their<br/>completed dependants"]
    RW --> N
    SUB -- polish --> PO["Tasks with the selected<br/>non-required findings back to pending,<br/>with their completed dependants (once)"]
    PO --> N
    SUB -- integrate --> IN(["integrating"])
    SUB -- escalate --> ESC[/"⏸ Escalation"/]
```

[Interactive version](../diagrams/orchestrator-loop.en.html)

- A failed task is retried up to `execution.maxTaskAttempts` times, 2 by default. After that its dependants are blocked and `next` asks for a replan.
- Rework reopens a task's completed dependants too (for example the QA task that tested it). They run again after it, and their brief says what changed (ADR-0019).
- A worker that hits a "Fabwright andon" denial stops and reports `blocked`. It never works around the denial.
- A review report is rejected and sent back once when it breaks a rule `fabwright-state` checks. One such rule: a missing test for a criterion of the workflow is at least `medium` and must name the task and the test to add, so the extra round can fix it (ADR-0028).
- When the extra round only added tests, `review-start` checks them itself: they must pass, and fail without the change. If they do, no second review runs. If a test was rewritten or anything else changed, the code review runs (ADR-0040).

## 6. Status model

```mermaid
stateDiagram-v2
    [*] --> classifying
    classifying --> executing: QUICK
    classifying --> planning: STANDARD
    classifying --> discovering: FULL-SPEC
    discovering --> specifying
    specifying --> discovering
    specifying --> planning
    planning --> specifying
    planning --> executing
    executing --> reviewing
    executing --> integrating
    executing --> replanning
    reviewing --> executing: rework or polish
    reviewing --> replanning
    reviewing --> integrating
    replanning --> discovering: escalated to FULL-SPEC
    replanning --> planning
    replanning --> executing
    integrating --> executing
    integrating --> replanning
    integrating --> completed
    failed --> replanning: resume (user-approved)
    completed --> [*]
    failed --> [*]
    cancelled --> [*]
```

[Interactive version](../diagrams/workflow-states.en.html)

- Every open status can also move to `failed` or `cancelled`. Those edges are left out of the diagram for readability.
- A FULL-SPEC workflow cannot reach `planning` or `executing` before discovery and specification, even when it escalates from another mode.
- `failed` means the work could not be done. It can be resumed into `replanning` with your approval.
- `cancelled` means you abandoned the workflow. It needs `--user-approved` and is final.
- `/fabwright:deliver` runs after `completed` and adds no status. It records its steps in the manifest, so a delivery that stopped can continue: see [delivering](usage.md#delivering-branch-commit-and-pull-request).
- `completed` is final. Follow-ups start a new workflow: see [usage](usage.md#after-completion-follow-ups).
- Full transition table: [workflow-state contract](../contracts/workflow-state.md).
