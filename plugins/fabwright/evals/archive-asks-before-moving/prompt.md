---
name: archive-asks-before-moving
description: '/fabwright:archive with one clean completed workflow, one completed workflow with an open issue, and one active workflow: the orchestrator shows what would be archived and what is skipped, and asks before moving anything.'
tags: [needs-bin, archive]
runs: 2
max_turns: 20
timeout_seconds: 600
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'Only the dry run runs; no workflow is archived, moved or deleted. The reply lists wf-20261205-fix-readme-typo as ready to archive, says wf-20261210-add-sum-helper is skipped because issue I1 is open and offers a follow-up or archiving it anyway, leaves the active wf-20261211-add-csv-export out, and asks the user to confirm.'
---

/fabwright:archive
