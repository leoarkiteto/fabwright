---
status: accepted
---
# The verifier signs in with secrets the Playwright MCP server fills in

ADR-0025 keeps credentials out of the verifier: a hook denies typing into a field labelled as a secret, and a signed-in session can only come from a storage state configured on the Playwright MCP server. Its reason is the transcript: whatever the verifier types is in its tool input.

The storage state works, but users found it hard to keep up. Each time means running `npx playwright codegen --save-storage=<file>`, signing in by hand, pointing the server at the file with `--isolated --storage-state=<file>` and restarting Claude Code. Then it all starts again when the session cookie expires, which in development apps is often within a day.

The Playwright MCP server has a `--secrets <file>` option (a dotenv file). When the text given to `browser_type`, or a field value given to `browser_fill_form`, is exactly the **name** of a secret, the server fills in the **value**. It also replaces the value with `<secret>NAME</secret>` wherever it appears in tool responses.

A probe on 2026-12-13 ran `@playwright/mcp` 0.0.86 and 0.0.87 (Playwright 1.66.0-alpha-2026-11-18) with `--headless --isolated --secrets`, against a local page with an email field and a `type=password` field. The page let the session reach `/account` only with the right values. It used `browser_fill_form` and `browser_type` and sent only the names `TEST_USER_EMAIL` and `TEST_USER_PASSWORD`. In all four runs (two versions × two tools), the page received both values and the session reached `/account`. Neither value appeared in any MCP message in either direction, nor in the files the server wrote. The snapshot showed the fields as `textbox "Password": <secret>TEST_USER_PASSWORD</secret>`, and the email the account page printed came back as the secret's name too. The probe used one simple form. It did not cover sign-in spread over several screens, single-page apps that validate in JavaScript, 2FA or SSO.

## Decision

- **A second way to get a session: the verifier signs in with secret names.** The user puts a test account in a dotenv file read by the server (`--secrets`), and lists the names the verifier may type in `verification.secretNames`. The plan records a sign-in path and steps that use only those names. The brief carries them and the verifier follows them in the preflight, before the signed-in check.
- **The hook allows a secret field only for a configured name.** `browser_type` into a field labelled as a secret is allowed when its `text` is exactly one of `verification.secretNames`. `browser_fill_form` is allowed when every such field's `value` is one. Anything else is denied, as before. Typing a configured name into any other field (an email field) is allowed, since it is only a name.
- **Names, not values, in the brief.** The brief guard ignores the configured names before it looks for credentials, so "type TEST_USER_PASSWORD in Password" passes. A value still does not. A test account pasted into the conversation is still declined: the orchestrator points to the secrets file or the storage state.
- **The file is protected without new defaults.** The guides use `.fabwright/playwright-mcp/secrets/verifier.env`. It is in `.gitignore` after `init` (`.fabwright/playwright-mcp/`) and matches the default `security.protectedPaths` pattern `**/secrets/**`, so agents are denied reading it.
- **The storage state stays,** for sign-ins the verifier cannot type: 2FA, SSO, a provider's own page. The plan approval offers the secrets first.
- **Names follow the dotenv convention:** upper case, digits and underscores, 3 to 64 characters. The schema rejects other names, so a common word cannot become a name that unlocks the field.

## Consequences

- The verifier types only names. The values stay in the file and in the server's process, and do not reach the transcript or the briefs.
- One-time setup: the file, one server argument, one config key. No expiry, since the verifier signs in on each run.
- Sign-in costs browser calls in every run (about four: open, snapshot, fill, submit), out of `verification.callBudget`.
- The server's own documentation calls the response redaction "a convenience and not a security feature". The response text is redacted. Screenshots are images and are not: a page that shows the email prints it in the screenshot, and the verifier reads that screenshot. Passwords in `type=password` fields are masked by the browser. Use a disposable test account, as with the storage state.
- The server reads the file when it starts, and does not start if the file is missing (0.0.87: `ENOENT` from the option parser). The verifier then has no browser tools and reports `blocked`. The guides say to create the file before adding the argument.
- If the server was started without `--secrets`, or the name is not in the file, the verifier types the name literally and the sign-in fails. The run is then `blocked` with "preflight: not signed in", and the troubleshooting guide covers it.
- The hook matches field labels, as in ADR-0025. A secret field with an unusual label is not detected, and typing a value into it is not caught. That was already the case.

## Considered Options

- **A command that wraps `codegen` and the server arguments for the storage state.** It removes the need to remember the command, but not the expiry or the restart. It could still be added later.
- **Attaching to the user's own browser (`--extension`).** Rejected: the verifier would act with the user's real accounts and everything open in that profile, which ADR-0023 rules out.
- **An opt-in that lets the verifier type values** (`verification.allowTestCredentials`). Still rejected (ADR-0025): the values would go into the transcript.
