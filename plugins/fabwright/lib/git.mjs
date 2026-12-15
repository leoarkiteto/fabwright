// Small git helpers shared by fabwright-state commands. Every call passes its
// arguments as an array (never through a shell) and never throws: callers
// decide what a failure means.

import { spawnSync } from "node:child_process";

/** Run a command in `cwd`; returns { ok, code, out, err }. A missing binary gives ok: false and code null. */
export function run(cmd, args, { cwd, timeout = 60_000, env } = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, env, stdio: ["ignore", "pipe", "pipe"] });
  const err = (r.stderr ?? "").trim() || (r.error ? (r.error.code === "ENOENT" ? `${cmd}: not installed` : r.error.message) : "");
  return { ok: r.status === 0, code: r.status, missing: r.error?.code === "ENOENT", out: (r.stdout ?? "").trim(), raw: r.stdout ?? "", err };
}

export const git = (root, args, opts = {}) => run("git", args, { cwd: root, ...opts });

const own = (p) => /(^|\/)\.fabwright(\/|$)/.test(p);

/**
 * Uncommitted paths, without Fabwright's own .fabwright/, or null outside git.
 * `tracked`: tracked files with changes (renames give both paths). `all` adds
 * untracked paths. With `untracked: "normal"` untracked folders collapse to
 * `dir/`; with "all" every file is listed.
 */
export function gitStatus(root, { untracked = "normal" } = {}) {
  const r = git(root, ["status", "--porcelain=v1", "-z", `--untracked-files=${untracked}`]);
  if (!r.ok) return null;
  const tracked = [];
  const untrackedPaths = [];
  const entries = r.raw.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.length < 4) continue;
    const code = e.slice(0, 2);
    const path = e.slice(3);
    if (code === "??") untrackedPaths.push(path);
    else if (code !== "!!") {
      tracked.push(path);
      // -z: a rename or copy is followed by its original path as its own entry.
      if (/[RC]/.test(code) && entries[i + 1]) tracked.push(entries[++i]);
    }
  }
  const keep = (list) => list.filter((p) => !own(p));
  return { tracked: keep(tracked), untracked: keep(untrackedPaths), all: [...new Set([...keep(tracked), ...keep(untrackedPaths)])] };
}
