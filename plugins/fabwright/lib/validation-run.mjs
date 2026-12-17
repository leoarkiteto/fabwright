// fabwright-state run-validation (ADR-0026): runs the validation commands
// recorded when the workflow started, records each result with the hash of
// the working tree it ran on, and skips a kind that already passed on the
// same tree. The orchestrator used to run and record each kind in separate
// calls; this is one call per set.

import { createHash } from "node:crypto";
import { spawnSync, execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** The commands a workflow may run: configured (non-null) kinds only. */
export function snapshotCommands(config) {
  const out = {};
  for (const [kind, cmd] of Object.entries(config?.validation?.commands ?? {})) {
    if (typeof cmd === "string" && cmd.trim()) out[kind] = cmd;
  }
  return out;
}

/**
 * Kinds whose command or placeholder variables changed in the config since the
 * workflow recorded them. `recordedEnv` is the workflow's validationEnv.
 */
export function commandDrift(recorded, config, recordedEnv = {}) {
  const now = snapshotCommands(config);
  const env = config?.validation?.env ?? {};
  const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
  const kinds = new Set([...Object.keys(recorded ?? {}), ...Object.keys(now), ...Object.keys(recordedEnv ?? {}), ...Object.keys(env)]);
  return [...kinds].filter((k) => (recorded ?? {})[k] !== now[k] || !same((recordedEnv ?? {})[k], env[k])).sort();
}

/**
 * Which kinds to run and which to skip, in order. Pure.
 * - kinds: the kinds asked for, in order;
 * - commands: kind -> command (the workflow's recorded commands);
 * - latest: kind -> the latest recorded result for that kind;
 * - treeHash: the current working tree's hash, or a function of the kind
 *   (the hash then also covers the kind's placeholder variables).
 * A kind is skipped when its latest result passed with the same command on
 * the same tree, or recorded as not configured when it has no command.
 */
export function planValidationRun({ kinds, commands, latest, treeHash }) {
  return kinds.map((kind) => {
    const command = commands[kind];
    if (!command) return { kind, action: "not_configured" };
    const last = latest[kind];
    const hash = typeof treeHash === "function" ? treeHash(kind) : treeHash;
    if (hash && last && last.status === "passed" && last.command === command && last.treeHash === hash) {
      return { kind, command, action: "reuse", at: last.at };
    }
    return { kind, command, action: "run" };
  });
}

/** Latest recorded result per kind. */
export function latestByKind(validation) {
  const out = {};
  for (const v of validation ?? []) if (v.kind) out[v.kind] = v;
  return out;
}

const git = (root, args, opts = {}) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024, ...opts });

/**
 * A hash of the working tree's content outside .fabwright/: HEAD, the diff
 * against HEAD (tracked files) and the untracked files that are not ignored.
 * Returns null outside git or without a commit.
 */
export function treeFingerprint(root) {
  try {
    const h = createHash("sha256");
    h.update(git(root, ["rev-parse", "HEAD"]));
    h.update(git(root, ["diff", "HEAD", "--binary", "--no-ext-diff", "--", ".", ":(exclude).fabwright"]));
    const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", ".", ":(exclude).fabwright"]).toString("utf8").split("\0").filter(Boolean).sort();
    for (const rel of untracked) {
      h.update(`\0${rel}\0`);
      try {
        if (statSync(join(root, rel)).isFile()) h.update(readFileSync(join(root, rel)));
      } catch {
        h.update("(unreadable)");
      }
    }
    return h.digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}

/**
 * What a reviewer could change, file by file (ADR-0036): HEAD, and a content
 * hash of every changed tracked file and every untracked file that is not
 * ignored, outside .fabwright/. A file the reviewer edits shows up here even
 * when it already had changes, which `git status --porcelain` alone misses.
 * Returns null outside git.
 */
export function treeSnapshot(root) {
  try {
    const head = (() => { try { return git(root, ["rev-parse", "HEAD"]).toString("utf8").trim(); } catch { return null; } })();
    const raw = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ".", ":(exclude).fabwright"]).toString("utf8");
    const files = {};
    const entries = raw.split("\0");
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.length < 4) continue;
      const path = e.slice(3);
      if (/[RC]/.test(e.slice(0, 2))) i++; // -z: the original path of a rename follows as its own entry
      let hash;
      try {
        const st = statSync(join(root, path));
        hash = st.isFile() ? createHash("sha256").update(readFileSync(join(root, path))).digest("hex").slice(0, 16) : `(${st.isDirectory() ? "folder" : "other"})`;
      } catch {
        hash = "(deleted)";
      }
      files[path] = `${e.slice(0, 2)} ${hash}`;
    }
    return { head, files };
  } catch {
    return null;
  }
}

/** Paths that differ between two treeSnapshot results; "HEAD" when the commit moved. */
export function snapshotChanges(before, after) {
  if (!before || !after) return [];
  const changed = before.head !== after.head ? ["HEAD"] : [];
  // Report folders an earlier e2e run wrote are rewritten by any test run, and are not the change.
  const evidence = (p) => E2E_EVIDENCE.some((d) => p === d || p.startsWith(`${d}/`) || p.includes(`/${d}/`));
  for (const p of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
    if (before.files[p] !== after.files[p] && !evidence(p)) changed.push(p);
  }
  return changed.sort();
}

// Folders where end-to-end runners write reports, traces and screenshots.
export const E2E_EVIDENCE = ["playwright-report", "e2e-report", "test-results", "blob-report", "cypress/screenshots", "cypress/videos"];

/** Evidence folders under `root` that the run started at `since` (ms) wrote: the folder or a direct child changed. */
export function freshEvidence(root, since, candidates = E2E_EVIDENCE) {
  const changed = (p) => {
    try {
      const st = statSync(p);
      if (st.mtimeMs >= since) return true;
      return st.isDirectory() && readdirSync(p).some((n) => statSync(join(p, n)).mtimeMs >= since);
    } catch {
      return false;
    }
  };
  return candidates.filter((rel) => changed(join(root, rel)));
}

/** The tree hash for a kind: the tree, plus the kind's placeholder variables when it has any. */
export function kindHash(treeHash, env) {
  if (!treeHash || !env || !Object.keys(env).length) return treeHash;
  return `${treeHash}-${createHash("sha256").update(JSON.stringify(Object.entries(env).sort())).digest("hex").slice(0, 8)}`;
}

/** The last `lines` lines of `text`, at most `chars` characters. */
export function tail(text, lines = 15, chars = 1500) {
  const t = String(text ?? "").trim().split("\n").slice(-lines).join("\n");
  return t.length > chars ? `…${t.slice(-chars)}` : t;
}

/** Run one shell command from the repository root. */
export function runShell(command, { root, timeoutSeconds, env }) {
  const started = Date.now();
  const r = spawnSync(command, {
    cwd: root,
    shell: true,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutSeconds * 1000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
  const timedOut = r.error?.code === "ETIMEDOUT" || r.signal === "SIGTERM";
  const output = [r.stdout, r.stderr].filter((s) => s && s.trim()).join("\n");
  return { exitCode: typeof r.status === "number" ? r.status : null, timedOut, output, durationMs: Date.now() - started };
}
