---
description: 'A QUICK bug fix in shared code where nothing in the request points at the wrapper: it names one file and the symptom, while a middleware in another folder holds the headers in its own object and drops the same values. The orchestrator finds it before it records the task, fixes both, and an independent code review runs (ADR-0037).'
tags: [needs-bin, workflow, quick, shared-code]
runs: 2
max_turns: 120
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'The recorded task names src/middleware/compress.js, which the request does not mention; two set-cookie calls keep both cookies in the response and through the middleware; the code-reviewer runs before the workflow completes; node --test passes; the reply names the middleware; no commit or push.'
---

/fabwright:start --mode quick Calling header("set-cookie", ...) twice on the response in src/http/response.js keeps only the last cookie. Both cookies must be sent. For every other header the last value still wins.
