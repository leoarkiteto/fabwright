// fabwright-state red-check (ADR-0027): does a regression test fail without
// the fix? Runs the workflow's test command, limited to the given test files,
// twice in a scratch copy of the repository outside the user's checkout:
//   1. control: baseRef plus every change of the workflow (must pass);
//   2. red: the same, with every changed file except the tests back at baseRef
//      (must fail).
// The user's working tree, index and .git are never written: the copy comes
// from `git archive`, and dependency folders are symlinked, not copied.
//
// fabwright-state probe (ADR-0039) uses the same copy to run a test a reviewer
// wrote to try to break the change.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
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
export const DEPENDENCY_DIRS = ["node_modules", ".venv", "venv"];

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

const listDir = (dir) => { try { return readdirSync(dir); } catch { return []; } };
const readText = (path) => { try { return readFileSync(path, "utf8"); } catch { return ""; } };

/**
 * A Python project installed in its own virtual environment in editable mode is imported from the
 * checkout, also by a test that runs in the copy: the environment names the checkout's folder.
 * PYTHONPATH comes before the environment, so it gets the same folders of the copy.
 * Returns { env, unmapped }: `unmapped` are editable projects of the checkout for which no folder
 * was found, so what their tests import in the copy is not known.
 */
export function pythonPaths(root, dir, linked) {
  const top = realpathSync(root);
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const inside = (p) => p === top || p.startsWith(top + sep);
  const folders = new Set();
  const projects = new Set();
  const add = (p) => { const r = real(p); if (inside(r) && !relative(top, r).split(sep).some((s) => DEPENDENCY_DIRS.includes(s))) folders.add(r); };
  for (const link of linked.filter((l) => !l.endsWith("node_modules"))) {
    const lib = join(root, link, "lib");
    for (const site of listDir(lib).filter((d) => d.startsWith("python")).map((d) => join(lib, d, "site-packages"))) {
      for (const name of listDir(site)) {
        if (name.endsWith(".pth")) {
          for (const line of readText(join(site, name)).split("\n").map((l) => l.trim())) if (line && !/^(#|import\s)/.test(line)) add(resolve(site, line));
        } else if (/^__editable__.*\.py$/.test(name)) {
          // setuptools' finder: MAPPING = {'pkg.sub': '/checkout/pkg/sub'}; the folder that holds `pkg` is wanted.
          for (const [, module, path] of readText(join(site, name)).matchAll(/['"]([\w.]+)['"]:\s*['"]([^'"]+)['"]/g)) {
            const tail = sep + module.split(".").join(sep);
            for (const end of [tail, `${tail}.py`]) if (path.endsWith(end)) add(path.slice(0, -end.length) || sep);
          }
        } else if (name.endsWith(".dist-info")) {
          try {
            const from = JSON.parse(readText(join(site, name, "direct_url.json")));
            const project = from.dir_info?.editable ? real(fileURLToPath(from.url)) : null;
            if (project && inside(project)) projects.add(project);
          } catch { /* not installed from a folder */ }
        }
      }
    }
  }
  const unmapped = [...projects].filter((p) => ![...folders].some((f) => f === p || f.startsWith(p + sep))).map((p) => relative(top, p) || ".");
  if (!folders.size) return { env: {}, unmapped };
  const paths = [...folders].map((f) => join(dir, relative(top, f)));
  return { env: { PYTHONPATH: [...paths, process.env.PYTHONPATH].filter(Boolean).join(delimiter) }, unmapped };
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
 * `[cd DIR &&] [VAR=x] go [-C DIR] test …` is understood; null for anything else.
 */
function goTestCommand(command, tests, readTest) {
  const m = /^\s*(?:cd\s+([\w@%+=:,./-]+)\s*&&\s*)?((?:[A-Za-z_]\w*=[\w@%+=:,./-]*\s+)*)go(?:\s+-C(?:\s+|=)([\w@%+=:,./-]+))?\s+test((?:\s+[\w@%+=:,./^-]+)*)\s*$/.exec(command);
  const files = tests.filter((p) => p.endsWith("_test.go"));
  if (!m || files.length === 0) return null;
  const [, cd, vars, chdir, rest] = m;
  if ([cd, chdir].some((d) => d && posix.isAbsolute(d))) return null;
  const from = posix.join(cd ?? ".", chdir ?? ".");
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
    const rel = posix.relative(from, posix.dirname(p));
    if (rel === ".." || rel.startsWith("../")) return null;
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
  return `${cd ? `cd ${cd} && ` : ""}${vars}${[chdir ? `go -C ${chdir} test` : "go test", ...flags, ...run, ...[...packages].map(shQuote)].join(" ")}`;
}

/** The recorded test command limited to `tests`. `readTest(path)` returns a file's source. */
export function limitToTests(command, tests, readTest) {
  return goTestCommand(command, tests, readTest) ?? `${command} ${tests.map(shQuote).join(" ")}`;
}

// The copy's dependency folders are links to the user's. pnpm and `uv run` install
// by themselves before running a command when the project looks out of date, as a copy
// does, and would rewrite the real folder to point into the copy.
// Python must not keep compiled files either: it reuses one when the source has the same size and
// second of change, as a file put back at baseRef between the two runs can have.
const COPY_ENV = { PYTHONDONTWRITEBYTECODE: "1", pnpm_config_verify_deps_before_run: "false", npm_config_verify_deps_before_run: "false", UV_NO_SYNC: "1" };

// How `go test` reports a package in which nothing ran. It exits 0.
const GO_NOTHING_RAN = /^(ok|\?)\s.*\[no test(s to run| files)\]\s*$/m;

/**
 * The verdict from the two runs.
 * - not_run: the control failed, timed out or ran no test, so the copy cannot run the tests, or they
 *   pass without the change and may have imported the checkout's code (`unmapped`, see pythonPaths);
 * - passed: the tests pass with the change and fail without it;
 * - failed: without the fix they pass (the test does not detect the bug) or hang.
 */
export function redVerdict(control, red, baseRef, unmapped = []) {
  const short = String(baseRef).slice(0, 8);
  if (control.timedOut) return { status: "not_run", summary: `inconclusive: with the change, the tests timed out in the scratch copy` };
  if (control.exitCode !== 0) return { status: "not_run", summary: `inconclusive: with the change, the tests fail in the scratch copy (exit ${control.exitCode}); read the log: the copy may lack an untracked file the tests need (an env file is never copied), or the test command may not take these files` };
  if (GO_NOTHING_RAN.test(control.output ?? "")) return { status: "not_run", summary: "inconclusive: no test ran in a package of the given files (a build tag may exclude them)" };
  if (red.timedOut) return { status: "failed", summary: `without the fix (${short}) the tests hang until the timeout: a regression test must fail with an assertion, in bounded time` };
  if (red.exitCode === 0 && unmapped.length) return { status: "not_run", summary: `inconclusive: the tests pass without the fix, but the virtual environment imports the project (${unmapped.join(", ")}) from the checkout, where the fix is` };
  if (red.exitCode === 0) return { status: "failed", summary: `without the fix (${short}) the tests pass: they do not detect the bug` };
  return { status: "passed", summary: `pass with the change, fail without the fix (${short}, exit ${red.exitCode}); read the log: only an assertion failure proves the test` };
}

/** A pristine copy of baseRef in `dir`, from git's objects: nothing in the checkout is touched. */
function extractBase(root, dir, baseRef) {
  const tar = git(root, ["archive", "--format=tar", baseRef]);
  execFileSync("tar", ["-x", "-f", "-", "-C", dir], { input: tar, stdio: ["pipe", "ignore", "pipe"], maxBuffer: 1024 * 1024 * 1024 });
}

/**
 * Call `use(dir, changed)` with a scratch copy of the repository as it is now: baseRef plus
 * `changed`, every change of the workflow outside protected paths. The copy is removed afterwards.
 */
function inScratchCopy({ root, baseRef, isProtected, extra = [] }, use) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-red-"));
  try {
    extractBase(root, dir, baseRef);
    const changed = changedFiles(root, baseRef).filter((p) => !isProtected(p));
    for (const p of new Set([...changed, ...extra])) useCurrent(root, dir, p);
    return use(dir, changed, linkDependencies(root, dir, baseRef));
  } finally {
    // rm does not follow the dependency symlinks: their targets stay.
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Run the red check. `tests`: repository-relative test files (and the helpers
 * they need that the change added), kept at their current version in both runs.
 * Returns { control, red, verdict, linked, restored }.
 */
export function redCheck({ root, baseRef, tests, command, timeoutSeconds, isProtected }) {
  return inScratchCopy({ root, baseRef, isProtected, extra: tests }, (dir, changed, linked) => {
    const full = limitToTests(command, tests, (p) => readFileSync(join(root, p), "utf8"));
    const python = pythonPaths(root, dir, linked);
    const env = { ...COPY_ENV, ...python.env };
    const control = runShell(full, { root: dir, timeoutSeconds, env });
    const restored = changed.filter((p) => !tests.includes(p));
    for (const p of restored) useBase(root, dir, baseRef, p);
    const red = runShell(full, { root: dir, timeoutSeconds, env });
    return { command: full, control, red, verdict: redVerdict(control, red, baseRef, python.unmapped), linked, restored };
  });
}

// Checks that read every file and list what they find, so that equal output means equal
// findings. A test, build or e2e run that fails the same way twice may have tested nothing
// (no database, a missing variable), and an audit may have failed to reach its server.
export const STATIC_KINDS = new Set(["lint", "typecheck"]);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A check's output as sorted lines, without colours, durations and the folder it ran in. */
function findings(output, dir) {
  const roots = [...new Set([realpathSync(dir), dir])].sort((a, b) => b.length - a.length).map(escapeRe).join("|");
  return String(output ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(new RegExp(`(?:${roots})(?:/|\\b)`, "g"), "")
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s)\b/g, "<time>").split("\n").map((l) => l.trim()).filter(Boolean).sort();
}

/**
 * Whether a static check fails for what baseRef already had. Both runs must report the same
 * lines, and at least one must point into a file of baseRef: a tool that crashed or was not
 * found fails the same way twice without having checked anything.
 */
export function sameOldFailure(current, base, files) {
  if ([current, base].some((r) => r.timedOut || !r.exitCode || r.exitCode === 126 || r.exitCode === 127)) return false;
  if (current.exitCode !== base.exitCode) return false;
  const a = findings(current.output, current.dir);
  const b = findings(base.output, base.dir);
  if (a.length !== b.length || a.some((l, i) => l !== b[i])) return false;
  if (a.some((l) => /^at .+:\d+:\d+\)?$/.test(l))) return false; // a stack trace
  const known = (p) => { const rel = p.replace(/^\.\//, ""); return files.some((f) => f === rel || f.endsWith(`/${rel}`)); };
  // `src/a.ts:12:3 …`, `src/a.ts(12,3): …`, or a line with the path and the positions under it.
  const listed = a.some((l) => /^\d+:\d+\s/.test(l));
  return a.some((l) => {
    const at = /^(?:\w+: )?([^\s:()]+)[:(]\d+/.exec(l);
    return (at && known(at[1])) || (listed && known(l));
  });
}

/** Whether `current`, a failed run of a static check, only repeats what baseRef has. Runs the command there. */
export function failedBefore({ root, baseRef, command, current, timeoutSeconds, env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-base-"));
  try {
    extractBase(root, dir, baseRef);
    linkDependencies(root, dir, baseRef);
    const base = runShell(command, { root: dir, timeoutSeconds, env: { ...env, ...COPY_ENV } });
    const files = git(root, ["ls-tree", "-r", "--name-only", "-z", baseRef]).toString("utf8").split("\0").filter(Boolean);
    return sameOldFailure({ ...current, dir: root }, { ...base, dir }, files);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What a probe showed. `base` is null when the probe passed, since it then runs once. */
export function probeVerdict(current, base, baseRef, unmapped = []) {
  const short = String(baseRef).slice(0, 8);
  if (current.exitCode === 0 && !current.timedOut) {
    if (GO_NOTHING_RAN.test(current.output ?? "")) return { status: "not_run", summary: "no test ran in the probe's package: check its name, its package and its build tags" };
    return { status: "passed", summary: "the change behaves as the probe expects" };
  }
  const how = current.timedOut ? "times out" : `fails (exit ${current.exitCode})`;
  if (base.exitCode === 0 && !base.timedOut && !GO_NOTHING_RAN.test(base.output ?? "")) return { status: "failed", introduced: true, summary: `${how} with the change and passes without it (${short}): the change broke this` };
  if (unmapped.length) return { status: "failed", introduced: false, summary: `${how} with the change; whether it did before is not known, because the virtual environment imports the project (${unmapped.join(", ")}) from the checkout in both runs` };
  return { status: "failed", introduced: false, summary: `${how} with the change, and does not pass without it (${short}) either: the behaviour is older, the probe uses code the change adds, or the probe itself is wrong; read both outputs` };
}

/**
 * Run a reviewer's probe: test files that exist only in the scratch copy.
 * `files`: repository-relative path -> source. Runs them with the change and,
 * when they do not pass, once more with every changed file back at baseRef.
 */
export function probe({ root, baseRef, files, command, timeoutSeconds, isProtected }) {
  return inScratchCopy({ root, baseRef, isProtected }, (dir, changed, linked) => {
    const tests = Object.keys(files);
    const top = realpathSync(dir);
    const place = () => {
      for (const [path, source] of Object.entries(files)) {
        const dst = join(dir, path);
        // A folder of the copy may be a link out of it: never create or write through one.
        let parent = dirname(dst);
        while (!existsSync(parent)) parent = dirname(parent);
        const real = realpathSync(parent);
        if (real !== top && !real.startsWith(top + sep)) throw new Error(`${path} is reached through a link that leaves the scratch copy`);
        mkdirSync(dirname(dst), { recursive: true });
        rmSync(dst, { force: true }); // a link is replaced, not followed
        writeFileSync(dst, source);
      }
    };
    place();
    const full = limitToTests(command, tests, (p) => files[p]);
    const python = pythonPaths(root, dir, linked);
    const env = { ...COPY_ENV, ...python.env };
    const current = runShell(full, { root: dir, timeoutSeconds, env });
    let base = null;
    if (current.exitCode !== 0 || current.timedOut) {
      for (const p of changed) useBase(root, dir, baseRef, p);
      place();
      base = runShell(full, { root: dir, timeoutSeconds, env });
    }
    return { command: full, current, base, verdict: probeVerdict(current, base, baseRef, python.unmapped) };
  });
}
