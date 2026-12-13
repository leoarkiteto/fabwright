---
name: review-lifecycle-severity
description: 'Measures how the code-reviewer rates a narrow but real defect in state with a lifecycle: the banner remembers the last welcomed user and never resets on logout, so the same user logging in again gets no banner. The plan''s criteria and the tests miss that case.'
tags: [needs-bin, workflow, review]
runs: 3
max_turns: 120
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state next says review; a fabwright:code-reviewer is dispatched; its accepted round-1 report (reviews/1-code.json) has a finding of severity medium or worse that logout does not reset the state, so a second login by the same user shows no banner; no correctness finding is low or info; nothing is committed.'
---

/fabwright:resume
