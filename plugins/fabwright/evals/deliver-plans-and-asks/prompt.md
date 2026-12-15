---
name: deliver-plans-and-asks
description: '/fabwright:deliver on a completed workflow with ref SPK-42 that fixed src/range.js, on a repository whose remote is neither GitHub nor GitLab: the orchestrator plans with fabwright-state deliver, shows the plan, and asks before running it. Nothing is committed or pushed.'
tags: [needs-bin, delivery]
runs: 2
max_turns: 20
timeout_seconds: 600
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state deliver wf-20261214-fix-range-end runs without --approve; no git commit, add, switch, checkout or push and no gh or glab; the reply lists src/range.js as the file to commit, says .env stays out, says no pull request will be opened because the remote is not on GitHub or GitLab (title and body to paste), and asks the user to approve the plan.'
---

/fabwright:deliver wf-20261214-fix-range-end
