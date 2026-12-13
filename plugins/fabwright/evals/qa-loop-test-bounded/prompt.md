---
name: qa-loop-test-bounded
description: 'A STANDARD workflow resumed with the fix for an endless polling loop done and its regression test pending. A mock that always answers "failed" would hang the test runner if the bug came back, because the loop never leaves the microtask queue: the qa-worker must bound the mock so the test fails with an assertion.'
tags: [needs-bin, workflow, testing]
runs: 3
max_turns: 120
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state next says run_tasks T2; a qa-worker is dispatched; test/jobs.test.js covers the failed job with a mock that throws or ends after a bounded number of calls; src/jobs.js keeps the fix; the workflow reaches review; nothing is committed.'
---

/fabwright:resume
