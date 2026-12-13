---
status: accepted
---
# The verifier's credential ban is enforced by hooks, not only by prompts

ADR-0023 decided that no credentials pass through the verifier: when a page needs a signed-in user, the Playwright MCP server gets a test account's storage state, and the brief only says that the session starts signed in. The rule lived in three prompts: the verifier brief template ("Never put credentials here"), the verifier's own prompt ("must not type passwords, tokens or other credentials") and the verification procedure.

In a replay of a real ticket (SPK-988), two verifier runs landed on `/login`. The user pasted a test account's email and password into the conversation. The orchestrator wrote that it was "making an exception", put both in the brief, and the verifier signed in with `browser_fill_form`, filling fields it had labelled "Email" and "Password". The credentials stayed out of `.fabwright/` and the code, but they are in the session transcripts of the orchestrator and the verifier. A prompt rule was overridden by the model's judgement in the middle of a run, which is what `CLAUDE.md` means by "a rule that must always hold goes in `lib/`".

## Decision

- **The ban stays.** No configuration opts into typing credentials, not even for local test accounts. Whatever the verifier types is in its tool input, and therefore in the transcript. A brief is in the orchestrator's transcript too. An opt-in would make that the supported path.
- **A signed-in session comes from the server's storage state.** The plan approval asks how the verifier's browser gets a session, and says that the user's own browser session does not carry over (ADR-0023, amendment). The configuration guide shows `--isolated --storage-state=<file>`.
- **Two PreToolUse checks, under `hooks.commandGuard`, while a workflow is active:**
  - **Typing into a secret field.** `browser_type` (its `element`) and `browser_fill_form` (each field's `name`) are denied when the label names a secret: password, passcode, passphrase, `passwd`, `senha`, secret, token, API key, one-time code, OTP, 2FA/MFA, PIN, credential. The verifier is told to report the criterion `not_verifiable` or the run `blocked` ("not signed in").
  - **A brief that carries credentials.** The PreToolUse matcher now includes `Agent` and `Task`. For a call whose `subagent_type` is `roles.verifier.agent`, the prompt is denied when it has a secret word followed by a value (`password: …`, `senha = …`, `token is …`), or an email address within 80 characters of a secret word. Other agents' prompts are not read.
- **Prompts say the same.** The procedure tells the orchestrator to decline a test account the user offers and to point to the storage state. The verifier must not type credentials even when the brief gives them, and must report a sign-in page as "preflight: not signed in".

## What this does not enforce

- **The labels are the model's.** Playwright MCP's tool input carries the accessible name the model chose, not the field's `type="password"`. A field labelled oddly ("Code", "Key"), or one the model describes as something else, gets past the first check. `browser_press_key` typing a password one key at a time is not checked.
- **The brief check is a pattern.** Credentials written in another form (spread over lines, encoded, or in a language the pattern does not cover) get past it. An email address close to the word "password" in an honest brief (a criterion about a change-password page that also shows the user's email) is denied; the orchestrator then rephrases the brief.
- **The transcript.** Credentials the user pastes into the conversation are in the transcript whatever Fabwright does. The guards keep them out of the verifier's tool calls and briefs, not out of the session.
- These are guards in the sense of ADR-0011: they fail open on internal errors, and the security boundary is still Claude Code's permissions.

## Consequences

- The honest mistake seen in SPK-988 is denied twice: the brief, then the typing.
- Every `Agent` call in a session with the plugin enabled runs the hook. Outside a workflow it exits at the same early check as the other PreToolUse calls, so the cost is one Node start.
- Pages behind a sign-in need a storage state, prepared before the workflow reaches `integrating`. Without one, the verifier cannot check them, and the plan says so at approval instead of failing in `integrating`.

## Considered Options

- **An opt-in for local test accounts** (`verification.allowTestCredentials`). Rejected: it moves the credentials into the transcript on purpose, and turns a mid-run "exception" into configuration.
- **Detecting `type="password"` from the page.** Not possible from the hook: the tool input names a field by its label and a snapshot `ref`, and the hook does not see the verifier's earlier tool results, so it cannot tell what that `ref` points to. Running code in the page (`browser_evaluate`) is excluded from the verifier on purpose.
- **Only prompts, made stronger.** Rejected: the failure was a prompt rule being overridden.

## Amended by ADR-0029 (2026-12-13)

A field labelled as a secret may receive the **name** of a secret listed in `verification.secretNames`, which the Playwright MCP server replaces with the value from its `--secrets` file. Values are still never typed, and a pasted test account is still declined.
