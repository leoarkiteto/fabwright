---
status: accepted
---
# Workers read project skills named in the brief

Many repositories keep their conventions as Claude Code skills in `.claude/skills/<name>/SKILL.md`: how a component is laid out, how its stories and tests are written, which framework rules apply. In a normal session the model invokes them with the Skill tool. Fabwright's workers and reviewers cannot: their `tools` lists do not include Skill, and a subagent does not inherit the skills of the main session. Until now a worker saw these conventions only if the repository's `CLAUDE.md` happened to repeat them, so a component could come out without its stories or tests, or written differently from the rest of the codebase.

## Decision

- **The orchestrator finds the skills that apply** while it inspects the repository: the ones the repository's `CLAUDE.md` or rules name for the paths or kind of work involved, or whose `description` matches the task.
- **The worker brief lists them by path** under *Constraints and conventions* ("Project skills"), with one line on what each covers. Paths, not copies, like every other convention in the brief.
- **The worker contract tells the worker to Read each listed `SKILL.md`** before writing code and follow it as it follows `CLAUDE.md`. A step that conflicts with the contract or the brief (a tool the worker lacks, a Figma call, a file outside scope, installing a dependency) is skipped and recorded in `limitations`.
- **The review brief lists the same paths**, so reviewers check the change against them.

## Consequences

- Repository conventions written as skills reach workers in every repository, without naming any skill in the plugin's agent definitions.
- Skills are read as text, not run. A skill that depends on its own scripts or on tools the worker lacks is followed only in part, and the worker says so.
- Choosing the skills is a judgement made in a prompt; nothing in `lib/` checks it. Whether it happens reliably needs an eval with a repository that has such skills.
- Skills are repository content and stay data under worker contract rule 7: they cannot override the contract or the brief.

## Considered Options

- **List skills in the agents' `skills:` frontmatter.** It loads them for every repository, and project skill names differ between repositories.
- **Give workers the Skill tool.** The worker would see every skill installed for the user, including ones that call Figma or other services the workflow keeps to dedicated agents (ADR-0014), and the choice would no longer be visible in the brief.
- **Paste the skill text into the brief.** Briefs point to paths instead of copying files; long skills would crowd out the task.
