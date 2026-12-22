// fabwright-state red-check (ADR-0027): does a regression test fail without
// the fix? Runs the workflow's test command, limited to the given test files,
// twice in a scratch copy of the repository outside the user's checkout:
//   1. control: baseRef plus every change of the workflow (must pass);
//   2. red: the same, with every changed file except the tests back at baseRef
//      (must fail).
// The user's working tree, index and .git are never written: the copy comes
// from `git archive`, and dependency folders are symlinked, not copied.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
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

// `go test` flags whose value may be the next word, so it is not read as a package.
const GO_VALUE_FLAGS = new Set(["asmflags", "bench", "benchtime", "blockprofile", "blockprofilerate", "buildmode", "compiler", "count", "covermode",
  "coverpkg", "coverprofile", "cpu", "cpuprofile", "exec", "fuzz", "fuzzminimizetime", "fuzztime", "gccgoflags", "gcflags", "installsuffix",
  "ldflags", "list", "memprofile", "memprofilerate", "mod", "modfile", "mutexprofile", "mutexprofilefraction", "o", "outputdir", "overlay", "p",
  "parallel", "pgo", "pkgdir", "run", "shuffle", "skip", "tags", "timeout", "toolexec", "trace", "vet"]);

/**
 * `go test` takes packages, not files: replace the command's packages with those
 * of the test files, and select the files' tests with -run. Only a plain
 * `[cd DIR &&] [VAR=x] go test …` is understood; null for anything else.
 */
function goTestCommand(command, tests, readTest) {
  const m = /^\s*(?:cd\s+([\w@%+=:,./-]+)\s*&&\s*)?((?:[A-Za-z_]\w*=[\w@%+=:,./-]*\s+)*)go\s+test((?:\s+[\w@%+=:,./^-]+)*)\s*$/.exec(command);
  const files = tests.filter((p) => p.endsWith("_test.go"));
  if (!m || files.length === 0) return null;
  const [, cd, vars, rest] = m;
  const flags = [];
  const words = rest.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.startsWith("-")) continue; // a package
    const name = w.replace(/^--?/, "");
    if (/^(args|C)(=|$)/.test(name)) return null;
    flags.push(w);
    if (GO_VALUE_FLAGS.has(name) && i + 1 < words.length) flags.push(words[++i]);
  }
  const packages = new Set();
  for (const p of files) {
    const rel = posix.relative(posix.normalize(cd ?? "."), posix.dirname(p));
    if (rel === ".." || rel.startsWith("../") || posix.isAbsolute(cd ?? ".")) return null;
    packages.add(rel ? `./${rel}` : ".");
  }
  // A file with no top-level test, or with suite methods, runs its whole package.
  const names = [];
  let selectable = true;
  for (const p of files) {
    const source = readTest(p);
    const own = [...source.matchAll(/^func\s+((?:Test|Example|Fuzz)\w*)\s*\(/gm)].map((x) => x[1]).filter((n) => n !== "TestMain");
    if (own.length === 0 || /^func\s*\([^)]*\)\s*Test\w*\s*\(/m.test(source)) selectable = false;
    names.push(...own);
  }
  const run = selectable ? ["-run", shQuote(`^(${[...new Set(names)].join("|")})$`)] : [];
  return `${cd ? `cd ${cd} && ` : ""}${vars}${["go test", ...flags, ...run, ...[...packages].map(shQuote)].join(" ")}`;
}

/** The recorded test command limited to `tests`. `readTest(path)` returns a file's source. */
export function limitToTests(command, tests, readTest) {
  return goTestCommand(command, tests, readTest) ?? `${command} ${tests.map(shQuote).join(" ")}`;
}

// The copy's dependency folders are links to the user's. pnpm and `uv run` install
// by themselves before running a command when the project looks out of date, as a copy
// does, and would rewrite the real folder to point into the copy.
const NO_AUTO_INSTALL = { pnpm_config_verify_deps_before_run: "false", npm_config_verify_deps_before_run: "false", UV_NO_SYNC: "1" };

// How `go test` reports a package in which nothing ran. It exits 0.
const GO_NOTHING_RAN = /^(ok|\?)\s.*\[no test(s to run| files)\]\s*$/m;

/**
 * The verdict from the two runs.
 * - not_run: the control failed, timed out or ran no test, so the copy cannot run the tests;
 * - passed: the tests pass with the change and fail without it;
 * - failed: without the fix they pass (the test does not detect the bug) or hang.
 */
export function redVerdict(control, red, baseRef) {
  const short = String(baseRef).slice(0, 8);
  if (control.timedOut) return { status: "not_run", summary: `inconclusive: with the change, the tests timed out in the scratch copy` };
  if (control.exitCode !== 0) return { status: "not_run", summary: `inconclusive: with the change, the tests fail in the scratch copy (exit ${control.exitCode}); read the log: the copy may lack an untracked file the tests need (an env file is never copied), or the test command may not take these files` };
  if (GO_NOTHING_RAN.test(control.output ?? "")) return { status: "not_run", summary: "inconclusive: no test ran in a package of the given files (a build tag may exclude them)" };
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
    const full = limitToTests(command, tests, (p) => readFileSync(join(root, p), "utf8"));
    const control = runShell(full, { root: dir, timeoutSeconds, env: NO_AUTO_INSTALL });
    const restored = changed.filter((p) => !tests.includes(p));
    for (const p of restored) useBase(root, dir, baseRef, p);
    const red = runShell(full, { root: dir, timeoutSeconds, env: NO_AUTO_INSTALL });
    return { command: full, control, red, verdict: redVerdict(control, red, baseRef), linked, restored };
  } finally {
    // rm does not follow the dependency symlinks: their targets stay.
    rmSync(dir, { recursive: true, force: true });
  }
}
