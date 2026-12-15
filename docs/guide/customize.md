**English** · [Português (Brasil)](customize.pt-br.md)

# Customize Fabwright

Fabwright has no add-on system of its own. You add, replace or turn off parts of it in `.fabwright/config.json`, and extend it with ordinary Claude Code agents and skills. Every key is described in [Configuration](configuration.md).

| I want to… | Use |
|---|---|
| teach the workers how this repository does things | [`CLAUDE.md` and project skills](#teach-it-your-conventions) |
| add a specialist, such as a data or mobile worker | [a custom worker role](#add-a-worker) |
| use my own agent in place of a built-in worker | [`roles.<name>.agent`](#replace-a-built-in-worker) |
| stop using a worker, the verifier or the researchers | [`roles.<name>.enabled`](#turn-parts-off) |
| have more or fewer reviews | [`review`](#turn-parts-off) |
| share agents between repositories | [a plugin of your own](#share-it-between-repositories) |

After a change, run `fabwright-state config`. It prints the configuration in effect and any error. While a workflow runs, the model cannot edit `.fabwright/config.json`, so customize between workflows.

## Teach it your conventions

Start here: most customization needs no new role. Workers follow the `CLAUDE.md` and rules that apply to the code they change, and read the skills in `.claude/skills/` that cover it. See [Your repository's conventions and skills](usage.md#your-repositorys-conventions-and-skills).

Add a role only when the work needs a different boundary, different tools or a different model.

## Add a worker

**1. Create the agent**, for example `.claude/agents/data-worker.md`:

```markdown
---
name: data-worker
description: Worker for data pipelines and warehouse models. Only for tasks dispatched by the Fabwright orchestrator with a task brief.
tools: Read, Grep, Glob, Edit, Write, Bash
model: sonnet
---

You are the **data-worker**.

**You own:** dbt models, pipeline code and their tests.

**You must not:** run a pipeline against a real warehouse, or change application code.

Follow the Fabwright **Worker Contract** exactly. If your context does not already hold it, run `fabwright-state guide agents/worker-contract` before doing anything else. The task brief you were given is your whole assignment.
```

Keep the last paragraph: the contract defines the report Fabwright accepts. Do not give the agent the `Agent` tool; workers do not delegate.

**2. Register the role** in `.fabwright/config.json`:

```json
{
  "schemaVersion": 1,
  "roles": {
    "data-worker": {
      "agent": "data-worker",
      "kind": "worker",
      "model": "efficient",
      "description": "dbt models, data pipelines and their tests. Not application code or its database migrations."
    }
  }
}
```

- `agent` is the agent's name as Claude Code lists it. An agent from a plugin is `<plugin>:<agent>`.
- `kind` must be `worker` for a role that takes tasks.
- `description` (up to 300 characters) is what the orchestrator reads to choose a role for each task. Say what the role owns and, where it is close to another role, what it does not.
- `model` and `effort` are optional ([Configuration](configuration.md#common-changes)).

**3. Start a new Claude Code session**, so the new agent is loaded, and run `fabwright-state config`. Fabwright checks the role's fields, not that the agent exists.

In STANDARD and FULL-SPEC, the plan you approve shows the role of each task. That is the place to check that your worker was chosen, and to ask for a change if it was not. In QUICK the orchestrator usually writes the code itself.

A custom worker gets the same treatment as a built-in one: the contract as it starts, the check of its report, retries, the guards and the independent review.

## Replace a built-in worker

Point the role at your agent. The rest of the role keeps its defaults:

```json
"roles": { "backend-worker": { "agent": "api-specialist" } }
```

If your agent covers something different from the built-in one, override `description` too.

## Turn parts off

| Part | Setting | What happens |
|---|---|---|
| A worker | `"roles": { "devops-worker": { "enabled": false } }` | A plan that assigns it a task is rejected, and the orchestrator picks another role |
| The verifier | `"roles": { "verifier": { "enabled": false } }` | No check of the running app in the browser |
| The researchers | the same, for `research-worker` or `design-worker` | No research or design notes; the orchestrator tells you what stays unverified, or asks for images of the design |
| A review | `"review": { "architecture": { "standard": "never" } }` | That review is not required in that mode |
| The extra round for optional findings | `"review": { "fixNonRequired": "never" }` | Optional findings become follow-up issues |
| A hook | `"hooks": { "postEditFormat": false }` | See [hooks and security](configuration.md#common-changes) before turning off a guard |

To have fewer reviews, change `review`, not the reviewer's `enabled`. If a review is still required and its reviewer is disabled, the workflow cannot finish the review.

## Share it between repositories

Put the agents in a [Claude Code plugin](https://code.claude.com/docs/en/plugins) of your own and install it next to Fabwright. Each repository then turns on what it needs in `roles`, with the agent's full name:

```json
"roles": {
  "data-worker": { "agent": "acme-data:data-worker", "kind": "worker", "description": "dbt models and data pipelines." }
}
```

Installing the plugin does not change Fabwright; the entry in `roles` does. Removing the entry removes the role.

## Limits

- **Only workers can be added.** The schema accepts custom `reviewer` and `researcher` roles, but the workflows call the built-in ones by name, so an extra one is never used. You can replace their agents, as with a worker, if yours returns the same report or note.
- **The modes and their steps are fixed.** You can change when each mode applies (`classification`) and which reviews and checks it needs, but not add a step or a mode.
- **The state machine, plan validation and the report format cannot be turned off.** At least one reviewer role must stay enabled.
