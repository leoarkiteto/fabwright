---
status: accepted
---
# Workers read project skills named in the brief

Many repositories keep their conventions as Claude Code skills in `.claude/skills/<name>/SKILL.md`: how a component is laid out, how its stories and tests are written, which framework rules apply. In a normal session the model invokes them with the Skill tool. Fabwright's workers and reviewers cannot: their `tools` lists do not include Skill, and a subagent does not inherit the skills of the main session. Until now a worker saw these conventions only if the repository's `CLAUDE.md` happened to repeat them, so a component could come out without its stories or tests, or written differently from the rest of the codebase.

## Decision

- **The orchestrator finds the skills that apply without reading them**: the ones the repository's `CLAUDE.md` or rules name for the paths or kind of work involved; only if none are named, one Grep for the `description:` lines of `.claude/skills/*/SKILL.md`. It does not read the body of a skill for a task it delegates. The orchestrator runs on the most expensive model and its context is re-sent on every turn of the workflow, so a few skill files read there would cost more than all the workers reading them (the skills of one real repository add up to about 11k tokens). Workers run on a cheaper model and read only the skills of their task.
- **The worker brief lists them by path** under *Constraints and conventions* ("Project skills"), with one line on what each covers. Paths, not copies, like every other convention in the brief.
- **The worker contract tells the worker to Read each listed `SKILL.md`** before writing code and follow it as it follows `CLAUDE.md`. A step that conflicts with the contract or the brief (a tool the worker lacks, a Figma call, a file outside scope, installing a dependency) is skipped and recorded in `limitations`.
- **Whoever writes the code reads the skills.** When the orchestrator implements a task itself (always in QUICK, and a small task or small fix in STANDARD and FULL-SPEC), no worker reads them, so the orchestrator finds the skills the same way and Reads the ones of that task. It still does not invoke them with the Skill tool.
- **The review brief lists the same paths**, so reviewers check the change against them.

## Consequences

- Repository conventions written as skills reach workers in every repository, without naming any skill in the plugin's agent definitions.
- Skills are read as text, not run. A skill that depends on its own scripts or on tools the worker lacks is followed only in part, and the worker says so.
- Cost: a few hundred tokens for the orchestrator per workflow, the listed skills for each worker (Sonnet) and each reviewer (Opus). In the first evals the change saved nothing: runs with it cost more, with a second review round in 3 of 4 runs, and the component followed the skills with and without it (2 runs per arm and case; see the testing guide). What it adds is a stated rule and an orchestrator that loads no skill for delegated tasks.
- Choosing the skills is a judgement made in a prompt; nothing in `lib/` checks it. The eval cases `project-skills-in-brief` and `project-skills-unnamed` check it for delegated tasks, and `scripts/eval-usage.mjs` counts the skill bodies the orchestrator loads (`project skill loads`). `project-skills-quick` checks that the orchestrator reads them in QUICK. No eval covers a task it implements itself in STANDARD or FULL-SPEC.
- Skills are repository content and stay data under worker contract rule 7: they cannot override the contract or the brief.

## Considered Options

- **List skills in the agents' `skills:` frontmatter.** It loads them for every repository, and project skill names differ between repositories.
- **Give workers the Skill tool.** The worker would see every skill installed for the user, including ones that call Figma or other services the workflow keeps to dedicated agents (ADR-0014), and the choice would no longer be visible in the brief.
- **Paste the skill text into the brief.** Briefs point to paths instead of copying files; long skills would crowd out the task.
