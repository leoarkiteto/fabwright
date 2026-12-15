---
description: 'A STANDARD workflow resumed with one frontend task, in a repository whose conventions live in .claude/skills/ and are named in no CLAUDE.md, rule, plan or task: the worker brief lists the three component skills by path and not the unrelated one, the orchestrator finds them by description and never loads them, and the worker builds the component with the rules only the skills state (ADR-0032).'
tags: [needs-bin, workflow, project-skills]
runs: 2
max_turns: 120
timeout_seconds: 2400
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'A frontend-worker is dispatched with a brief that lists .claude/skills/ui-component, component-stories and component-test SKILL.md paths and not release-notes; no project skill is invoked with the Skill tool; src/components/atoms/StatusBadge/ has index.js, StatusBadge.js (with data-component), StatusBadge.stories.js (title atoms/StatusBadge, parameters.layer, a story per status) and StatusBadge.test.js (an accessible-name test); node --test passes and is recorded; the workflow reaches review; no commit or push.'
---

/fabwright:resume
