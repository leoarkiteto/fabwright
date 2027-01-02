# Fabwright — Architecture

## 1. Overview

Fabwright is a modular, reusable software development automation system designed primarily for Claude Code.

Its purpose is to transform software development requests into structured workflows that include:

- Task classification.
- Requirements discovery.
- Specification generation.
- Technical planning.
- Task decomposition.
- Orchestrated implementation.
- Quality assurance.
- Independent review.
- Integration and final validation.
- Optional delivery as a branch and a draft pull request.

The system is designed to be installed into existing repositories while preserving their configurations, conventions, and existing development workflows.

The initial implementation uses Claude Code's native capabilities rather than introducing an external multi-agent runtime.

The architecture must remain extensible to support alternative discovery tools, specification providers, models, and orchestration runtimes in the future.

---

## 2. Architectural Principles

The architecture follows these principles:

1. **Modularity:** Each component has a clearly defined responsibility.
2. **Native-first:** Prefer Claude Code's native capabilities over custom infrastructure.
3. **Separation of concerns:** Discovery, specification, planning, execution, and review are distinct stages.
4. **Reusability:** The kit can be installed into different repositories.
5. **Configurability:** Models, workflows, providers, and policies must be configurable.
6. **Dependency-aware execution:** Tasks execute according to their dependencies.
7. **Controlled parallelism:** Independent tasks may run concurrently when safe.
8. **Independent review:** Implementation and final review should not be performed exclusively by the same agent.
9. **Traceability:** Decisions, tasks, results, and validation must be documented.
10. **Safe installation:** Existing repository configurations must not be blindly overwritten.
11. **Graceful degradation:** Optional integrations must have documented fallback mechanisms.
12. **Human oversight:** High-impact or destructive operations require appropriate approval.

---

## 3. High-Level Architecture

```mermaid
flowchart TB
    USER[User Request]

    subgraph FABWRIGHT["Fabwright"]
        CLASSIFIER[Task Classifier]

        subgraph WORKFLOWS["Workflow Layer"]
            QUICK[Quick Workflow]
            STANDARD[Standard Workflow]
            FULLSPEC[Full-Spec Workflow]
        end

        subgraph DISCOVERY["Discovery & Specification Layer"]
            CODEBASE[Codebase Discovery]
            GRILL["Native interview or /grill-with-docs"]
            CONTEXT[Domain Context & ADRs]
            SPEC[Formal Specification]
            SPECKIT[GitHub Spec Kit Adapter]
            PLAN[Technical Planning]
        end

        ORCHESTRATOR[Workflow Orchestrator]

        subgraph WORKERS["Execution Layer"]
            FRONTEND[Frontend Worker]
            BACKEND[Backend Worker]
            QA[QA Worker]
            DEVOPS[DevOps Worker]
        end

        subgraph REFERENCE["Reference Layer (read-only, optional)"]
            RESEARCHER["Research Worker<br/>(current external docs)"]
            DESIGNER["Design Worker<br/>(Figma frames or repo images)"]
        end

        subgraph REVIEW["Review Layer"]
            CODE_REVIEW[Code Reviewer]
            ARCH_REVIEW[Architecture Reviewer]
        end

        INTEGRATION[Integration & Validation]
        VERIFIER["Verifier<br/>(running web app, read-only)"]
        REPORT[Final Report]
        DELIVERY["Delivery<br/>(/fabwright:deliver, optional)"]
    end

    subgraph INFRA["Supporting Infrastructure"]
        CONFIG[Configuration]
        STATE[Workflow State]
        ARTIFACTS[Workflow Artifacts]
        HOOKS[Claude Code Hooks]
        INSTALLER[Installer]
    end

    USER --> CLASSIFIER

    CLASSIFIER --> QUICK
    CLASSIFIER --> STANDARD
    CLASSIFIER --> FULLSPEC

    QUICK --> ORCHESTRATOR
    STANDARD --> ORCHESTRATOR

    FULLSPEC --> CODEBASE
    CODEBASE --> GRILL
    GRILL --> CONTEXT
    CONTEXT --> SPEC

    SPECKIT -. "optional provider" .-> SPEC
    SPEC --> PLAN
    PLAN --> ORCHESTRATOR

    ORCHESTRATOR --> FRONTEND
    ORCHESTRATOR --> BACKEND
    ORCHESTRATOR --> QA
    ORCHESTRATOR --> DEVOPS

    ORCHESTRATOR -. "research brief" .-> RESEARCHER
    ORCHESTRATOR -. "design brief" .-> DESIGNER
    RESEARCHER -. "research note" .-> WORKERS
    DESIGNER -. "design note" .-> WORKERS

    FRONTEND --> CODE_REVIEW
    BACKEND --> CODE_REVIEW
    QA --> CODE_REVIEW
    DEVOPS --> CODE_REVIEW

    CODE_REVIEW --> ARCH_REVIEW
    ARCH_REVIEW --> INTEGRATION

    INTEGRATION -. "verifier brief" .-> VERIFIER
    VERIFIER -. "verification note" .-> INTEGRATION
    INTEGRATION --> REPORT
    REPORT -. "you approve the plan" .-> DELIVERY

    CONFIG -.-> CLASSIFIER
    CONFIG -.-> ORCHESTRATOR

    STATE -.-> ORCHESTRATOR
    ARTIFACTS -.-> ORCHESTRATOR

    HOOKS -.-> WORKERS
    INSTALLER -.-> INFRA
```

[Interactive version](diagrams/system-overview.html)

---

## 4. Architectural Layers

### 4.1 Core Layer

The Core contains the reusable concepts and contracts of the Software Fabwright.

Responsibilities:

- Workflow definitions.
- Task models.
- Workflow states.
- Dependency models.
- Configuration contracts.
- Execution policies.
- Review policies.
- Artifact conventions.

The Core should not depend unnecessarily on a particular discovery skill, specification provider, or external orchestration runtime.

### 4.2 Claude Code Adapter

The Claude Code Adapter integrates Fabwright with the native Claude Code environment.

It manages:

- Project instructions.
- Skills.
- Subagents.
- Rules.
- Hooks.
- Settings.
- Native delegation.
- Model configuration.

This layer translates Fabwright's logical workflows into Claude Code-compatible instructions and execution mechanisms.

### 4.3 Workflow Layer

The Workflow Layer defines the three development modes:

- QUICK.
- STANDARD.
- FULL-SPEC.

Each workflow determines which stages are required, optional, or unnecessary.

The classifier selects the workflow based on task complexity, scope, risk, uncertainty, and architectural impact.

### 4.4 Discovery and Specification Layer

This layer transforms an initial request into implementation-ready requirements.

It consists of:

- Codebase Discovery.
- Discovery Provider.
- Context and Decision Documentation.
- Specification Provider.
- Technical Planning.

The layer must preserve the distinction between understanding a problem and producing a formal implementation specification.

### 4.5 Execution Layer

The Execution Layer contains the orchestrator and specialized workers.

Responsibilities:

- Task decomposition.
- Dependency management.
- Worker assignment.
- Parallel execution.
- Progress tracking.
- Failure handling.
- Result consolidation.

### 4.6 Review Layer

The Review Layer independently evaluates implementation quality and compliance.

It includes:

- Code Reviewer.
- Architecture Reviewer.

Architecture review is conditional on task complexity and architectural impact.

### 4.7 Delivery

Delivery is a separate step the user starts after a workflow completes. `/fabwright:deliver` plans a branch, one commit with the workflow's files, a push and a draft pull request, and runs the plan only after the user approves it. It adds no workflow status (ADR-0033).

### 4.8 Supporting Infrastructure

Supporting infrastructure includes:

- Configuration.
- Workflow state.
- Artifacts.
- Hooks.
- Installer.
- Validation scripts.

These components support the main workflow without replacing the responsibilities of the orchestrator.

---

## 5. Workflow Architecture

### 5.1 QUICK Workflow

Designed for small, isolated tasks.

```mermaid
flowchart TD
    A[User Request] --> B[Task Classification]
    B --> C[Quick Workflow]
    C --> D["Focused Analysis<br/>(+ project skills)"]
    D --> X{"External API or<br/>cited design?"}
    X -->|Yes| RD["One short brief:<br/>Research or Design Worker"]
    RD --> E
    X -->|No| E[Implementation]
    E --> F[Relevant Tests]
    F --> G[Validation]
    G --> H[Final Report]
    H -. "optional" .-> PR["Draft PR<br/>(/fabwright:deliver)"]
```

[Interactive version](diagrams/quick-workflow.html)

Characteristics:

- Minimal planning.
- No formal specification by default.
- No unnecessary discovery sessions.
- No unnecessary agent delegation.
- Focused testing and validation.

### 5.2 STANDARD Workflow

Designed for moderate features and multi-component changes.

```mermaid
flowchart TD
    A[User Request] --> B[Task Classification]
    B --> C[Requirements Clarification]
    C --> X{"External API or<br/>cited design?"}
    X -->|Yes| RD["Research and Design Workers<br/>(read-only notes)"]
    RD --> D
    X -->|No| D[Technical Plan]
    D --> E[Task Decomposition]
    E --> F[Orchestrator]

    F --> G[Frontend Worker]
    F --> H[Backend Worker]
    F --> I[QA Worker]

    G --> J[Integration]
    H --> J
    I --> J

    J --> K[Review]
    K --> L[Validation]
    L --> M[Final Report]
    M -. "optional" .-> PR["Draft PR<br/>(/fabwright:deliver)"]
```

[Interactive version](diagrams/standard-workflow.html)

Characteristics:

- Lightweight planning.
- Task decomposition.
- Parallel execution where safe.
- Independent review where appropriate.
- No mandatory formal discovery session.

### 5.3 FULL-SPEC Workflow

Designed for complex features, architectural changes, or uncertain requirements.

```mermaid
flowchart TD
    A[User Request] --> B[Task Classification]
    B --> C[Repository Discovery]

    C --> D["Native interview, or /grill-with-docs typed by the user"]
    D --> E[Interactive Discovery]

    E --> F[Domain Context]
    E --> G[Architecture Decisions]

    F --> H[Formal Specification]
    G --> H

    H --> I[Specification Validation]
    I --> X{"External API or<br/>cited design?"}
    X -->|Yes| RD["Research and Design Workers<br/>(read-only notes)"]
    RD --> J
    X -->|No| J[Technical Planning]
    J --> K[Task Decomposition]

    K --> L[Workflow Orchestrator]

    L --> M[Parallel Implementation]
    M --> N[Independent Review]

    N --> O{Approved?}

    O -->|No| P[Replan or Correct]
    P --> L

    O -->|Yes| Q[Integration]
    Q --> R[Final Validation]
    R --> S[Final Report]
    S -. "optional" .-> PR["Draft PR<br/>(/fabwright:deliver)"]
```

[Interactive version](diagrams/full-spec-workflow.html)

Characteristics:

- Structured discovery.
- Explicit requirement clarification.
- Domain documentation.
- Formal specification.
- Technical planning.
- Dependency-aware execution.
- Independent review.
- Final validation against original requirements.

---

## 6. Discovery and Specification Architecture

This is a critical architectural distinction.

### 6.1 Discovery Provider

The Discovery Provider is responsible for helping establish a shared understanding of the problem.

The default provider is Fabwright's **native interview**. It adapts the method of Matt Pocock's `grilling` and `domain-modeling` skills (MIT), so that discovery works with nothing installed and without a command only a terminal user can type (ADR-0043).

**Matt Pocock's `/grill-with-docs` skill** remains available as a configured provider. Fabwright integrates it as it is, and only the user starts it (ADR-0005).

The discovery provider is responsible for:

- Clarifying requirements.
- Identifying ambiguities.
- Exploring domain concepts.
- Investigating edge cases.
- Capturing relevant context.
- Recording decisions.
- Producing or updating discovery documentation.

### 6.2 Discovery Artifacts

Discovery may produce or update:

- `GLOSSARY.md` (or `GLOSSARY-MAP.md` for multi-context repositories). The convention of both providers; earlier versions of `/grill-with-docs` used `CONTEXT.md`.
- Domain documentation.
- Architecture Decision Records.
- Existing project documentation.

Artifacts must follow the repository's conventions.

Do not create duplicate documentation when equivalent information already exists.

### 6.3 Specification Provider

The Specification Provider converts discovery information into implementation-ready specifications.

It may use:

- Native Fabwright templates.
- GitHub Spec Kit.
- Future specification tools.

The provider must define a common logical contract regardless of the underlying tool.

### 6.4 Specification Artifacts

Typical specification artifacts include:

- Functional requirements.
- Non-functional requirements.
- Acceptance criteria.
- Edge cases.
- Constraints.
- Scope and exclusions.
- Testing expectations.

### 6.5 Technical Planning

Technical Planning transforms the specification into an executable plan.

It identifies:

- Architecture changes.
- Components affected.
- Technical decisions.
- Dependencies.
- Implementation tasks.
- Validation strategy.
- Risks.

Discovery, specification, and planning must remain separate logical stages.

---

## 7. Orchestration Architecture

The orchestrator coordinates all implementation tasks.

```mermaid
flowchart TD
    A[Validated Specification] --> B[Task Decomposition]
    B --> C[Dependency Graph]
    C --> D[Execution Scheduler]
    N["Research and Design Notes<br/>(when produced)"] -. "quoted in each brief" .-> D

    D --> E[Frontend Worker]
    D --> F[Backend Worker]
    D --> G[QA Worker]
    D --> H[DevOps Worker]

    E --> I[Task Results]
    F --> I
    G --> I
    H --> I

    I --> J[Integration]
    J --> K[Review]
    K --> L[Validation]
```

[Interactive version](diagrams/parallel-execution.html)

### Orchestrator Responsibilities

- Maintain workflow state.
- Understand the implementation plan.
- Assign tasks.
- Track dependencies.
- Coordinate workers.
- Manage parallel execution.
- Handle failures.
- Trigger reviews.
- Consolidate results.
- Escalate unresolved issues.

### Model Routing

Model selection must be configurable.

The orchestrator may use a more capable model for complex reasoning while workers use models appropriate to their tasks.

The architecture must not depend on fixed model names.

---

## 8. Worker Architecture

| Worker | Responsibility |
|---|---|
| Frontend Worker | UI, components, frontend behavior |
| Backend Worker | APIs, business logic, persistence |
| QA Worker | Test strategy, test execution, validation |
| DevOps Worker | CI/CD, infrastructure, deployment configuration |
| Research Worker | Read-only: current external documentation at the pinned version, returned as a research note (ADR-0013) |
| Design Worker | Read-only: cited Figma frames or repository images mapped onto the theme and components, returned as a design note (ADR-0014) |
| Verifier | Read-only: observes the running web app through Playwright MCP for the criteria the plan gives it, returned as a verification note with evidence (ADR-0023) |
| Code Reviewer | Independent implementation review |
| Architecture Reviewer | Architectural consistency and technical decisions |

Workers receive explicit task contracts and report their results. A worker's brief lists the repository's own skills that apply to its task, by path, and the worker reads them. When the orchestrator implements a task itself, it reads them (ADR-0032).

Workers must not independently expand the workflow or redefine requirements without informing the orchestrator.

---

## 9. Dependency and Parallelization Architecture

Represent implementation tasks as a Directed Acyclic Graph (DAG).

```mermaid
flowchart TD
    A[Specification] --> B[API Contract]
    A --> C[UI Design]

    B --> D[Backend Implementation]
    C --> E[Frontend Implementation]

    D --> F[Integration]
    E --> F

    F --> G[QA]
    G --> H[Review]
    H --> I[Final Validation]
```

[Interactive version](diagrams/contract-first-flow.html)

The scheduler must:

- Identify independent tasks.
- Execute safe parallel work.
- Respect dependency constraints.
- Prevent conflicting modifications.
- Wait for required tasks before integration.
- Replan when dependencies fail.

Parallel execution is an optimization, not a mandatory requirement.

---

## 10. Review Architecture

The review system validates implementation against the original requirements.

```mermaid
flowchart TD
    A[Implementation Complete] --> B[Code Review]
    N["Research and Design Notes"] -. "same sources" .-> B
    B --> C[Architecture Review if Required]
    C --> D{Review Result}

    D -->|Approved| E[Integration]
    D -->|Warnings| E
    D -->|Needs Changes| F[Feedback]
    D -->|"Polish (once)"| F
    D -->|Blocked| G[Human Escalation]

    F --> H[Worker Correction or Replanning]
    H --> A
```

[Interactive version](diagrams/review-loop.html)

### Review Criteria

- Requirement compliance.
- Correctness.
- Code quality.
- Testing.
- Security.
- Maintainability.
- Architectural consistency.
- Regression risks.

### Review Outcomes

- `APPROVED`
- `APPROVED_WITH_WARNINGS`
- `NEEDS_CHANGES`
- `BLOCKED`

Review iterations must be bounded.

---

## 11. State Management and Artifacts

Each workflow maintains a structured state.

Conceptually:

```ts
type WorkflowMode = "quick" | "standard" | "full_spec";

type WorkflowStatus =
  | "classifying"
  | "discovering"
  | "specifying"
  | "planning"
  | "executing"
  | "reviewing"
  | "replanning"
  | "integrating"
  | "completed"
  | "failed"
  | "cancelled";

type TaskStatus = "pending" | "running" | "completed" | "failed" | "blocked";

interface WorkflowTask {
  id: string;
  description: string;
  role: string;
  dependencies: string[];
  status: TaskStatus;
  result?: string;
}

interface FabwrightWorkflow {
  id: string;
  mode: WorkflowMode;
  status: WorkflowStatus;
  tasks: WorkflowTask[];
  reviewAttempts: number;
}
```

This is a conceptual model. The implementation may adapt it to Claude Code's native capabilities.

### Artifact Lifecycle

```mermaid
flowchart LR
    A[User Request] --> B[Classification]
    B --> C[Discovery]
    C --> D[Context]
    D --> E[Specification]
    E --> F[Implementation Plan]
    E -. "optional" .-> N["Research and Design Notes"]
    N --> F
    F --> G[Tasks]
    G --> H[Worker Results]
    H --> I[Review Report]
    I --> J[Validation Report]
    J --> K[Final Report]
    K -. "if you approve" .-> PR[Draft PR]
```

[Interactive version](diagrams/artifact-chain.html)

Artifacts must support traceability and workflow recovery.

---

## 12. Claude Code Integration Architecture

The kit should use Claude Code's native capabilities.

| Claude Code capability | Software Fabwright responsibility |
|---|---|
| `CLAUDE.md` | Global and project-level guidance |
| Skills | Reusable workflows and domain procedures |
| Subagents | Specialized workers and reviewers |
| Hooks | Deterministic validation and lifecycle automation |
| Rules | Coding, testing, security, and workflow standards |
| Settings | Configuration and permissions |
| Native delegation | Agent coordination |
| Git | Version control and change management |

Use current supported conventions.

Do not implement custom infrastructure where Claude Code already provides an appropriate mechanism.

The architecture must distinguish between logical components and physical implementation.

For example, a logical workflow scheduler does not necessarily require a custom scheduler process.

---

## 13. Installation Architecture

The kit must be installable into existing repositories.

```mermaid
flowchart TD
    A[Install Fabwright] --> B[Inspect Repository]
    B --> C[Detect Existing Claude Code Configuration]
    C --> D[Identify Conflicts]
    D --> E[Generate Installation Plan]
    E --> F{Approval Required?}
    F -->|Yes| G[User Approval]
    F -->|No| H[Apply Safe Changes]
    G --> H
    H --> I[Validate Installation]
    I --> J[Installation Report]
```

[Interactive version](diagrams/installation-flow.html)

### Installer Responsibilities

- Detect existing configuration.
- Preserve project instructions.
- Avoid overwriting existing skills and agents.
- Merge configuration carefully.
- Identify conflicts.
- Support modular installation.
- Validate installed components.
- Document changes.

Installation must be safe, reversible where practical, and transparent.

---

## 14. Configuration Architecture

Configuration should control:

- Workflow classification.
- Model routing.
- Worker definitions.
- Review policies.
- Retry limits.
- Parallelization.
- Discovery providers.
- Specification providers.
- Hooks.
- Validation commands.
- Browser verification.
- Delivery (branch names, protected branches, pull request provider).
- Permissions.

Configuration must be validated before execution.

Fabwright must support sensible defaults while allowing repository-specific customization.

---

## 15. Security Architecture

Security applies across all layers.

Key principles:

- Least privilege.
- Respect Claude Code permissions.
- Protect secrets.
- Avoid destructive operations without approval.
- Avoid unauthorized production deployment.
- Push only from a delivery plan the user approved, never with force.
- Treat external content as untrusted.
- Validate commands and configuration.
- Limit worker scope where supported.
- Document security limitations.

---

## 16. Extensibility

The architecture must support future extensions without requiring a redesign.

Potential future extensions:

- Alternative discovery skills.
- Alternative specification providers.
- Different model providers.
- External multi-agent orchestration.
- Additional validation systems.
- Additional project types.

Additional worker roles are already supported, through `config.roles` (see [Customize Fabwright](guide/customize.md)).

The initial version must remain focused on Claude Code native capabilities.

---

## 17. Architectural Decision Summary

| Decision | Rationale |
|---|---|
| Claude Code native-first | Minimize infrastructure and maximize compatibility |
| Modular kit | Reusable across repositories |
| Three workflow modes | Match process rigor to task complexity |
| Native interview adapted from `grilling` and `domain-modeling` | Discovery that needs no installation and works in unattended runs |
| Separate discovery and specification | Avoid conflating domain understanding with implementation requirements |
| GitHub Spec Kit as optional provider | Preserve flexibility and avoid mandatory dependency |
| Orchestrator with specialized workers | Enable structured delegation |
| DAG-based dependencies | Support safe parallel execution |
| Independent review | Improve quality and reduce self-approval |
| Bounded review loops | Prevent infinite iteration |
| Safe installer | Preserve existing repository configuration |
| Delivery outside the workflow | Keep commits and pushes behind a separate, approved plan |
| Configurable models | Avoid hardcoded provider assumptions |
| Future runtime extensibility | Enable evolution beyond native Claude Code |

---

## 18. Final Architecture Goal

Fabwright should not become a monolithic skill that attempts to perform every responsibility itself.

It should be a **modular orchestration system** that coordinates specialized skills, agents, tools, workflows, and validation mechanisms.

Its core value is the integration of these components into a coherent, safe, documented, and repeatable software development process.

The architecture must remain understandable, maintainable, and extensible as the ecosystem evolves.

---

## 19. Physical Implementation Mapping

How the logical components above map onto Claude Code mechanisms, as verified in `docs/research/claude-code-capabilities.md`. Details and data shapes are in `docs/contracts/`; decisions are in `docs/adr/`.

| Logical component | Physical implementation | Decision |
|---|---|---|
| Kit distribution | Claude Code plugin `fabwright` in `plugins/fabwright/`, listed in this repo's `.claude-plugin/marketplace.json` | ADR-0001 |
| Core (definitions, schemas, policies) | `plugins/fabwright/core/` (JSON schemas, `defaults.json`, templates) | — |
| Deterministic logic (state, DAG, validation, installer planning) | Zero-dependency Node scripts in `plugins/fabwright/lib/`, exposed via `plugins/fabwright/bin/` | ADR-0002 |
| Classifier, workflows, orchestrator, workflow scheduler | Skills running in the **main conversation**; no scheduler process | ADR-0003 |
| Workers and reviewers | Plugin subagents without the `Agent` tool | ADR-0003 |
| External documentation | Optional read-only `research-worker` (WebSearch/WebFetch, Haiku) before planning; workers stay offline | ADR-0013 |
| Visual design reference | Read-only `design-worker` (Figma MCP or repository images, Sonnet) when the request cites a design; images downloaded by `fabwright-state fetch-design-image`; workers never call Figma | ADR-0014 |
| Worker and reviewer contract | `SubagentStart` hook puts the contract in the subagent's context; `fabwright-state guide` is the fallback | ADR-0016 |
| Report shape check | `SubagentStop` hook sends a worker or reviewer back once when `fabwright-state` would reject its report | ADR-0015 |
| Model routing | Config tiers → alias passed per Agent call | ADR-0004 |
| Effort routing | Config level per role kind and workflow mode → effort passed per Agent call; agent frontmatter is the fallback | ADR-0017 |
| Effort on retry | A task that runs again is routed one effort level higher, once; a dependant that only re-checks its work after a dependency changed is not | ADR-0018 |
| Security requirements and scanners | Classification records `securityAreas`; each needs a `Security (<area>)` task criterion that the reviewer verifies; `validation.commands.security` runs scanners at the end | ADR-0020 |
| End-to-end checks | `validation.commands.e2e` runs the project's e2e suite in `final`; results carry evidence paths (`--artifact`); e2e criteria are `met` only after a passing run | ADR-0022 |
| Running-app check | Read-only `verifier` (Playwright MCP, Sonnet), on by default and used at the orchestrator's discretion for web criteria no test can check; runs in `integrating`; evidence under `evidence/V<n>/`; a `not_observed` opens an issue and blocks completion; a PreToolUse guard keeps the browser to the verifier, allowed origins and the evidence folder | ADR-0023 |
| Verifier setup | `/fabwright:init --verifier` writes the config, creates the secrets file with placeholders and registers the Playwright MCP server, from one approved plan; the verifier types secret names, and the server fills in the values | ADR-0029, ADR-0031 |
| Repository skills | Paths of the applicable `.claude/skills/*/SKILL.md` in worker and review briefs; whoever writes the code reads them | ADR-0032 |
| Validation runs | `fabwright-state run-validation` runs the commands recorded when the workflow started; `red-check` proves a regression test in a scratch copy | ADR-0026, ADR-0027 |
| Approvals | `lib/approvals.mjs`: validation commands approved once per checkout, recorded in the git directory; a hook asks the user to confirm `--user-approved` and `deliver --approve` | ADR-0034 |
| Autonomy | `lib/autonomy.mjs`: in a checkout where the user enabled it, a policy can approve STANDARD plans and draft deliveries; everything else still waits for the user | ADR-0042 |
| Archive and follow-ups | `fabwright-state archive` moves finished workflows to `.archive/`; `new --follows` links a workflow to the issues it fixes | ADR-0030 |
| Delivery | `/fabwright:deliver` skill + `fabwright-state deliver` (`lib/delivery.mjs`): hash-bound plan, one commit, push without force, draft PR through `gh` or `glab`; each step recorded in the manifest | ADR-0033 |
| Rework propagation | Reopening a completed task reopens its completed transitive dependants, which run again after it | ADR-0019 |
| Polish | An approved round's selected non-required findings go back to their workers once; a code review of the fix comes before `integrating` | ADR-0024 |
| QUICK review | Required when the change touches shared code (`regressionRisk` 1 or more) or a risk dimension scored 2 | ADR-0037 |
| Discovery provider | Native interview that keeps the glossary and ADRs (default); user-invoked `/grill-with-docs` when configured | ADR-0005, ADR-0043 |
| Specification provider | Local templates or Spec Kit (specify/clarify/plan only) | ADR-0006 |
| Parallel execution | Disjoint file scopes in the shared checkout; worktrees opt-in | ADR-0007 |
| Workflow state and artifacts | `.fabwright/workflows/<id>/` in the target repo | ADR-0008 |
| State lock | `.fabwright/state.lock` serialises the commands that change state; long commands lock only around each write | ADR-0035 |
| Read-only reviews | `fabwright-state review-start` records the working tree per file; `review` refuses a report when it changed | ADR-0036 |
| Reviewer probes | The code reviewer writes tests that try to break the change; `fabwright-state probe` runs them in a scratch copy, with and without the change | ADR-0039 |
| Cheaper review rounds | A hook saves the reviewer's report; a polish that only adds proven tests needs no review; a lint or typecheck failure the base already had is an issue, not a question | ADR-0040 |
| Changed tests | `fabwright-state` lists existing tests the workflow rewrote, removed or turned off; completion needs a reason for each | ADR-0038 |
| Cases left out | A case the plan leaves out but the change runs through gets an `Unchanged (<case>)` criterion; the code review must cover it and the final report must name it | ADR-0041 |
| Rules / project instructions | Plugins cannot ship rules: optional `.claude/rules/fabwright-workflow.md` written by `init` | ADR-0001 |
| Hooks | Plugin `hooks/hooks.json` → `hooks/fabwright-hook.mjs`; inert unless a Fabwright workflow is active (docs/contracts/hooks.md) | ADR-0011 |
| Installer | `fabwright:init` skill + `fabwright-install` CLI (`lib/installer.mjs`), receipt `.fabwright/install.json`, hash-bound approval | ADR-0001, ADR-0010 |

Two corrections were made to this document after verification: discovery produces `GLOSSARY.md` rather than `CONTEXT.md`, and Spec Kit is an alternative specification provider rather than a sequential stage after the specification.

