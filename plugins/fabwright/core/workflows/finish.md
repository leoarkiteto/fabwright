# Integrate and Finish

The last stage of every mode: QUICK step 6, STANDARD step 7 and FULL-SPEC "Integrate". It starts when review is done, or not required.

```bash
fabwright-state transition <id> integrating --reason "..."
```

- Run the final checks with `fabwright-state run-validation <id> --set final`, adding `--artifact <path>` for the evidence files an e2e suite writes (a report folder, for example). Kinds that already passed on the same working tree are not run again. When the verifier is owed, it runs the kinds that come before the verifier and says which wait; after the verifier, run the same command again. When you report a failed check, cite the evidence it lists (an e2e report folder) and the cause from its output.
- **Existing tests changed.** When the command lists tests that existed before and were rewritten, removed or turned off, the passing suite no longer shows that the old behaviour holds. Look at each with `git diff <baseRef> -- <path>`. If the request asks for the new expectation, the test checked a detail and not behaviour, or only a call was adapted to a new signature, say so in the final report's "Existing tests changed" section and in your summary to the user. If neither is true, the change broke something: restore the test and fix the code. Never justify it with "the test failed".
- A criterion whose check is an e2e test is `met` only if the `e2e` result recorded after the last code change passed. If e2e is not configured or did not run, the criterion is `not_verifiable`, never `met` on the strength of unit tests.
- If `fabwright-state next <id>` says `verify`, follow `fabwright-state guide workflows/verification` before the final report. A criterion whose check is the verifier is `met` when the run observed it, with the evidence paths.
- **A lint or typecheck failure marked "failed the same way before this workflow"** does not block completion and needs no question: `run-validation` ran the check on `baseRef`, got the same output and opened an issue. Name that issue in the final report and in your summary, and leave the code alone. If you fixed it anyway, mark the issue `resolved`.
- **Any other failure that predates this workflow** (the failing test and the code it exercises are outside `git diff <baseRef>`) blocks completion until the user decides. Record it with `fabwright-state issue`, show the evidence, and offer two options:
  - **fix it here**: a scope extension the user approves. Add a task, re-validate, then `fabwright-state issue-status <id> I<n> --status resolved --resolution 'fixed in T<k>'`;
  - **accept it**: `fabwright-state issue-status <id> I<n> --status accepted_risk --resolution 'user accepted: <their words>'`, then complete with `--user-approved`. The CLI refuses completion with failing validation unless both are done.
- **A failure that comes only from the local environment** (a variable the command needs is set in an untracked env file this checkout lacks, or in CI only): say so plainly, with the evidence, for example "the build fails here because `NEXT_PUBLIC_API` is not set; CI sets a placeholder in `.github/workflows/ci.yml`". Never read `.env` files to find out. Offer, as options that cannot be misread:
  - **CI parity**: the user adds the CI's placeholder values to `validation.env.<kind>` in `.fabwright/config.json` (they edit it; you cannot during a workflow), then `run-validation … --user-approved` adopts and runs it;
  - **I added the env file**: run the kind again;
  - **accept it** as above. The final report then says "fails locally on the environment; passes with the CI's variables" when that was observed.
- Mark every issue this workflow fixed as `resolved` (`issue-status … --resolution '<task or file>'`), so the manifest matches the final report.
- **A follow-up** (`fabwright-state show <id>` prints `follows up: <workflow> I<n>, …`): check each of those issues against the change. Take back one this workflow did not fix with `fabwright-state follows <id> --drop <workflow>:I<n>`, and tell the user. Name the others in the final report as `<workflow> I<n>`. When this workflow completes, the CLI marks them `resolved` in the earlier workflow and adds a line to its final report; never change the earlier workflow yourself.
- Write `.fabwright/workflows/<id>/final-report.md` from `templates/final-report` (`fabwright-state guide templates/final-report` if it is not loaded yet) only once every decision above is made: no failing validation waiting for the user, no open verifier question. Keep it short for QUICK.
- `fabwright-state artifact <id> finalReport .fabwright/workflows/<id>/final-report.md`
- `fabwright-state transition <id> completed --reason "<validation summary>"`. If it is refused, the report is out of date: after the decision, rewrite it and record the artifact again. The CLI refuses a report older than the last issue, validation or verifier change, or one that leaves out an unresolved issue ID.
- Give the user a 3–6 line summary: what changed, files, validation results, existing tests changed and why, anything not verified.
