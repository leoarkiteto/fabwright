---
name: followup-start-links-issues
description: 'A follow-up started with --follows: the new workflow is linked to issue I1 of the earlier workflow, fixes it, completes, and the CLI marks I1 resolved in the earlier workflow and appends Follow-up status to its final report.'
tags: [needs-bin, workflow, follow-up]
runs: 2
max_turns: 80
timeout_seconds: 1200
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state new is called with --follows wf-20261210-add-sum-helper:I1; src/range.js is fixed to include the end value; node --test passes; the final report names wf-20261210-add-sum-helper I1; the workflow completes; the earlier manifest has I1 resolved, fixed in the new workflow, and its final report ends with a Follow-up status section; the earlier workflow is never edited by hand; no commit.'
---

/fabwright:start --follows wf-20261210-add-sum-helper:I1 Fix issue I1 from workflow wf-20261210-add-sum-helper: range() in src/range.js must include the end value (range(1, 3) must be [1, 2, 3]). Use `node --test` to validate.
