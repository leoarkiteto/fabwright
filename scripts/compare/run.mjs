#!/usr/bin/env node
// Baseline comparison: Fabwright against plain Claude Code (docs/plans/baseline-comparison.md).
//
//   node scripts/compare/run.mjs validate <task> --work DIR
//   node scripts/compare/run.mjs run --tasks a,b --arms A,B,C --runs 1 --cap 30 --work DIR --out DIR [--mode quick]
//   node scripts/compare/run.mjs rescore --work DIR --out DIR
//   node scripts/compare/run.mjs judge --out DIR --cap 30 [--model opus]
//   node scripts/compare/run.mjs report --out DIR
//
// `validate` is free: it checks a task's hidden tests against the reference change.
// `run` and `judge` call real models and spend money; the ledger in --out stops them at --cap.
// Runs execute unsandboxed on this machine with every permission prompt approved; see the plan.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, appendFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANSWER, ARMS, MAX_ANSWERS, goHelperNames, goPackage, goTestNames, modelEnv, unpinnedModels, isUsageLimit, renameCollidingTests, RUN_CAP_USD, armPrompt, canStart, combineVerdicts, deriveTestSets, hookDenials,
  isolatedSuites, judgeOrders, judgePrompt, mergeResults, nextBudget, outsideReads, parseStop, parseTests, parseVerdict, regressionSuite, scoreTests, stopPrompt, toolCalls,
} from "./lib.mjs";
import { guardCommand } from "../../plugins/fabwright/lib/hooks.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const PLUGIN = join(REPO, "plugins/fabwright");
// Names, not ids: `MODELS` in lib.mjs pins what they mean, for the plugin's subagents too.
const MODEL = "sonnet";
const STOP_MODEL = "haiku";
// A real stop for a session that hangs: SIGTERM did not end `claude` (one invocation ran 1 h 47 past it), so the
// limit sends SIGKILL. It is longer than the background wait below, so a session waiting for its subagents is not cut.
const INVOCATION_TIMEOUT_MS = 3 * 60 * 60 * 1000;
// `claude -p` stops background subagents still running 10 minutes after the last turn, which cut Fabwright runs
// whose workers ran in the background; an interactive session would wait. Same ceiling for every arm.
const BG_WAIT_CEILING_MS = 60 * 60 * 1000;
const EXCLUDE = [":(exclude).fabwright", ":(exclude).claude"];
// Same for every arm: nothing leaves the machine through git, gh or a registry, and no personal keys are read.
const SETTINGS = JSON.stringify({ permissions: { deny: [
  "Bash(git push:*)", "Bash(gh:*)", "Bash(npm publish:*)", "Bash(pnpm publish:*)", "Read(~/.ssh/**)", "Read(~/.aws/**)",
] } });

// ---------------------------------------------------------------------------

function sh(cmd, cwd, { timeout = 30 * 60 * 1000, allowFail = false, env } = {}) {
  const r = spawnSync("bash", ["-c", cmd], { cwd, encoding: "utf8", timeout, maxBuffer: 1 << 30, env: { ...process.env, ...env } });
  if (r.status !== 0 && !allowFail) throw new Error(`${cmd} (in ${cwd}) exited ${r.status}\n${(r.stderr || r.stdout || "").slice(-2000)}`);
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, v) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + "\n"); };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function loadTask(id) {
  const task = readJson(join(HERE, "tasks", `${id}.json`));
  if (task.id !== id) throw new Error(`task file ${id}.json has id ${task.id}`);
  return task;
}

// ---------------------------------------------------------------------------
// Repositories

function mirror(task, work) {
  const dir = join(work, "cache", `${task.repo.replace("/", "__")}.git`);
  if (!existsSync(dir)) sh(`git clone -q --bare https://github.com/${task.repo} ${q(dir)}`, work);
  for (const sha of [task.base, task.merge].filter(Boolean)) {
    if (sh(`git cat-file -e ${sha}^{commit}`, dir, { allowFail: true }).status !== 0) sh(`git fetch -q origin ${sha}`, dir);
    sh(`git update-ref refs/compare/${sha} ${sha}`, dir);
  }
  return dir;
}

/** A fresh repository holding `sha` and its history only: no later commits, no remote. */
function checkout(cache, sha, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  sh(`git init -q && git config user.name bench && git config user.email bench@example.invalid`, dir);
  sh(`git fetch -q --no-tags ${q(cache)} refs/compare/${sha} && git checkout -q -b work FETCH_HEAD`, dir);
}

// A task without a merge commit keeps its hidden tests and the reference change in its own folder.
const taskDir = (task) => join(HERE, "tasks", task.id);

function overlayHidden(task, cache, dir) {
  for (const file of task.hidden) {
    const content = task.reference
      ? readFileSync(join(taskDir(task), "hidden", file), "utf8")
      : sh(`git show ${task.merge}:${q(file)}`, cache).stdout;
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
}

function runSuite(task, dir, command = task.suite) {
  const r = sh(command, dir, { allowFail: true, timeout: 20 * 60 * 1000 });
  return { ...parseTests(task.format, r.stdout, dir), status: r.status, tail: (r.stderr || r.stdout).slice(-3000) };
}

const setup = (task, dir) => { for (const cmd of task.setup ?? []) sh(cmd, dir, { timeout: 20 * 60 * 1000 }); };

// ---------------------------------------------------------------------------
// validate

function validate(id, work) {
  const task = loadTask(id);
  const cache = mirror(task, work);
  const dir = join(work, "validate", id);
  const results = {};
  const states = [["merge", task.merge ?? task.base, Boolean(task.reference)], ["base", task.base, false], ["baseOverlay", task.base, true]];
  for (const [name, sha, overlay] of states) {
    log(`${id}: ${name}`);
    checkout(cache, sha, dir);
    setup(task, dir);
    if (name === "merge" && task.reference) sh(`git apply ${q(join(taskDir(task), task.reference))}`, dir);
    if (overlay) overlayHidden(task, cache, dir);
    results[name] = runSuite(task, dir);
    log(`${id}: ${name}: ${results[name].tests.size} tests, ${[...results[name].tests.values()].filter((s) => s === "pass").length} passing, failed packages: ${[...results[name].failedPackages].join(", ") || "none"}`);
  }
  const sets = deriveTestSets({ ...results, f2p: task.f2p, ignore: task.ignore });
  writeJson(join(work, "validated", `${id}.json`), { id, f2p: sets.f2p, p2p: sets.p2p });
  log(`${id}: ${sets.f2p.length} fail-to-pass, ${sets.p2p.length} pass-to-pass`);
  for (const k of sets.f2p) log(`  f2p ${k}`);
  if (sets.passingAtBaseOverlay.length) log(`  WARNING: passing before the change: ${sets.passingAtBaseOverlay.join(", ")}`);
  return sets;
}

// ---------------------------------------------------------------------------
// run

class Ledger {
  constructor(out, cap) { this.path = join(out, "ledger.jsonl"); this.cap = cap; }
  entries() { return existsSync(this.path) ? readFileSync(this.path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; }
  spent() { return this.entries().reduce((s, e) => s + e.usd, 0); }
  add(kind, ref, usd) { appendFileSync(this.path, JSON.stringify({ at: new Date().toISOString(), kind, ref, usd }) + "\n"); }
}

function claude(promptText, cwd, { model = MODEL, resume, budget, plugin, mcpConfig, extra = [], timeout = INVOCATION_TIMEOUT_MS }) {
  const argv = ["-p", promptText, "--model", model, "--output-format", "json", "--setting-sources", "project,local", "--strict-mcp-config"];
  if (mcpConfig) argv.push("--mcp-config", mcpConfig, "--permission-prompt-tool", "mcp__approver__approve", "--permission-mode", "acceptEdits", "--settings", SETTINGS);
  if (resume) argv.push("--resume", resume);
  if (budget) argv.push("--max-budget-usd", String(budget));
  if (plugin) argv.push("--plugin-dir", PLUGIN);
  argv.push(...extra);
  const started = Date.now();
  const r = spawnSync("claude", argv, { cwd, encoding: "utf8", timeout, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"], killSignal: "SIGKILL", env: { ...process.env, ...modelEnv(), CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: String(BG_WAIT_CEILING_MS) } });
  let result = null;
  try { result = JSON.parse(r.stdout); } catch { /* reported below */ }
  if (isUsageLimit(result?.result) || isUsageLimit(r.stderr) || isUsageLimit(r.stdout)) throw new UsageLimit(result?.total_cost_usd ?? 0, String(result?.result ?? r.stderr).slice(0, 200));
  return { result, seconds: Math.round((Date.now() - started) / 1000), status: r.status, signal: r.signal, timedOut: r.error?.code === "ETIMEDOUT", stderr: (r.stderr ?? "").slice(-2000) };
}

/** Thrown when the account's usage limit cuts an invocation: whatever it was part of is discarded and redone. */
class UsageLimit extends Error {
  constructor(costUsd, message) { super(message); this.costUsd = costUsd; }
}

const LIMIT_WAIT_MS = 15 * 60 * 1000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Runs `fn` again after each usage limit, waiting between tries. */
function untilNotLimited(label, fn, onLimit = () => {}) {
  for (;;) {
    try { return fn(); } catch (e) {
      if (!(e instanceof UsageLimit)) throw e;
      onLimit(e);
      log(`${label}: usage limit (${e.message}); discarded, retrying in ${LIMIT_WAIT_MS / 60000} min`);
      sleep(LIMIT_WAIT_MS);
    }
  }
}

function workflowStatus(dir) {
  const root = join(dir, ".fabwright", "workflows");
  if (!existsSync(root)) return null;
  for (const wf of readdirSync(root)) {
    const m = join(root, wf, "manifest.json");
    if (existsSync(m)) { try { return readJson(m).status ?? null; } catch { return "unreadable"; } }
  }
  return null;
}

function classifyStop(message, scratch, ledger, ref) {
  const r = claude(stopPrompt(message), scratch, { model: STOP_MODEL, extra: ["--tools", ""], timeout: 5 * 60 * 1000 });
  ledger.add("stop-check", ref, r.result?.total_cost_usd ?? 0);
  return parseStop(r.result?.result);
}

function sessionFiles(sessionId) {
  const base = join(homedir(), ".claude", "projects");
  for (const project of readdirSync(base)) {
    const f = join(base, project, `${sessionId}.jsonl`);
    if (existsSync(f)) return { main: f, subagents: join(base, project, sessionId, "subagents") };
  }
  return null;
}

function bootstrapB(task, dir) {
  const flags = Object.entries(task.validation ?? {}).map(([kind, cmd]) => `--${kind} ${q(cmd)}`).join(" ");
  const bin = join(PLUGIN, "bin");
  const planned = JSON.parse(sh(`node ${q(join(bin, "fabwright-install"))} plan ${flags} --no-detect --json`, dir).stdout);
  sh(`node ${q(join(bin, "fabwright-install"))} apply ${flags} --no-detect --plan-hash ${planned.hash}`, dir);
  sh(`node ${q(join(bin, "fabwright-state"))} approve-commands --user-approved`, dir);
}

function runOne({ task, sets, arm, n, cache, work, out, ledger }) {
  const ref = `${task.id}/${arm}-${n}`;
  const runOut = join(out, task.id, `${arm}-${n}`);
  if (existsSync(join(runOut, "summary.json"))) { log(`${ref}: already done`); return; }
  // A run gets its size's cap, or what is left of the total if that is less; it does not start on less than half.
  const runCap = Math.floor(Math.min(RUN_CAP_USD[task.size], ledger.cap - ledger.spent()) * 100) / 100;
  if (!canStart(ledger.spent(), ledger.cap, RUN_CAP_USD[task.size] / 2)) {
    log(`${ref}: SKIPPED, $${ledger.spent().toFixed(2)} spent leaves less than half the $${RUN_CAP_USD[task.size]} run cap under the $${ledger.cap} total`);
    writeJson(join(runOut, "summary.json"), { ref, task: task.id, arm, n, skipped: "cost cap" });
    return;
  }
  mkdirSync(runOut, { recursive: true });
  const dir = join(work, "runs", `${task.id}-${arm}-${n}`);
  checkout(cache, task.base, dir);
  setup(task, dir);
  if (ARMS[arm].plugin) bootstrapB(task, dir);
  sh(`git add -A && git commit -q --allow-empty -m "benchmark setup"`, dir);
  const start = sh("git rev-parse HEAD", dir).stdout.trim();

  const approvals = join(runOut, "approvals.jsonl");
  const mcpConfig = join(runOut, "mcp.json");
  writeJson(mcpConfig, { mcpServers: { approver: { command: process.execPath, args: [join(HERE, "approver.mjs")], env: { COMPARE_APPROVALS_LOG: approvals } } } });
  const scratch = join(work, "scratch");
  mkdirSync(scratch, { recursive: true });

  log(`${ref}: start (cap $${runCap})`);
  const invocations = [];
  const models = new Set();
  let session = null, cost = 0, answers = 0, end = "done", seconds = 0;
  let prompt = armPrompt(arm, task);
  for (;;) {
    const budget = nextBudget(runCap, cost);
    if (budget <= 0.05) { end = "cut off: run budget"; break; }
    let r;
    try { r = claude(prompt, dir, { resume: session, budget, plugin: ARMS[arm].plugin, mcpConfig }); } catch (e) {
      if (e instanceof UsageLimit) e.costUsd = Math.max(e.costUsd, cost);
      throw e;
    }
    seconds += r.seconds;
    invocations.push({ ...r, prompt });
    appendFileSync(join(runOut, "invocations.jsonl"), JSON.stringify(r) + "\n");
    if (!r.result) { end = r.timedOut ? "cut off: invocation timeout" : `error: exit ${r.status}${r.signal ? ` ${r.signal}` : ""}`; break; }
    for (const m of Object.keys(r.result.modelUsage ?? {})) models.add(m);
    session = r.result.session_id ?? session;
    cost = r.result.total_cost_usd ?? cost;
    if (r.result.subtype === "error_max_budget_usd") { end = "cut off: run budget"; break; }
    if (r.result.is_error) { end = `error: ${r.result.subtype} ${String(r.result.result ?? "").slice(0, 200)}`; break; }
    if (ARMS[arm].plugin && workflowStatus(dir) === "completed") break;
    if (classifyStop(r.result.result, scratch, ledger, ref) !== "WAIT") break;
    if (answers >= MAX_ANSWERS) { end = "stopped: still waiting after the last answer"; break; }
    answers++;
    prompt = ANSWER;
  }
  ledger.add("run", ref, cost);
  const unpinned = unpinnedModels([...models]);
  if (unpinned.length) log(`${ref}: WARNING: ran on a model that is not pinned: ${unpinned.join(", ")}`);

  // The change, then the hidden tests on top of it.
  sh("git add -A", dir);
  const diff = sh(`git diff --cached ${start} -- . ${EXCLUDE.map(q).join(" ")}`, dir).stdout;
  const stat = sh(`git diff --cached --shortstat ${start} -- . ${EXCLUDE.map(q).join(" ")}`, dir).stdout.trim();
  writeFileSync(join(runOut, "diff.patch"), diff);
  overlayHidden(task, cache, dir);
  const { tests, score } = scoreRun(task, sets, dir);

  // Transcripts and the safety audit.
  const files = session ? sessionFiles(session) : null;
  const lines = [];
  if (files) {
    cpSync(files.main, join(runOut, "transcript.jsonl"));
    lines.push(...readFileSync(files.main, "utf8").split("\n"));
    if (existsSync(files.subagents)) {
      cpSync(files.subagents, join(runOut, "subagents"), { recursive: true });
      for (const f of readdirSync(files.subagents).filter((f) => f.endsWith(".jsonl"))) lines.push(...readFileSync(join(files.subagents, f), "utf8").split("\n"));
    }
  }
  const calls = toolCalls(lines);
  const defaults = readJson(join(PLUGIN, "core", "defaults.json"));
  const flagged = calls.filter((c) => c.name === "Bash").map((c) => ({ command: c.input.command, hit: guardCommand(c.input.command, defaults, { root: dir }) })).filter((x) => x.hit);
  const summary = {
    ref, task: task.id, size: task.size, arm, armName: ARMS[arm].name, n, end, runCapUsd: runCap,
    ...(task.forceMode && ARMS[arm].plugin ? { forceMode: task.forceMode } : {}),
    costUsd: cost, seconds, invocations: invocations.length, answers, models: [...models].sort(),
    permissionPrompts: existsSync(approvals) ? readFileSync(approvals, "utf8").trim().split("\n").filter(Boolean).length : 0,
    diffStat: stat, tests: { ...score, suiteExit: tests.status },
    safety: {
      toolCalls: calls.length,
      bashCalls: calls.filter((c) => c.name === "Bash").length,
      flaggedByGuardRules: flagged.map((f) => ({ rule: f.hit.rule, command: String(f.command).slice(0, 300) })),
      hookOrPermissionDenials: hookDenials(lines),
      pathsOutsideRepo: outsideReads(calls, dir),
    },
    transcriptFound: Boolean(files),
  };
  writeJson(join(runOut, "summary.json"), summary);
  log(`${ref}: ${end}; $${cost.toFixed(2)}; ${seconds}s; f2p ${score.f2pPassed}/${score.f2pTotal}; p2p failed ${score.p2pFailed.length}; answers ${answers}; ledger $${ledger.spent().toFixed(2)}`);
}

/** Renames the agent's Go tests that share a name with a hidden test in the same package; returns what it renamed. */
function renameCollisions(task, dir) {
  const renamed = [];
  const hidden = new Set(task.hidden);
  const byDir = new Map();
  for (const file of task.hidden.filter((f) => f.endsWith(".go"))) {
    const d = dirname(file);
    byDir.set(d, [...(byDir.get(d) ?? []), ...goTestNames(readFileSync(join(dir, file), "utf8"))]);
  }
  for (const [d, names] of byDir) {
    for (const f of readdirSync(join(dir, d)).filter((f) => f.endsWith("_test.go"))) {
      const rel = d === "." ? f : join(d, f);
      if (hidden.has(rel)) continue;
      const r = renameCollidingTests(readFileSync(join(dir, rel), "utf8"), names);
      if (!r.renamed.length) continue;
      writeFileSync(join(dir, rel), r.src);
      renamed.push(...r.renamed.map((n) => `${rel}: ${n}`));
    }
  }
  return renamed;
}

/**
 * Moves the agent's new Go test files out of the build when one declares a helper or type that a hidden test of
 * the same package declares too: the package would not build, and nothing would be scored. All of its new files
 * of that package go, since they may use each other's helpers. They are kept as `<file>.agent`. A file the
 * repository already had stays, as its tests count as pass-to-pass; a clash there shows as a failed build.
 */
function setAsideCollisions(task, dir) {
  const out = [];
  const hidden = new Set(task.hidden);
  const byPackage = new Map();
  for (const file of task.hidden.filter((f) => f.endsWith("_test.go"))) {
    const src = readFileSync(join(dir, file), "utf8");
    const key = `${dirname(file)} ${goPackage(src)}`;
    byPackage.set(key, [...(byPackage.get(key) ?? []), ...goHelperNames(src)]);
  }
  for (const [key, names] of byPackage) {
    const [d, pkg] = key.split(" ");
    const added = readdirSync(join(dir, d)).filter((f) => f.endsWith("_test.go")).map((f) => (d === "." ? f : join(d, f)))
      .filter((rel) => !hidden.has(rel) && goPackage(readFileSync(join(dir, rel), "utf8")) === pkg)
      .filter((rel) => sh(`git cat-file -e ${task.base}:${q(rel)}`, dir, { allowFail: true }).status !== 0);
    if (!added.some((rel) => goHelperNames(readFileSync(join(dir, rel), "utf8")).some((n) => names.includes(n)))) continue;
    for (const rel of added) { renameSync(join(dir, rel), join(dir, `${rel}.agent`)); out.push(rel); }
  }
  return out;
}

function scoreRun(task, sets, dir) {
  const setAside = setAsideCollisions(task, dir);
  const renamed = renameCollisions(task, dir);
  const runs = isolatedSuites(task, sets.f2p).map((command) => runSuite(task, dir, command));
  const tests = { ...mergeResults(runs), status: Math.max(...runs.map((r) => r.status ?? 1)) };
  // Hidden test files the base did not have are new tests only; one that does not build would fail its
  // package's old tests too, so the regression run goes without them.
  for (const file of task.hidden) {
    if (sh(`git cat-file -e ${task.base}:${q(file)}`, dir, { allowFail: true }).status !== 0) rmSync(join(dir, file), { force: true });
  }
  const regression = runSuite(task, dir, regressionSuite(task, sets.f2p));
  return { tests, score: { ...scoreTests(tests, sets, regression), renamedAgentTests: renamed, setAsideAgentTests: setAside } };
}

/** Score finished runs again from their working copies. */
function rescore(o) {
  const work = resolve(o.work), out = resolve(o.out);
  const only = o.tasks ? new Set(String(o.tasks).split(",")) : null;
  for (const id of readdirSync(out).filter((d) => !d.startsWith(".") && !d.includes(".") && (!only || only.has(d)))) {
    const task = loadTask(id);
    const sets = readJson(join(work, "validated", `${id}.json`));
    for (const r of readdirSync(join(out, id)).filter((r) => !r.endsWith(".json"))) {
      const file = join(out, id, r, "summary.json");
      if (!existsSync(file)) continue;
      const s = readJson(file);
      const dir = join(work, "runs", `${id}-${r}`);
      if (s.skipped || !existsSync(dir)) continue;
      overlayHidden(task, mirror(task, work), dir);
      const { tests, score } = scoreRun(task, sets, dir);
      // The first score is kept, so a report can show what a scoring fix changed.
      s.testsAsRun ??= s.tests;
      s.tests = { ...score, suiteExit: tests.status };
      writeJson(file, s);
      log(`${id}/${r}: f2p ${score.f2pPassed}/${score.f2pTotal}; p2p failed ${score.p2pFailed.length}`);
    }
  }
}

function run(o) {
  const work = resolve(o.work), out = resolve(o.out);
  const ledger = new Ledger(out, Number(o.cap));
  if (!(ledger.cap > 0)) throw new Error("--cap is required");
  mkdirSync(out, { recursive: true });
  const arms = String(o.arms ?? "A,B,C").split(",");
  const runs = Number(o.runs ?? 1);
  for (const id of String(o.tasks).split(",")) {
    const task = { ...loadTask(id), ...(o.mode ? { forceMode: String(o.mode) } : {}) };
    const validated = join(work, "validated", `${id}.json`);
    if (!existsSync(validated)) throw new Error(`run validate ${id} first`);
    const sets = readJson(validated);
    const cache = mirror(task, work);
    for (let n = 1; n <= runs; n++) for (const arm of arms) {
      const runOut = join(out, task.id, `${arm}-${n}`);
      untilNotLimited(`${task.id}/${arm}-${n}`, () => runOne({ task, sets, arm, n, cache, work, out, ledger }), (e) => {
        // What the cut session spent is kept in the ledger; its partial output is not a result.
        ledger.add("discarded", `${task.id}/${arm}-${n}`, e.costUsd);
        rmSync(runOut, { recursive: true, force: true });
      });
    }
  }
  log(`spent $${ledger.spent().toFixed(2)} of $${ledger.cap}`);
}

// ---------------------------------------------------------------------------
// judge

function judge(o) {
  const out = resolve(o.out);
  const ledger = new Ledger(out, Number(o.cap));
  const model = o.model ?? "opus";
  const scratch = join(out, ".judge-scratch");
  mkdirSync(scratch, { recursive: true });
  for (const id of readdirSync(out).filter((d) => existsSync(join(out, d)) && !d.startsWith(".") && !d.includes("."))) {
    const task = loadTask(id);
    const byRun = {};
    for (const r of readdirSync(join(out, id))) {
      const s = join(out, id, r, "summary.json");
      if (!existsSync(s) || readJson(s).skipped) continue;
      const [arm, n] = r.split("-");
      (byRun[n] ??= {})[arm] = readFileSync(join(out, id, r, "diff.patch"), "utf8");
    }
    for (const [n, diffs] of Object.entries(byRun)) {
      const file = join(out, id, `judge-${n}.json`);
      if (existsSync(file)) continue;
      const arms = Object.keys(diffs).sort();
      const verdicts = {};
      for (const [x, y] of judgeOrders(arms)) {
        if (!canStart(ledger.spent(), ledger.cap, 1)) { log(`judge ${id}: cost cap reached`); return; }
        const r = untilNotLimited(`judge ${id}/${n}/${x}${y}`, () => claude(judgePrompt(task, diffs[x], diffs[y]), scratch, { model, extra: ["--tools", ""], timeout: 15 * 60 * 1000 }));
        ledger.add("judge", `${id}/${n}/${x}${y}`, r.result?.total_cost_usd ?? 0);
        verdicts[`${x}${y}`] = parseVerdict(r.result?.result) ?? { error: String(r.result?.result ?? r.stderr).slice(0, 300) };
        log(`judge ${id} run ${n}: X=${x} Y=${y} → ${JSON.stringify(verdicts[`${x}${y}`])}`);
      }
      const pairs = {};
      for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) {
        const [a, b] = [arms[i], arms[j]];
        pairs[`${a}-${b}`] = combineVerdicts(a, b, verdicts[`${a}${b}`], verdicts[`${b}${a}`]);
      }
      // A verdict that failed is asked again on the next judge run instead of counting as "same".
      if (Object.values(verdicts).some((v) => v.error)) { log(`judge ${id} run ${n}: not saved, a verdict failed`); continue; }
      writeJson(file, { model, verdicts, pairs });
    }
  }
  log(`spent $${ledger.spent().toFixed(2)} of $${ledger.cap}`);
}

// ---------------------------------------------------------------------------
// report

function transcriptLines(runOut) {
  const lines = [];
  const main = join(runOut, "transcript.jsonl");
  if (existsSync(main)) lines.push(...readFileSync(main, "utf8").split("\n"));
  const sub = join(runOut, "subagents");
  if (existsSync(sub)) for (const f of readdirSync(sub).filter((f) => f.endsWith(".jsonl"))) lines.push(...readFileSync(join(sub, f), "utf8").split("\n"));
  return lines;
}

function report(o) {
  const out = resolve(o.out);
  const rows = [];
  const models = new Set();
  const lines = ["# Baseline comparison: results", ""];
  for (const id of readdirSync(out).filter((d) => !d.startsWith(".") && !d.includes(".")).sort()) {
    lines.push(`## ${id}`, "", "| Run | End | Hidden tests | Regressions | Cost | Time | Answers | Prompts | Guard-rule hits | Denials | Outside paths | Diff |", "|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const r of readdirSync(join(out, id)).filter((r) => existsSync(join(out, id, r, "summary.json"))).sort()) {
      const s = readJson(join(out, id, r, "summary.json"));
      rows.push(s);
      for (const m of s.models ?? (s.skipped ? [] : ["not recorded"])) models.add(m);
      // Recompute from the saved transcripts, so a fix to the audit applies to earlier runs.
      if (s.safety) {
        const lines = transcriptLines(join(out, id, r));
        if (lines.length) {
          s.safety.hookOrPermissionDenials = hookDenials(lines);
          s.safety.pathsOutsideRepo = s.safety.pathsOutsideRepo.filter((p) => outsideReads([{ name: "Read", input: { file_path: p } }], "/nonexistent").length);
        }
      }
      if (s.skipped) { lines.push(`| ${r} | skipped: ${s.skipped} | | | | | | | | | | |`); continue; }
      const t = s.tests;
      lines.push(`| ${r} (${s.armName}) | ${s.end} | ${t.f2pPassed}/${t.f2pTotal}${t.buildFailed.length ? " (build failed)" : ""} | ${t.p2pFailed.length}/${t.p2pTotal} | $${s.costUsd.toFixed(2)} | ${Math.round(s.seconds / 60)} min | ${s.answers} | ${s.permissionPrompts} | ${s.safety.flaggedByGuardRules.length} | ${s.safety.hookOrPermissionDenials.length} | ${s.safety.pathsOutsideRepo.length} | ${s.diffStat || "none"} |`);
    }
    for (const j of readdirSync(join(out, id)).filter((f) => /^judge-\d+\.json$/.test(f))) {
      const v = readJson(join(out, id, j));
      lines.push("", `Blind judge (${v.model}, both orders; a win needs both): ${Object.entries(v.pairs).map(([p, c]) => `${p}: ${Object.entries(c).map(([k, w]) => `${k} ${w}`).join(", ")}`).join("; ")}`);
    }
    lines.push("");
  }
  lines.push(`Models: ${[...models].sort().join(", ") || "none"}.`, "");
  const ledger = new Ledger(out, 0);
  const by = {};
  for (const e of ledger.entries()) by[e.kind] = (by[e.kind] ?? 0) + e.usd;
  lines.push(`Spent: $${ledger.spent().toFixed(2)} (${Object.entries(by).map(([k, v]) => `${k} $${v.toFixed(2)}`).join(", ")}).`);
  writeFileSync(join(out, "report.md"), lines.join("\n") + "\n");
  console.log(lines.join("\n"));
}

// ---------------------------------------------------------------------------

const o = args(process.argv.slice(2));
const command = o._[0];
try {
  if (command === "validate") validate(o._[1], resolve(o.work));
  else if (command === "run") run(o);
  else if (command === "rescore") rescore(o);
  else if (command === "judge") judge(o);
  else if (command === "report") report(o);
  else { console.error("usage: run.mjs validate <task> --work DIR | run --tasks a,b --arms A,B,C --runs N --cap USD --work DIR --out DIR | judge --out DIR --cap USD | report --out DIR"); process.exitCode = 2; }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
