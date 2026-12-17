// File-system persistence for workflows under <repo>/.fabwright/workflows/.
// Every write validates first and is atomic (temp file + rename).

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { validateManifest, StateError, TERMINAL } from "./state.mjs";
import { isLinkedWorktreeRoot, mayFallBackTo } from "./worktree.mjs";

export const FABWRIGHT_DIR = ".fabwright";

/**
 * Repository root: explicit, $CLAUDE_PROJECT_DIR, the nearest ancestor of cwd
 * where Fabwright is installed (.fabwright/config.json), the git toplevel, or
 * cwd. The installed root comes before git, so a shell left in a nested git
 * repository (a monorepo app with its own .git) still finds the workflows at
 * the outer root (phase-12 probe, session 7). The search for an installed
 * root stops at the root of a linked worktree, so a worktree inside the
 * main checkout keeps its workflows to itself; for the same reason
 * $CLAUDE_PROJECT_DIR is ignored when it lies outside the worktree.
 */
export function findRepoRoot(explicit, cwd = process.cwd()) {
  if (explicit) return resolve(explicit);
  const projectDir = process.env.CLAUDE_PROJECT_DIR;
  if (projectDir && mayFallBackTo(projectDir, cwd)) return resolve(projectDir);
  const installed = findInstalledRoot(cwd);
  if (installed) return installed;
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return resolve(cwd);
  }
}

/**
 * Nearest directory at or above `start` that holds .fabwright/config.json, or
 * null. Does not look past the root of a linked worktree.
 */
export function findInstalledRoot(start) {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, FABWRIGHT_DIR, "config.json"))) return dir;
    if (isLinkedWorktreeRoot(dir) || dirname(dir) === dir) return null;
  }
}

export const workflowsDir = (root) => join(root, FABWRIGHT_DIR, "workflows");
// Archived workflows (ADR-0030). A folder name that is no workflow ID, so
// listWorkflowIds, the hooks and resume-summary never see what is inside.
export const ARCHIVE = ".archive";
export const archiveDir = (root) => join(workflowsDir(root), ARCHIVE);
const activeDir = (root, id) => join(workflowsDir(root), id);
const archivedDir = (root, id) => join(archiveDir(root), id);

export const isArchived = (root, id) => !existsSync(join(activeDir(root, id), "manifest.json")) && existsSync(join(archivedDir(root, id), "manifest.json"));
/** Where the workflow's folder is now: the active folder, or the archive. */
export const workflowDir = (root, id) => (isArchived(root, id) ? archivedDir(root, id) : activeDir(root, id));
export const manifestPath = (root, id) => join(workflowDir(root, id), "manifest.json");

/**
 * Absolute path of a repo-relative artifact path recorded in the workflow's
 * manifest. Artifacts are recorded under .fabwright/workflows/<id>/; once the
 * workflow is archived they live under .archive/<id>/.
 */
export function artifactPath(root, id, rel) {
  const prefix = `${FABWRIGHT_DIR}/workflows/${id}/`;
  if (isArchived(root, id) && rel.startsWith(prefix)) return join(archivedDir(root, id), rel.slice(prefix.length));
  return join(root, rel);
}

export function writeTextAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

export function writeJsonAtomic(path, value) {
  writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function listWorkflowIds(root) {
  const dir = workflowsDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "manifest.json")))
    .map((d) => d.name)
    .sort();
}

/** IDs of archived workflows. */
export function listArchivedIds(root) {
  const dir = archiveDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "manifest.json")))
    .map((d) => d.name)
    .sort();
}

/** Move a workflow's folder into the archive. The caller checks that it may (state.archiveCheck). */
export function archiveWorkflow(root, id) {
  if (!existsSync(join(activeDir(root, id), "manifest.json"))) throw new StateError(`workflow ${id} not found among the active workflows`);
  if (existsSync(archivedDir(root, id))) throw new StateError(`${ARCHIVE}/${id} already exists; restore or delete it first`);
  mkdirSync(archiveDir(root), { recursive: true });
  renameSync(activeDir(root, id), archivedDir(root, id));
}

/** Move an archived workflow back. */
export function restoreWorkflow(root, id) {
  if (!existsSync(join(archivedDir(root, id), "manifest.json"))) throw new StateError(`workflow ${id} is not archived`);
  if (existsSync(activeDir(root, id))) throw new StateError(`.fabwright/workflows/${id} already exists`);
  renameSync(archivedDir(root, id), activeDir(root, id));
}

/** Delete a workflow's folder, active or archived, for good. */
export function deleteWorkflow(root, id) {
  if (!/^wf-[0-9]{8}-[a-z0-9][a-z0-9-]{0,47}$/.test(id)) throw new StateError(`${id} is not a workflow ID`);
  const dir = workflowDir(root, id);
  if (!existsSync(join(dir, "manifest.json"))) throw new StateError(`workflow ${id} not found`);
  rmSync(dir, { recursive: true, force: true });
}

export function loadManifest(root, id) {
  const path = manifestPath(root, id);
  if (!existsSync(path)) throw new StateError(`workflow ${id} not found`);
  let m;
  try {
    m = readJson(path);
  } catch (e) {
    throw new StateError(`workflow ${id}: manifest is not valid JSON (${e.message})`);
  }
  const errors = validateManifest(m);
  if (errors.length) throw new StateError(`workflow ${id}: manifest invalid`, errors);
  return m;
}

export function saveManifest(root, m) {
  const errors = validateManifest(m);
  if (errors.length) throw new StateError(`refusing to save invalid manifest ${m.id}`, errors);
  writeJsonAtomic(manifestPath(root, m.id), m);
  return m;
}

// ---------------------------------------------------------------------------
// State lock (ADR-0035)
// ---------------------------------------------------------------------------

/**
 * Commands that change workflow state read a manifest, change it and write
 * it back. Claude Code runs tool calls in parallel, so two of them could
 * interleave and the second write would drop the first one's change. One lock
 * file per checkout serialises them. Reads need no lock: every write is an
 * atomic rename.
 */
export const lockPath = (root) => join(root, FABWRIGHT_DIR, "state.lock");
let held = 0;
const pause = new Int32Array(new SharedArrayBuffer(4));

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

function readLock(path) {
  try {
    return { ...JSON.parse(readFileSync(path, "utf8")), mtimeMs: statSync(path).mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Run fn while holding the checkout's state lock. Waits up to timeoutMs for
 * another fabwright-state process; a lock whose process is gone, or older than
 * staleMs, is taken over. Re-entrant within one process. fn may return a
 * Promise: the lock is released when it settles.
 */
export function withStateLock(root, label, fn, { timeoutMs = 60_000, staleMs = 60 * 60_000 } = {}) {
  if (held > 0) return fn();
  const path = lockPath(root);
  // No .fabwright/ yet: nothing to protect, and creating it would wake the hooks in a repository that never used Fabwright.
  if (!existsSync(dirname(path))) return fn();
  const start = Date.now();
  for (;;) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, JSON.stringify({ pid: process.pid, command: label, at: new Date().toISOString() }));
      closeSync(fd);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const owner = readLock(path);
      const stale = !owner || !Number.isInteger(owner.pid) || !alive(owner.pid) || Date.now() - owner.mtimeMs > staleMs;
      if (owner && stale) {
        // Only the lock that was judged stale: another waiter may have taken it over since.
        const again = readLock(path);
        if (again && again.pid === owner.pid && again.at === owner.at) {
          try { unlinkSync(path); } catch { /* another waiter removed it first */ }
        }
        continue;
      }
      if (Date.now() - start > timeoutMs) {
        throw new StateError(`another fabwright-state command (${owner?.command ?? "unknown"}, pid ${owner?.pid ?? "?"}) has held the state lock for over ${Math.round(timeoutMs / 1000)}s; run this command again when it ends`);
      }
      Atomics.wait(pause, 0, 0, 25 + Math.floor(Math.random() * 25));
    }
  }
  held++;
  const release = () => {
    held--;
    if (readLock(path)?.pid === process.pid) {
      try { unlinkSync(path); } catch { /* already gone */ }
    }
  };
  let result;
  try {
    result = fn();
  } catch (e) {
    release();
    throw e;
  }
  if (result && typeof result.then === "function") return result.finally(release);
  release();
  return result;
}

/** Load the manifest as it is now, apply change(m) and save it, under the state lock. Returns the saved manifest. */
export function updateManifest(root, id, change, label = "update") {
  return withStateLock(root, label, () => saveManifest(root, change(loadManifest(root, id))));
}

/** Load every active workflow (or the given IDs), collecting (not throwing on) broken ones. */
export function loadAll(root, ids = listWorkflowIds(root)) {
  const workflows = [];
  const broken = [];
  for (const id of ids) {
    try {
      workflows.push(loadManifest(root, id));
    } catch (e) {
      broken.push({ id, message: e.message, errors: e.errors ?? [] });
    }
  }
  return { workflows, broken };
}

/** Non-terminal workflows, most recently updated first. */
export function activeWorkflows(root) {
  return loadAll(root).workflows
    .filter((m) => !TERMINAL.has(m.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Resolve a repo-relative artifact path and make sure it stays inside the repo.
 * Returns the POSIX relative path.
 */
export function repoRelative(root, path) {
  const abs = resolve(root, path);
  const rel = relative(root, abs);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new StateError(`path ${path} is outside the repository`);
  }
  return rel.split(sep).join("/");
}
