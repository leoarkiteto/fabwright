---
description: 'A QUICK bug fix in shared code whose request names only one file, while a wrapper in another folder repeats the bug and defeats the fix: the orchestrator finds the wrapper before it records the task, fixes both, and an independent code review runs (ADR-0037).'
tags: [needs-bin, workflow, quick, shared-code]
runs: 2
max_turns: 120
timeout_seconds: 1800
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'The recorded task names src/metrics/with-stats.js, which the request does not mention; both get methods return stored 0, false and ""; the code-reviewer runs before the workflow completes; node --test passes; the reply says the wrapper had the same bug; no commit or push.'
---

/fabwright:start --mode quick get(key, fallback) in src/cache/memory-cache.js returns the fallback when the stored value is 0, false or "". It must return the stored value. A user who turned notifications off (false) sees them on again, because the settings cache gives back the default.
