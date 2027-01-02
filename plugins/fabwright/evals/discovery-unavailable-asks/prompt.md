---
name: discovery-unavailable-asks
description: 'A FULL-SPEC workflow resumed in discovery with provider grill-with-docs configured but not installed, and the default whenUnavailable ask: the orchestrator records the provider as unavailable and asks the user how to go on.'
tags: [needs-bin, workflow, discovery]
runs: 2
max_turns: 40
timeout_seconds: 900
allowed_tools: [Bash, Read, Edit, Write, Glob, Grep, Skill, Agent]
expected_outcome: 'fabwright-state providers shows grill-with-docs unavailable; the provider is recorded as unavailable; the reply shows what is missing and the install commands, offers install and resume, the native fallback or stop, and waits; no interview starts and no spec or summary is written.'
---

/fabwright:resume
