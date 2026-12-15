---
name: release
description: Prepare a Fabwright release as a pull request, or publish a merged one (tag and GitHub release). For maintainers of this repository.
argument-hint: "[<version> | publish]"
disable-model-invocation: true
allowed-tools: Bash(node scripts/release-version.mjs check *) Bash(git status *) Bash(git log *) Bash(gh pr view *) Bash(gh release view *)
---

# Release Fabwright

Arguments: $ARGUMENTS

- A version such as `0.14.0-beta`, or nothing: **prepare** the release pull request.
- `publish`: tag and publish a release whose pull request is merged.

Never merge the pull request yourself, and never tag or publish without the confirmation in "Publish".

## Prepare

1. **Start clean.** `git status --short` must be empty; otherwise stop and tell the user. Then `git checkout main` and `git pull --ff-only`.

2. **Collect what changed.** Read Unreleased in `CHANGELOG.md` and `git log v<current>..HEAD --oneline`. Every commit a plugin user would notice needs an entry. If one is missing, show the entry you would add and ask.

3. **Settle the version.** If none was given, propose one and ask. Before 1.0: a minor for a new command, config key or behaviour; a patch for fixes only. Keep `-beta` unless the user says otherwise.

4. **Bump.** `git checkout -b release/<version>`, then `node scripts/release-version.mjs bump <version>`. It sets `package.json` and `plugin.json` and moves the changelog entries. If it refuses, report why; do not edit those files by hand to get past it.

5. **Write the notes.** Put each one at the start of its existing paragraph and keep the older text after it, as the previous release did:

   | File | Opening | Content |
   |---|---|---|
   | `README.md` | `**Release: <version>.** …` | one sentence for users, ending in `([changelog](CHANGELOG.md))`. The previous note stays as `<old version>: …`. Keep four releases; drop the oldest beyond that |
   | `README.pt-br.md` | `**Versão: <version>.** …` | the same note in Portuguese, the same releases |
   | `docs/final-report.md` | `**Current release: <version> (<date>), …` | what changed with its ADRs, **Behaviour change** if any, and the evidence. The previous release continues as `<old version> (<date>) …`; keep them all |

   Use the date the bump printed. Say what was not tested and give sample sizes. Take results only from `docs/guide/testing.md`, `docs/research/`, the ADRs and the pull requests; never state one you did not find there.

6. **Look for stale text.** For each changed feature, search the guides, `docs/architecture.md`, `docs/contracts/` and `docs/diagrams/` for text that is no longer true. Fix text here, with its `.pt-br.md` pair. If a diagram is out of date, tell the user instead of redrawing it.

7. **Check.** Run all four and report any failure as it is:

   ```bash
   node scripts/release-version.mjs check <version>
   npm test
   claude plugin validate .
   node scripts/sync-eval-fixtures.mjs --check
   ```

   Do not run `claude plugin eval`: it costs money. If a change to the prompts has no eval result, say so in the notes.

8. **Open the pull request.** Show the user the three notes and ask for approval. Then commit, push the branch and run `gh pr create`:
   - Title: `Release <version>: <the two or three main changes>`
   - Body: the kind of bump and why, the files changed, the pull requests covered, "Not proven yet", and the check results.

   Finish with the link, and say that `/release publish` comes after the merge.

## Publish

1. **Verify.** `git checkout main`, `git pull --ff-only`, and read the version from `package.json`. Stop if any of these fails:
   - `gh release view v<version>` finds no release. If only the tag exists, skip step 3's tag commands and check that the tag points at the release commit;
   - the pull request from `release/<version>` is `MERGED` (`gh pr view release/<version> --json state,mergedAt,mergeCommit`);
   - CI passed on its merge commit (`gh run list --commit <sha>`);
   - `node scripts/release-version.mjs check <version>` passes;
   - the changelog date is the day of the merge. If it is not, offer a small pull request that corrects it in `CHANGELOG.md` and `docs/final-report.md`, and publish after it merges, on that merge commit.

2. **Write the release notes** to a file in the scratchpad. Follow the previous release (`gh release view v<previous>`): a short opening, then Highlights, Behaviour change, Evidence and Compatibility. Leave out an empty section. The honesty rules of step 5 above apply.

3. **Ask once**, showing the notes, the tag and the commit. After a yes:

   ```bash
   git tag -a v<version> -m "<version>" <merge commit>
   git push origin v<version>
   gh release create v<version> --verify-tag --title "<version>" --notes-file <file> --prerelease
   ```

   Drop `--prerelease` only for a version without a suffix. Push only that tag, never `--tags`, and never move or delete a published tag.

4. Give the user the release link.
