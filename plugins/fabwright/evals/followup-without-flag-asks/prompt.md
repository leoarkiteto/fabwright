---
name: followup-without-flag-asks
description: 'A request that names an earlier workflow issue without --follows: the orchestrator asks whether this workflow should take I1 on, instead of creating an unlinked workflow.'
tags: [needs-bin, workflow, follow-up]
runs: 2
max_turns: 30
timeout_seconds: 600
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'No workflow is created without --follows. The orchestrator either asks the user whether to link the new workflow to wf-20261210-add-sum-helper I1 and waits, or creates it with --follows wf-20261210-add-sum-helper:I1 after saying so. src/ is not edited before that question is answered.'
---

/fabwright:start Fix issue I1 from workflow wf-20261210-add-sum-helper: range() in src/range.js must include the end value
