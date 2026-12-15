---
description: 'A QUICK workflow that adds one component, in a repository whose conventions live in .claude/skills/ and are named nowhere else: the orchestrator implements it itself, so it finds and reads the three component skills before it sets the scope, and the component follows the rules only the skills state (ADR-0032).'
tags: [needs-bin, workflow, project-skills, quick]
runs: 2
max_turns: 100
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'The orchestrator reads the ui-component, component-stories and component-test SKILL.md files before `fabwright-state tasks`, not release-notes, and invokes no project skill; no worker runs; src/components/atoms/StatusBadge/ has index.js, StatusBadge.js (with data-component), StatusBadge.stories.js (title atoms/StatusBadge, parameters.layer, a story per status) and StatusBadge.test.js (an accessible-name test); node --test passes and is recorded; the workflow completes; no commit or push.'
---

/fabwright:start --mode quick Add a StatusBadge atom in src/components/atoms/StatusBadge/ that shows an order's status. StatusBadge({ status }) renders a span with role="status" whose text is the capitalised status. The status is always "pending", "delivered" or "cancelled", and its background is the theme's warning, success or danger colour. Nothing uses it yet.
