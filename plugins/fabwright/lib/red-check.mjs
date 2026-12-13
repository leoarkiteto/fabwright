// fabwright-state red-check (ADR-0027): does a regression test fail without
// the fix? Runs the workflow's test command, limited to the given test files,
// twice in a scratch copy of the repository outside the user's checkout:
//   1. control: baseRef plus every change of the workflow (must pass);
//   2. red: the same, with every changed file except the tests back at baseRef
//      (must fail).
// The user's working tree, index and .git are never written: the copy comes
// from `git archive`, and dependency folders are symlinked, not copied.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runShell } from "./validation-run.mjs";

const git = (root, args, opts = {}) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1024 * 1024 * 1024, ...opts });

/** Files the workflow changed since baseRef (tracked and untracked, outside .fabwright/). */
export function changedFiles(root, baseRef) {
  const out = new Set();
  const list = (args) => git(root, args).toString("utf8").split("\0").filter(Boolean);
  for (const p of list(["diff", "--name-only", "-z", baseRef, "--", ".", ":(exclude).fabwright"])) out.add(p);
  for (const p of list(["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ":(exclude).fabwright"])) out.add(p);
  return [...out].sort();
}

/** Whether `path` exists in commit `ref`. */
function inCommit(root, ref, path) {
  try {
    git(root, ["cat-file", "-e", `${ref}:${path}`]);
    return true;
  } catch {
    return false;
  }
}

// Dependency folders that tests need and git does not hold.
const DEPENDENCY_DIRS = ["node_modules", ".venv", "venv"];

/** Symlink the dependency folders of the root and of each tracked package into `dir`. */
export function linkDependencies(root, dir, baseRef) {
  const owners = new Set([""]);
  const manifests = git(root, ["ls-tree", "-r", "--name-only", "-z", baseRef]).toString("utf8").split("\0")
    .filter((p) => /(^|\/)(package\.json|pyproject\.toml|requirements\.txt)$/.test(p) && !p.includes("node_modules/") && p.split("/").length <= 5);
  for (const m of manifests) owners.add(dirname(m) === "." ? "" : dirname(m));
  const linked = [];
  for (const owner of owners) {
    for (const name of DEPENDENCY_DIRS) {
      const src = join(root, owner, name);
      const dst = join(dir, owner, name);
      if (existsSync(src) && !existsSync(dst)) {
        mkdirSync(dirname(dst), { recursive: true });
        symlinkSync(src, dst, "dir");
        linked.push(join(owner, name));
      }
    }
  }
  return linked;
}

/** Put `path` in the scratch copy as it is in the working tree, or remove it there. */
function useCurrent(root, dir, path) {
  const dst = join(dir, path);
  rmSync(dst, { force: true, recursive: true });
  if (existsSync(join(root, path))) {
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(join(root, path), dst);
  }
}

/** Put `path` in the scratch copy as it was at baseRef, or remove it there. */
function useBase(root, dir, baseRef, path) {
  const dst = join(dir, path);
  rmSync(dst, { force: true, recursive: true });
  if (inCommit(root, baseRef, path)) {
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, git(root, ["show", `${baseRef}:${path}`]));
  }
}

/** Single-quote a word for sh. */
export const shQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * The verdict from the two runs.
 * - not_run: the control failed or timed out, so the copy cannot run the tests;
 * - passed: the tests pass with the change and fail without it;
 * - failed: without the fix they pass (the test does not detect the bug) or hang.
 */
export function redVerdict(control, red, baseRef) {
  const short = String(baseRef).slice(0, 8);
  if (control.timedOut) return { status: "not_run", summary: `inconclusive: with the change, the tests timed out in the scratch copy` };
  if (control.exitCode !== 0) return { status: "not_run", summary: `inconclusive: with the change, the tests fail in the scratch copy (exit ${control.exitCode}); it may lack an untracked file the tests need (an env file is never copied)` };
  if (red.timedOut) return { status: "failed", summary: `without the fix (${short}) the tests hang until the timeout: a regression test must fail with an assertion, in bounded time` };
  if (red.exitCode === 0) return { status: "failed", summary: `without the fix (${short}) the tests pass: they do not detect the bug` };
  return { status: "passed", summary: `pass with the change, fail without the fix (${short}, exit ${red.exitCode}); read the log: only an assertion failure proves the test` };
}

/**
 * Run the red check. `tests`: repository-relative test files (and the helpers
 * they need that the change added), kept at their current version in both runs.
 * Returns { control, red, verdict, linked, restored }.
 */
export function redCheck({ root, baseRef, tests, command, timeoutSeconds, isProtected }) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-red-"));
  try {
    // A pristine copy of baseRef, from git's objects: nothing in the checkout is touched.
    const tar = git(root, ["archive", "--format=tar", baseRef]);
    execFileSync("tar", ["-x", "-f", "-", "-C", dir], { input: tar, stdio: ["pipe", "ignore", "pipe"], maxBuffer: 1024 * 1024 * 1024 });
    const changed = changedFiles(root, baseRef).filter((p) => !isProtected(p));
    for (const p of new Set([...changed, ...tests])) useCurrent(root, dir, p);
    const linked = linkDependencies(root, dir, baseRef);
    const full = `${command} ${tests.map(shQuote).join(" ")}`;
    const control = runShell(full, { root: dir, timeoutSeconds, env: {} });
    const restored = changed.filter((p) => !tests.includes(p));
    for (const p of restored) useBase(root, dir, baseRef, p);
    const red = runShell(full, { root: dir, timeoutSeconds, env: {} });
    return { command: full, control, red, verdict: redVerdict(control, red, baseRef), linked, restored };
  } finally {
    // rm does not follow the dependency symlinks: their targets stay.
    rmSync(dir, { recursive: true, force: true });
  }
}
