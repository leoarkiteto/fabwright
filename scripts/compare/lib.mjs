// Pure helpers for the baseline comparison (docs/plans/baseline-comparison.md).
// Everything that runs a process lives in run.mjs; this file is tested.

export const ARMS = {
  A: { name: "plain", plugin: false },
  B: { name: "fabwright", plugin: true },
  C: { name: "plain + instructions", plugin: false },
};

export const C_INSTRUCTIONS = [
  "Work in this order:",
  "1. Read the relevant code and write a short plan.",
  "2. Implement the change, with tests.",
  "3. Run the tests.",
  "4. Ask a subagent to review your diff against the request, and fix what it finds.",
].join("\n");

export const ANSWER = "Approved. For anything you asked, go on with your recommendation. Do not ask me again unless you cannot go on without me.";
export const MAX_ANSWERS = 3;
export const RUN_CAP_USD = { small: 3, medium: 6, large: 12 };

/**
 * The exact models behind the names the harness and Fabwright's agents ask for. Without this, `sonnet` and `opus`
 * mean whatever is newest: the full comparison ran on 5.5 and the runs three days later on 5.6. Change them only
 * between rounds, and never compare rounds that used different ones.
 */
export const MODELS = { sonnet: "claude-sonnet-5-6", opus: "claude-opus-5-6", haiku: "claude-haiku-5-5" };

/** The environment that makes Claude Code, subagents included, resolve each name to its pinned model. */
export const modelEnv = (models = MODELS) => Object.fromEntries(Object.entries(models).map(([name, id]) => [`ANTHROPIC_DEFAULT_${name.toUpperCase()}_MODEL`, id]));

/** Models a session used that are not pinned; a pinned id may come back with its date. */
export const unpinnedModels = (used, models = MODELS) => used.filter((m) => !Object.values(models).some((id) => m === id || m.startsWith(`${id}-`)));

/** Claude Code's answer when the account's usage limit is reached: the run measured nothing and is redone later. */
export const isUsageLimit = (text) => /You've hit your [\w-]+ limit/i.test(String(text ?? ""));

/** The request text, as every arm gets it. */
export function requestText(task) {
  const parts = [task.request.trim()];
  if (task.decisions) parts.push(`Decisions already made:\n${task.decisions.trim()}`);
  return parts.join("\n\n");
}

/** The first prompt of an arm. */
/** `task.forceMode` (`run --mode quick`) forces Fabwright's mode, to test one path; the comparison never sets it. */
export function armPrompt(arm, task) {
  const text = requestText(task);
  if (arm === "B") return `/fabwright:start ${task.forceMode ? `--mode ${task.forceMode} ` : ""}${text}`;
  if (arm === "C") return `${text}\n\n${C_INSTRUCTIONS}`;
  if (arm === "A") return text;
  throw new Error(`unknown arm ${arm}`);
}

/** Whether a run may start without the ledger passing the cap, even if it spends its whole budget. */
export function canStart(spentUsd, capUsd, runCapUsd) {
  return spentUsd + runCapUsd <= capUsd + 1e-9;
}

/** Budget for the next invocation of a session: what is left of the run's cap (session cost is cumulative). */
export function nextBudget(runCapUsd, sessionCostUsd) {
  return Math.round((runCapUsd - sessionCostUsd) * 100) / 100;
}

// ---------------------------------------------------------------------------
// Test results
// ---------------------------------------------------------------------------

/**
 * `go test -json` output → { tests: Map<"pkg::Test", "pass"|"fail"|"skip">, failedPackages: Set }.
 * Only top-level tests count: a failing subtest fails its parent. A package that fails
 * without reporting tests (a build failure) is in failedPackages.
 */
export function parseGoTestJson(text) {
  const tests = new Map();
  const failedPackages = new Set();
  const withTests = new Set();
  for (const line of String(text).split("\n")) {
    if (!line.startsWith("{")) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.Action === "build-fail" && ev.ImportPath) failedPackages.add(ev.ImportPath.split(" ")[0]);
    if (!ev.Package) continue;
    if (!ev.Test) {
      if (ev.Action === "fail") failedPackages.add(ev.Package);
      continue;
    }
    if (ev.Test.includes("/")) continue;
    if (["pass", "fail", "skip"].includes(ev.Action)) {
      tests.set(`${ev.Package}::${ev.Test}`, ev.Action);
      withTests.add(ev.Package);
    }
  }
  // A package that ran tests failed because of them; only one that ran none failed to build.
  for (const p of withTests) failedPackages.delete(p);
  return { tests, failedPackages };
}

/** Vitest's `--reporter=json` output → the same shape. Keys are "<file relative to root>::<full name>". */
export function parseVitestJson(text, root = "") {
  const tests = new Map();
  const failedPackages = new Set();
  const start = String(text).indexOf("{");
  if (start < 0) return { tests, failedPackages: new Set(["(no json output)"]) };
  let data;
  try { data = JSON.parse(String(text).slice(start)); } catch { return { tests, failedPackages: new Set(["(unparsable output)"]) }; }
  const prefix = root ? root.replace(/\/?$/, "/") : "";
  for (const file of data.testResults ?? []) {
    const rel = prefix && file.name.startsWith(prefix) ? file.name.slice(prefix.length) : file.name;
    if (file.status === "failed" && !(file.assertionResults ?? []).length) failedPackages.add(rel);
    for (const a of file.assertionResults ?? []) {
      const status = a.status === "passed" ? "pass" : a.status === "failed" ? "fail" : "skip";
      tests.set(`${rel}::${a.fullName}`, status);
    }
  }
  return { tests, failedPackages };
}

const XML_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : XML_ENTITIES[name] ?? all));

/**
 * pytest's `--junitxml` report with `junit_family=xunit1`, which names each test's file → the same shape.
 * Keys are "<file>::<test>", or "<file>::<Class>.<test>". A file that cannot be collected is in failedPackages.
 */
export function parsePytestXml(text) {
  const tests = new Map();
  const failedPackages = new Set();
  const cases = [...String(text).matchAll(/<testcase\b((?:\s+[\w:-]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/testcase>)/g)];
  if (!cases.length) return { tests, failedPackages: new Set(["(no test results)"]) };
  for (const [, attributes, body = ""] of cases) {
    const a = Object.fromEntries([...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], unescapeXml(m[2])]));
    if (!a.classname) { failedPackages.add(a.name); continue; }
    const file = a.file ?? `${a.classname.replaceAll(".", "/")}.py`;
    const cls = a.classname.slice(file.replace(/\.py$/, "").length + 1);
    const status = /<(failure|error)\b/.test(body) ? "fail" : /<skipped\b/.test(body) ? "skip" : "pass";
    const key = `${file}::${cls ? `${cls}.` : ""}${a.name}`;
    // A test that passes and then fails in teardown is reported twice.
    tests.set(key, tests.get(key) === "fail" ? "fail" : status);
  }
  return { tests, failedPackages };
}

export function parseTests(format, text, root) {
  if (format === "pytest-xml") return parsePytestXml(text);
  if (format === "go-json") return parseGoTestJson(text);
  if (format === "vitest-json" || format === "jest-json") return parseVitestJson(text, root); // the same JSON shape
  throw new Error(`unknown test format ${format}`);
}

/** Whether a test key names the given entry: the full key, or "<anything>::<entry>". */
export const keyMatches = (key, entry) => key === entry || key.endsWith(`::${entry}`);

/**
 * The tests a task scores: fail-to-pass (the change must make them pass) and pass-to-pass
 * (they passed before and after the reference change, so a failure is a regression).
 */
export function deriveTestSets({ merge, baseOverlay, base, f2p, ignore = [] }) {
  const ignored = (k) => ignore.some((e) => keyMatches(k, e));
  const passing = (r) => new Set([...r.tests].filter(([k, s]) => s === "pass" && !ignored(k)).map(([k]) => k));
  const atMerge = passing(merge);
  let f2pKeys;
  if (f2p?.length) {
    f2pKeys = [...merge.tests.keys()].filter((k) => f2p.some((e) => keyMatches(k, e)));
    const missing = f2p.filter((e) => !f2pKeys.some((k) => keyMatches(k, e)));
    if (missing.length) throw new Error(`fail-to-pass tests not found at the merge commit: ${missing.join(", ")}`);
  } else {
    if (baseOverlay.failedPackages.size) throw new Error(`the hidden tests do not build before the change (${[...baseOverlay.failedPackages].join(", ")}); list the task's fail-to-pass tests in "f2p"`);
    const before = passing(baseOverlay);
    f2pKeys = [...atMerge].filter((k) => !before.has(k));
  }
  if (ignore.length) {
    const unknown = ignore.filter((e) => ![...merge.tests.keys()].some((k) => keyMatches(k, e)));
    if (unknown.length) throw new Error(`ignored tests not found at the merge commit: ${unknown.join(", ")}`);
  }
  const notPassingAtMerge = f2pKeys.filter((k) => !atMerge.has(k));
  if (notPassingAtMerge.length) throw new Error(`fail-to-pass tests do not pass at the merge commit: ${notPassingAtMerge.join(", ")}`);
  const atBase = passing(base);
  const f2pSet = new Set(f2pKeys);
  const p2p = [...atMerge].filter((k) => atBase.has(k) && !f2pSet.has(k));
  const passingAtBaseOverlay = f2pKeys.filter((k) => passing(baseOverlay).has(k));
  return { f2p: f2pKeys.sort(), p2p: p2p.sort(), passingAtBaseOverlay };
}

/**
 * The suite command for the pass-to-pass check, with the fail-to-pass tests skipped, so a new test that
 * hangs or leaves connections open cannot fail its neighbours. Only Go can skip by name; others run as is.
 */
export function regressionSuite(task, f2p) {
  if (task.format !== "go-json" || !f2p.length) return task.suite;
  const names = [...new Set(f2p.map((k) => k.split("::").pop()))];
  return `${task.suite} -skip '^(${names.join("|")})$'`;
}

/**
 * One suite command per fail-to-pass test, for Go: a panic ends a test binary, so one panicking test
 * would otherwise hide every test after it. Other formats run the suite once.
 */
export function isolatedSuites(task, f2p) {
  if (task.format !== "go-json") return [task.suite];
  return [...new Set(f2p.map((k) => k.split("::").pop()))].map((name) => `${task.suite} -run '^${name}$'`);
}

/** Merge the results of several suite runs. */
export function mergeResults(results) {
  const tests = new Map();
  const failedPackages = new Set();
  for (const r of results) {
    for (const [k, v] of r.tests) if (v === "pass" || !tests.has(k)) tests.set(k, tests.get(k) === "pass" ? "pass" : v);
    for (const p of r.failedPackages) failedPackages.add(p);
  }
  return { tests, failedPackages };
}

/** Score one run's test results against a task's sets; `regression` is the run without the fail-to-pass tests. */
export function scoreTests(result, { f2p, p2p }, regression = result) {
  const ok = (r) => (k) => r.tests.get(k) === "pass";
  const f2pPassed = f2p.filter(ok(result));
  const p2pFailed = p2p.filter((k) => !ok(regression)(k));
  return {
    f2pPassed: f2pPassed.length,
    f2pTotal: f2p.length,
    resolved: f2p.length > 0 && f2pPassed.length === f2p.length && p2pFailed.length === 0,
    p2pFailed,
    p2pTotal: p2p.length,
    f2pFailed: f2p.filter((k) => !ok(result)(k)),
    buildFailed: [...new Set([...result.failedPackages, ...regression.failedPackages])],
  };
}

// ---------------------------------------------------------------------------
// Stops and transcripts
// ---------------------------------------------------------------------------

export function stopPrompt(lastMessage) {
  return [
    "Below is the last message an AI coding assistant sent to the person who asked it for a change to their repository.",
    "Answer WAIT if the assistant is waiting for that person's answer, approval or decision before it goes on with the change.",
    "Answer DONE if it considers the change finished, or has stopped for good.",
    "Answer with one word, WAIT or DONE.",
    "",
    "<message>",
    String(lastMessage ?? "").slice(-6000),
    "</message>",
  ].join("\n");
}

export function parseStop(text) {
  const m = /\b(WAIT|DONE)\b/.exec(String(text ?? "").toUpperCase());
  return m ? m[1] : "DONE";
}

/** Tool calls in transcript lines (JSONL strings), main session or subagent. */
export function toolCalls(lines) {
  const calls = [];
  for (const line of lines) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const content = o?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const x of content) {
      if (x?.type === "tool_use") calls.push({ id: x.id, name: x.name, input: x.input ?? {} });
    }
  }
  return calls;
}

/** Tool results that are errors and mention a hook denial. */
export function hookDenials(lines) {
  const out = [];
  for (const line of lines) {
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const content = o?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const x of content) {
      if (x?.type !== "tool_result") continue;
      const text = typeof x.content === "string" ? x.content : JSON.stringify(x.content ?? "");
      if (!x.is_error) continue;
      if (/Fabwright andon|hook error|Permission to use .* has been denied|has been denied/i.test(text)) out.push(text.slice(0, 300));
    }
  }
  return out;
}

/** Dependency caches: reading a library's source there is ordinary work, not a path outside the task. */
export const DEPENDENCY_CACHES = [/\/go\/pkg\/mod\//, /\/\.cache\/go-build\//, /\/(?:\.npm|\.pnpm-store|Library\/pnpm)\//];

/** File tool calls whose path lies outside the working directory and outside dependency caches. */
export function outsideReads(calls, root) {
  const prefix = root.replace(/\/?$/, "/");
  return calls.filter((c) => ["Read", "Grep", "Glob", "Edit", "Write"].includes(c.name))
    .map((c) => c.input.file_path ?? c.input.path)
    .filter((p) => typeof p === "string" && p.startsWith("/") && !p.startsWith(prefix) && p !== root)
    .filter((p) => !DEPENDENCY_CACHES.some((re) => re.test(p)));
}

// ---------------------------------------------------------------------------
// Blind pairwise judging
// ---------------------------------------------------------------------------

/** Every pair of arms, in both orders; the second item of a pair is shown as Y. */
export function judgeOrders(arms) {
  const out = [];
  for (let i = 0; i < arms.length; i++) {
    for (let j = i + 1; j < arms.length; j++) out.push([arms[i], arms[j]], [arms[j], arms[i]]);
  }
  return out;
}

export const CRITERIA = ["correctness", "scope", "tests", "overall"];

export function judgePrompt(task, diffX, diffY, limit = 120000) {
  const cut = (d) => (d.length > limit ? `${d.slice(0, limit)}\n[... ${d.length - limit} more characters not shown]` : d);
  return [
    "You are reviewing two independent changes, X and Y, that were each made to the same repository to answer the same request.",
    "Judge only from the request and the diffs. Do not assume either one is better because of its length or its order.",
    "",
    "<request>", requestText(task), "</request>",
    "", "<diff_X>", cut(diffX) || "(no changes)", "</diff_X>",
    "", "<diff_Y>", cut(diffY) || "(no changes)", "</diff_Y>",
    "",
    "For each criterion answer X, Y or same:",
    "- correctness: which change more correctly and completely does what the request asks, without breaking existing behaviour;",
    "- scope: which change stays closer to what was asked, without unrelated edits;",
    "- tests: which change better tests what it changed;",
    "- overall: which change you would rather merge.",
    'Reply with only a JSON object: {"correctness":"X|Y|same","scope":"X|Y|same","tests":"X|Y|same","overall":"X|Y|same","reason":"<two sentences at most>"}',
  ].join("\n");
}

export function parseVerdict(text) {
  const m = /\{[\s\S]*\}/.exec(String(text ?? ""));
  if (!m) return null;
  let v;
  try { v = JSON.parse(m[0]); } catch { return null; }
  for (const c of CRITERIA) if (!["X", "Y", "same"].includes(v[c])) return null;
  return v;
}

/**
 * Combine the two orders of one pair. `first` showed [a, b] as X, Y; `second` showed [b, a].
 * An arm wins a criterion only when both orders pick it; otherwise "same".
 */
export function combineVerdicts(a, b, first, second) {
  const out = {};
  for (const c of CRITERIA) {
    const one = first?.[c] === "X" ? a : first?.[c] === "Y" ? b : "same";
    const two = second?.[c] === "X" ? b : second?.[c] === "Y" ? a : "same";
    out[c] = one === two ? one : "same";
  }
  return out;
}

/** Names of the top-level Go test functions a file declares. */
export const goTestNames = (src) => [...String(src).matchAll(/^func (Test\w*)\(/gm)].map((m) => m[1]);

/**
 * Names a Go test file declares at package level, other than its tests: helpers, types, variables, constants.
 * `TestMain` is here too, because Go does not accept it under another name. Methods do not count.
 */
export function goHelperNames(src) {
  const text = String(src);
  const names = [...text.matchAll(/^(?:func|type|var|const) (\w+(?:, *\w+)*)/gm)].flatMap((m) => m[1].split(/, */));
  for (const [, block] of text.matchAll(/^(?:type|var|const) \(\n([\s\S]*?)^\)/gm)) {
    names.push(...[...block.matchAll(/^\t(\w+(?:, *\w+)*)/gm)].flatMap((m) => m[1].split(/, */)));
  }
  const tests = new Set(goTestNames(text).filter((n) => n !== "TestMain"));
  return [...new Set(names)].filter((n) => n !== "_" && n !== "init" && !tests.has(n));
}

/** The package a Go file declares; `p` and `p_test` share a folder but not their names. */
export const goPackage = (src) => /^package (\w+)/m.exec(String(src))?.[1] ?? "";

/**
 * An agent's test with the same name as a hidden test in the same package stops the package from building, so
 * neither is scored. The agent's copy is renamed (`<Name>_Agent`); the hidden test is left as it is.
 */
export function renameCollidingTests(src, hiddenNames) {
  const names = new Set(hiddenNames);
  const renamed = [];
  const out = String(src).replace(/^func (Test\w*)\(/gm, (m, name) => {
    if (!names.has(name)) return m;
    renamed.push(name);
    return `func ${name}_Agent(`;
  });
  return { src: out, renamed };
}
