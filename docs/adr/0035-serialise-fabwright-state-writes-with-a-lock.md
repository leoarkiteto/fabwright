---
status: accepted
---
# Serialise fabwright-state writes with a lock

Every command that changes a workflow reads `manifest.json`, changes it in memory and writes it back with an atomic rename. The workflow-state contract said "there is no file locking", on the grounds that only the orchestrator writes manifests. But the orchestrator is one model that can issue several tool calls in one message, and Claude Code runs them in parallel: recording two follow-up issues, or two task results after parallel workers, is a natural batch. Two interleaved read-modify-write cycles lose the first write without an error.

Found in a review of 0.14.0-beta (2026-12-17), with the CLI in a scratch repository: 10 `fabwright-state issue` calls started at once left 5 issues in the manifest, and every call exited 0. It has not been seen in a real session, where a lost write would look like a missing issue or a task that is still `running`.

## Decision

- **One lock file per checkout, `.fabwright/state.lock`.** A command that changes state creates it with `O_EXCL` before it reads the manifest, and removes it after it writes. The file holds the process ID, the command and the time.
- **A second command waits, then fails loudly.** It retries for up to 60 seconds, then exits 1 with the command and process that hold the lock, so the orchestrator can run it again.
- **A stale lock is taken over.** When the process in the lock no longer exists, or the lock is older than an hour, the next command removes it, after checking that it is still the same lock.
- **Long commands do not hold it while they work.** `run-validation`, `red-check`, `deliver` and `fetch-design-image` run tests, git or a download for minutes. They take the lock only around each write (`store.updateManifest`), and apply their change to the manifest as it is at that moment, not to the copy they loaded when they started.
- **Read-only commands take no lock.** Writes are atomic renames, so a reader never sees half a file.

## Consequences

- Parallel calls now land: in the same test, 20 parallel `issue` calls left 20 issues with distinct IDs (`tests/lock.test.mjs` runs 12).
- The lock is re-entrant within one process, so a locked command can call `updateManifest`.
- Before `.fabwright/` exists there is no lock: creating the folder only for it would wake the hooks in a repository that never used Fabwright. Two parallel `new` calls in such a repository are not protected.
- A crash between creating and removing the lock leaves the file behind; the next command takes it over once the process is gone. On a machine where process IDs are reused fast, a dead process's lock could look alive for up to an hour; the wait then fails after 60 seconds with the holder's name, and deleting the file clears it.
- A waiting command sleeps 25–50 ms between attempts. The overhead without contention is one file create and one delete.
- Not covered: two checkouts of the same repository share nothing, by design; hooks only read.

## Considered Options

- **Tell the orchestrator to run `fabwright-state` calls one at a time.** Rejected: a rule that must always hold belongs in `lib/`, and a prompt rule is the kind the evals show being missed.
- **Optimistic writes: refuse a save when the manifest changed since it was loaded.** Rejected as the only mechanism: the second call would fail and cost a turn to retry, where waiting a few milliseconds costs nothing. The long commands get the same effect by reloading under the lock.
- **One lock per workflow.** Rejected: `new --follows`, follow-up resolution and archive write two workflows in one command, and the commands are short enough that one lock per checkout costs nothing.
