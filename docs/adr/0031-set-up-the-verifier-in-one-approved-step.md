---
status: accepted
---
# Set up the verifier in one approved step

The verifier needs five things to agree: `verification.baseUrl`, `verification.secretNames`, the folder and file for the test account, and the Playwright MCP server registered as `playwright` with `--secrets` pointing to that file (ADR-0023, ADR-0029). Each was a manual step in the configuration guide. Missing one shows up late, as a `blocked` run at the end of a workflow: the server does not start if the file is missing, and the verifier types a name literally if the argument is missing.

## Decision

- **`fabwright-install verifier` plans all of it at once**, with the same rule as the rest of the installer: it shows the plan and a hash, writes nothing until the user approves, and refuses if the plan changed. `/fabwright:init` offers it when it finds the Playwright MCP server, and `/fabwright:init --verifier` runs only this part.
- **The base URL is proposed, not assumed.** It comes from an explicit port in the `dev` or `start` script or the Vite config, or else from the framework's default port. The user confirms it.
- **The secrets file gets names with a placeholder (`REPLACE_ME`).** The user fills in the values in their own editor. The command refuses to write the file if git does not ignore it or `security.protectedPaths` does not cover it. It never prints a value.
- **It registers the server by running `claude mcp add`, after approval.** The plan shows the exact commands. It never edits `~/.claude.json` itself; it only reads it, to find the server. It always uses local scope (this user, this repository), with absolute paths:
  - a local registration is removed and added again with its own arguments plus the missing ones, and restored if that fails;
  - a project- or user-scope registration is left as it is, and a local copy takes precedence. A `--secrets` argument there would stop the server from starting in every checkout without the file;
  - a registration with environment variables, or one that is not a local command, is left to the user, so its values are not put on a command line.
- **`--no-server` prints the commands instead**, for users who prefer to run them.
- **`fabwright-install verifier --check` compares the pieces** and names the one that does not agree, including placeholders not yet replaced.

## Consequences

- What is left for the user: approve, replace the placeholders, restart Claude Code.
- The installer contract said Fabwright only prints install commands. This is the one exception, and it runs only from a plan the user approved.
- The setup edits `.fabwright/config.json` without updating its receipt hash. From then on `init` treats the file as edited by the user: it is never overwritten, and `--remove` keeps it. The secrets file and the server registration are not in the receipt either; `--remove` says how to remove them.
- Detection reads Claude Code's own files (`~/.claude.json`, or the one in `CLAUDE_CONFIG_DIR`), whose format is not documented. If it changes, the server is reported as not found. `claude mcp add` then refuses a duplicate name, so nothing is overwritten. A server that comes from a plugin is not detected, and its tools have names the verifier cannot use anyway.
- The check reads files only. It does not prove that the server starts, the app runs or the account can sign in: the verifier's preflight does.

## Considered Options

- **Only a template to copy.** It keeps the number of steps, and so the chance of missing one.
- **Print the `claude mcp add` command and let the user run it.** It was the step with the most to get wrong. It stays available as `--no-server`.
- **A `.mcp.json` in the repository.** Shared with the team, so `--secrets` would break the server for anyone without the file.
- **Detecting the server in a hook at session start.** Hooks run in every session and must stay cheap (ADR-0011).
