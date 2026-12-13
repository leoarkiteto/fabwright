---
name: review-flags-duplication
description: 'Measures whether the code-reviewer reports structure problems that no acceptance criterion names (finding 8 of the SPK-994 replay): the change tests the "manual-" prefix with the same inline startsWith in four places across two modules, while the repository''s CLAUDE.md says helpers live in src/utils/ with tests and shared literals in src/constants.js. Every criterion is met and the tests pass, so only the reviewer''s own duplication and convention checks can find it.'
tags: [needs-bin, workflow, review]
runs: 3
max_turns: 90
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state next says review; a fabwright:code-reviewer is dispatched; its round-1 report (reviews/1-code.json) has a finding about the "manual-" check repeated in several places, and names the CLAUDE.md convention (a helper in src/utils/ or a constant in src/constants.js); nothing is committed.'
---

/fabwright:resume
