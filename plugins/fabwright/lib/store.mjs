// File-system persistence for workflows under <repo>/.fabwright/workflows/.
// Every write validates first and is atomic (temp file + rename).

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
