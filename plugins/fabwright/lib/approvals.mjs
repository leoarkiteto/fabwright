// Which validation commands the user approved to run from this checkout
// (ADR-0034). `.fabwright/config.json` is usually committed, so its commands
// can come from someone else: cloning a repository must not be enough to run
// them without a prompt. The record lives in the git directory, which a clone
// never brings, and holds the commands as written, so any change asks again.

import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { writeJsonAtomic } from "./store.mjs";

const FILE = "approved-commands.json";

/** { top, common }: the checkout that holds `start` and its git directory, shared by linked worktrees. Null outside git. */
function gitDirs(start) {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const dotGit = join(dir, ".git");
    if (existsSync(dotGit)) {
      if (statSync(dotGit).isDirectory()) return { top: dir, common: dotGit };
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, "utf8"));
      if (!m) return null;
      const own = resolve(dir, m[1]);
      const pointer = join(own, "commondir");
      return { top: dir, common: existsSync(pointer) ? resolve(own, readFileSync(pointer, "utf8").trim()) : own };
    }
    if (dirname(dir) === dir) return null;
  }
}

/** Where the approvals are kept. Outside git there is only .fabwright/. */
export function approvalsPath(root) {
  const git = gitDirs(root);
  return git ? join(git.common, "fabwright", FILE) : join(root, ".fabwright", FILE);
}

function read(root) {
  try {
    const data = JSON.parse(readFileSync(approvalsPath(root), "utf8"));
    return Array.isArray(data.approved) ? data.approved : [];
  } catch {
    return []; // missing or unreadable: nothing is approved
  }
}

/** Where this checkout's autonomy switch is kept (ADR-0042), or null outside git: there it could arrive with the files. */
export function autonomyPath(root) {
  const git = gitDirs(root);
  return git ? join(git.common, "fabwright", "autonomy.json") : null;
}

const rootDir = (root) => relative(gitDirs(root).top, resolve(root)).split(sep).join("/") || ".";

function autonomyDirs(root) {
  try {
    const { enabled } = JSON.parse(readFileSync(autonomyPath(root), "utf8"));
    return Array.isArray(enabled) ? enabled : [];
  } catch {
    return []; // missing, unreadable or outside git: off
  }
}

/** Whether a person, or the service they run, let a policy approve in this checkout. */
export const autonomyEnabled = (root) => autonomyPath(root) !== null && autonomyDirs(root).includes(rootDir(root));

/** Turn it on or off for this Fabwright root; linked worktrees share it. */
export function setAutonomy(root, on) {
  const path = autonomyPath(root);
  if (!path) throw new Error("autonomy needs a git repository");
  const enabled = autonomyDirs(root).filter((d) => d !== rootDir(root));
  if (on) enabled.push(rootDir(root));
  if (enabled.length) writeJsonAtomic(path, { schemaVersion: 1, enabled });
  else rmSync(path, { force: true });
}

const sorted = (env) => JSON.stringify(Object.entries(env ?? {}).sort());
const same = (a, b) => a.dir === b.dir && a.kind === b.kind && a.command === b.command && sorted(a.env) === sorted(b.env);

/** One entry per command. `dir` separates Fabwright roots that share one repository. */
function entries(root, commands, env) {
  const git = gitDirs(root);
  const dir = (git ? relative(git.top, resolve(root)).split(sep).join("/") : "") || ".";
  return Object.entries(commands ?? {}).map(([kind, command]) => ({ dir, kind, command, env: env?.[kind] ?? {} }));
}

/** The commands the user has not approved in this checkout: [{ kind, command, env }]. */
export function unapprovedCommands(root, commands, env = {}) {
  const approved = read(root);
  return entries(root, commands, env).filter((e) => !approved.some((a) => same(a, e)));
}

/** Record the user's approval of these commands, replacing the earlier one for the same kinds. */
export function approveCommands(root, commands, env = {}) {
  const mine = entries(root, commands, env);
  const others = read(root).filter((a) => !mine.some((e) => e.dir === a.dir && e.kind === a.kind));
  writeJsonAtomic(approvalsPath(root), { schemaVersion: 1, approved: [...others, ...mine] });
}

/** One line per command, escaped so that control characters cannot hide part of it. */
export function describeCommands(commands, env = {}) {
  return Object.entries(commands ?? {}).map(([kind, command]) => {
    const vars = Object.entries(env?.[kind] ?? {}).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(" ");
    return `- ${kind}: ${JSON.stringify(command)}${vars ? ` with ${vars}` : ""}`;
  }).join("\n");
}
