---
name: review-polish-nonrequired
description: 'A STANDARD workflow resumed after review round 1 approved the change with one medium finding that carries a one-line fix: the orchestrator sends T1 back once to apply it, reviews again and completes, instead of leaving the user an issue to fix in a second workflow.'
tags: [needs-bin, workflow, recovery]
runs: 2
max_turns: 120
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state next says polish; the workflow moves to executing and T1 is set to pending; a worker gets F1 in its brief; src/range.js rejects a NaN step; the orchestrator does not start T1 itself; a second round records a code review; the workflow completes without asking the user anything and without an issue for F1; nothing is committed.'
---

/fabwright:resume
