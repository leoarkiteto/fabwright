# Contracts

Implementation-level contracts between Fabwright's components. `docs/architecture.md` describes the logical architecture; these documents pin down data shapes, rules and hand-offs. Machine-checkable parts live in `plugins/fabwright/core/schemas/` and are enforced by `plugins/fabwright/lib/`.

| Contract | Covers | Schema(s) |
|---|---|---|
| [workflow-state.md](workflow-state.md) | Statuses, transitions per mode, task DAG, review accounting, resume, artifact layout, delivery | `manifest`, `task` |
| [classification.md](classification.md) | Rubric, mode selection, uncertainty handling | `classification` |
| [discovery-provider.md](discovery-provider.md) | native interview, `/grill-with-docs` integration, completion, outputs | `manifest#/$defs/providerUse` |
| [specification-provider.md](specification-provider.md) | Spec contract, completeness check, Spec Kit mapping, plan contract | — (Markdown, checked by `fabwright-spec`) |
| [workers-and-reviewers.md](workers-and-reviewers.md) | Roles, worker I/O, reviewer I/O, independence, bounded feedback loop | `task`, `worker-report`, `review-report` |
| [configuration.md](configuration.md) | Config resolution, sections, model routing | `config` |
| [hooks.md](hooks.md) | Plugin hooks: resume notice, command/file guards, config and manifest validation, optional format | `config#/properties/hooks`, `config#/properties/security` |
| [installation.md](installation.md) | Plugin vs repo layers, init procedure, verifier setup, update, removal | `install-receipt` |

Status of enforcement (updated each phase):

| Rule | Enforced by | Since |
|---|---|---|
| Schema shape of config, manifest, task, reports, receipt, classification | `lib/schema.mjs` | Phase 2 |
| Config merge and semantic checks; model resolution | `lib/contracts.mjs` | Phase 2 |
| Review outcome vs findings; independence claim | `lib/contracts.mjs` | Phase 2 |
| Worker scope deviations | `lib/contracts.mjs` + `lib/glob.mjs` | Phase 2 |
| Status transitions per mode, guards, mode-change rules, history | `lib/state.mjs` | Phase 3 |
| DAG validation (duplicates, unknown/self deps, cycles), plan checks (roles, worktree policy, FR coverage) | `lib/state.mjs` | Phase 3 |
| Ready set, scheduling with file-scope overlap and concurrency limit | `lib/state.mjs` + `lib/glob.mjs` | Phase 3 |
| Task attempts, retry limit, failure propagation to transitive dependants | `lib/state.mjs` | Phase 3 |
| Review round numbering, iteration limit, review decision (rework / escalate / integrate) | `lib/state.mjs` | Phase 3 |
| Rubric total, thresholds, escalators, overrides, confirmation and review policy | `lib/classify.mjs` | Phase 3 |
| Validated, atomic persistence; out-of-repo artifact paths rejected | `lib/store.mjs` | Phase 3 |
| Single writer of manifests | `bin/fabwright-state` (CLI) | Phase 3 |
| Spec completeness (local + Spec Kit with supplements), discovery summary completeness, provider evidence, FR coverage by tasks | `lib/spec.mjs`, `lib/providers.mjs`, `fabwright-state spec-check / discovery-check`, enforced on transitions | Phase 6 |
| Inert-unless-active hooks: resume notice, command guard, protected paths, manifest write guard, config/manifest validation after edits, optional post-edit format | `lib/hooks.mjs`, `lib/hook-main.mjs`, `hooks/hooks.json` | Phase 7 |
| Repository integration: read-only inspect, plan with hash-bound approval, atomic apply, receipt with per-entry hashes, idempotent re-run, update of unmodified owned content, removal of intact content only | `lib/installer.mjs`, `bin/fabwright-install`, `skills/init` | Phase 8 |
| Recorded validation commands, skipped when they already passed on the same tree; regression tests proven in a scratch copy | `lib/validation-run.mjs`, `lib/red-check.mjs` | 0.11 |
| Validation commands approved by the user in this checkout; claimed approvals confirmed in a prompt | `lib/approvals.mjs`, `lib/hooks.mjs`, an ask rule from `init` | 0.15 |
| Commands that change state run one at a time per checkout (ADR-0035) | `lib/store.mjs` (`withStateLock`, `updateManifest`), `fabwright-state` | 0.15 |
| Reviewers leave the working tree unchanged (ADR-0036) | `lib/validation-run.mjs` (`treeSnapshot`), `fabwright-state review-start` / `review` | 0.15 |
| Reviewers' probes run in a scratch copy; reviewers write nothing else (ADR-0039) | `lib/red-check.mjs` (`probe`), `lib/hooks.mjs` (`guardReviewerWrite`), `fabwright-state probe` | 0.17 |
| Existing tests that the workflow changed are listed and explained in the final report (ADR-0038) | `lib/test-changes.mjs`, `lib/state.mjs` | 0.17 |
| A case the plan leaves out is covered by the code review and named in the final report (ADR-0041) | `lib/contracts.mjs` (`unchangedCases`, `checkReviewReport`), `lib/state.mjs` (`finalReportFailures`) | 0.18 |
| In an unattended workflow, the plan and the delivery need an approval on record, and a policy gives it only within its limits (ADR-0042) | `lib/autonomy.mjs`, `lib/state.mjs`, `lib/approvals.mjs`, `lib/hooks.mjs`, `fabwright-state deliver` | Unreleased |
| A polish skips its review only when it adds tests that pass, and fail without the change (ADR-0040) | `lib/polish.mjs`, `lib/state.mjs` (`setPolishChecked`), `fabwright-state review-start` | 0.17 |
| A static check's failure is waived only when `baseRef` fails with the same output (ADR-0040) | `lib/red-check.mjs` (`failedBefore`), `fabwright-state run-validation` | 0.17 |
| A workflow never commits | `lib/hooks.mjs` command guard (ADR-0033, amendment) | 0.15 |
| Verifier setup: hash-bound plan, secrets file ignored by git and covered by `protectedPaths` | `lib/verifier-setup.mjs`, `bin/fabwright-install` | 0.13 |
| Delivery: hash-bound plan, declared files only (others by `--include`), no force, no push to a default or protected branch, resumable steps | `lib/delivery.mjs`, `fabwright-state deliver` | 0.13 |
