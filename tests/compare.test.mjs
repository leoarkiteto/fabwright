import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import {
  armPrompt, canStart, combineVerdicts, deriveTestSets, goHelperNames, goPackage, goTestNames, hookDenials, MODELS, modelEnv, unpinnedModels, isUsageLimit, renameCollidingTests, judgeOrders, nextBudget, outsideReads,
  isolatedSuites, mergeResults, parseGoTestJson, parsePytestXml, parseStop, parseVerdict, parseVitestJson, regressionSuite, scoreTests, toolCalls,
} from "../scripts/compare/lib.mjs";

const go = (...events) => events.map((e) => JSON.stringify(e)).join("\n");
const res = (entries, failed = []) => ({ tests: new Map(entries), failedPackages: new Set(failed) });

test("go test -json: top-level tests count, subtests do not, and only a test-less failure is a build failure", () => {
  const r = parseGoTestJson(go(
    { Action: "run", Package: "p", Test: "TestA" },
    { Action: "fail", Package: "p", Test: "TestA/sub" },
    { Action: "fail", Package: "p", Test: "TestA" },
    { Action: "pass", Package: "p", Test: "TestB" },
    { Action: "fail", Package: "p" },
    { Action: "fail", Package: "q" },
  ) + "\nnot json");
  assert.deepEqual([...r.tests], [["p::TestA", "fail"], ["p::TestB", "pass"]]);
  assert.deepEqual([...r.failedPackages], ["q"]);
});

test("pytest results: file and class in the key, entities decoded, a file that cannot be collected is not a test", () => {
  const r = parsePytestXml(`<?xml version="1.0"?><testsuites><testsuite name="pytest">
    <testcase classname="tests.test_a" name="test_x[a&lt;b &amp;&#10;&quot;c&quot; &gt; d]" file="tests/test_a.py" line="1" time="0.1" />
    <testcase classname="tests.test_a.TestThing" name="test_y" file="tests/test_a.py" time="0.1"><failure message="1 &lt; 2">boom</failure></testcase>
    <testcase classname="tests.test_a" name="test_z" file="tests/test_a.py" time="0.1"><skipped message="no" /></testcase>
    <testcase classname="tests.test_a" name="test_t" file="tests/test_a.py" time="0.1" /><testcase classname="tests.test_a" name="test_t" file="tests/test_a.py" time="0.1"><error message="teardown">x</error></testcase>
    <testcase classname="" name="tests.test_b" time="0.0"><error message="collection failure">ImportError</error></testcase>
  </testsuite></testsuites>`);
  assert.deepEqual(Object.fromEntries(r.tests), {
    'tests/test_a.py::test_x[a<b &\n"c" > d]': "pass", "tests/test_a.py::TestThing.test_y": "fail", "tests/test_a.py::test_z": "skip", "tests/test_a.py::test_t": "fail",
  });
  assert.deepEqual([...r.failedPackages], ["tests.test_b"]);
  assert.equal(parsePytestXml("").failedPackages.size, 1, "no report is not a clean run");
});

test("vitest json: keys are relative to the root", () => {
  const r = parseVitestJson("noise " + JSON.stringify({ testResults: [
    { name: "/w/src/a.test.ts", status: "failed", assertionResults: [{ fullName: "x y", status: "passed" }, { fullName: "z", status: "failed" }] },
    { name: "/w/src/b.test.ts", status: "failed", assertionResults: [] },
  ] }), "/w");
  assert.deepEqual([...r.tests], [["src/a.test.ts::x y", "pass"], ["src/a.test.ts::z", "fail"]]);
  assert.deepEqual([...r.failedPackages], ["src/b.test.ts"]);
});

test("test sets: fail-to-pass found empirically, ignored tests left out of both sets", () => {
  const merge = res([["p::A", "pass"], ["p::B", "pass"], ["p::New", "pass"], ["p::Extra", "pass"]]);
  const base = res([["p::A", "pass"], ["p::B", "pass"]]);
  const baseOverlay = res([["p::A", "pass"], ["p::B", "pass"], ["p::New", "fail"], ["p::Extra", "fail"]]);
  const sets = deriveTestSets({ merge, base, baseOverlay, ignore: ["Extra"] });
  assert.deepEqual(sets.f2p, ["p::New"]);
  assert.deepEqual(sets.p2p, ["p::A", "p::B"]);
});

test("test sets: a build failure before the change needs an explicit list", () => {
  const merge = res([["p::A", "pass"], ["p::New", "pass"]]);
  const base = res([["p::A", "pass"]]);
  const baseOverlay = res([], ["p"]);
  assert.throws(() => deriveTestSets({ merge, base, baseOverlay }), /f2p/);
  assert.deepEqual(deriveTestSets({ merge, base, baseOverlay, f2p: ["New"] }).f2p, ["p::New"]);
  assert.throws(() => deriveTestSets({ merge, base, baseOverlay, f2p: ["Missing"] }), /not found/);
});

test("scoring: resolved needs every fail-to-pass test and no regression", () => {
  const sets = { f2p: ["p::N1", "p::N2"], p2p: ["p::A"] };
  assert.equal(scoreTests(res([["p::N1", "pass"], ["p::N2", "pass"], ["p::A", "pass"]]), sets).resolved, true);
  const partial = scoreTests(res([["p::N1", "pass"], ["p::A", "fail"]]), sets);
  assert.equal(partial.f2pPassed, 1);
  assert.deepEqual(partial.p2pFailed, ["p::A"]);
  assert.equal(partial.resolved, false);
});

test("regressions: Go runs without the fail-to-pass tests; a separate run decides regressions", () => {
  const go = { format: "go-json", suite: "go test -json ./a ." };
  assert.equal(regressionSuite(go, ["x/a::TestNew", "x::TestNew", "x::TestOther"]), "go test -json ./a . -skip '^(TestNew|TestOther)$'");
  assert.equal(regressionSuite({ format: "vitest-json", suite: "v" }, ["f::t"]), "v");
  const full = res([["p::N", "fail"], ["p::A", "fail"]]);
  const without = res([["p::A", "pass"]]);
  const score = scoreTests(full, { f2p: ["p::N"], p2p: ["p::A"] }, without);
  assert.deepEqual(score.p2pFailed, []);
  assert.deepEqual(score.f2pFailed, ["p::N"]);
});

test("isolation: each Go fail-to-pass test in its own run, results merged", () => {
  assert.deepEqual(isolatedSuites({ format: "go-json", suite: "go test ." }, ["m::TestA", "m::TestB"]), ["go test . -run '^TestA$'", "go test . -run '^TestB$'"]);
  assert.deepEqual(isolatedSuites({ format: "vitest-json", suite: "v" }, ["f::a"]), ["v"]);
  const merged = mergeResults([res([["m::TestA", "pass"], ["m::TestB", "fail"]]), res([["m::TestB", "pass"]], ["x"])]);
  assert.deepEqual([...merged.tests], [["m::TestA", "pass"], ["m::TestB", "pass"]]);
  assert.deepEqual([...merged.failedPackages], ["x"]);
});

test("prompts: every arm gets the same request; B through Fabwright, C with fixed instructions", () => {
  const task = { request: "Fix it.", decisions: "- use X" };
  assert.equal(armPrompt("A", task), "Fix it.\n\nDecisions already made:\n- use X");
  assert.ok(armPrompt("B", task).startsWith("/fabwright:start Fix it."));
  assert.ok(armPrompt("B", { ...task, forceMode: "quick" }).startsWith("/fabwright:start --mode quick Fix it."));
  assert.equal(armPrompt("A", { ...task, forceMode: "quick" }), armPrompt("A", task), "only Fabwright has modes");
  assert.ok(armPrompt("C", task).startsWith(armPrompt("A", task)) && armPrompt("C", task).includes("subagent"));
  assert.throws(() => armPrompt("D", task));
});

test("cost: a run starts only if its whole budget fits; a resume gets what is left", () => {
  assert.equal(canStart(20, 30, 10), true);
  assert.equal(canStart(20.01, 30, 10), false);
  assert.equal(nextBudget(6, 2.345), 3.66);
});

test("stops: WAIT or DONE, defaulting to DONE", () => {
  assert.equal(parseStop("wait"), "WAIT");
  assert.equal(parseStop("DONE."), "DONE");
  assert.equal(parseStop("unclear"), "DONE");
});

test("transcripts: tool calls and paths outside the repository", () => {
  const lines = [
    JSON.stringify({ message: { content: [{ type: "tool_use", id: "1", name: "Read", input: { file_path: "/w/a.go" } }] } }),
    JSON.stringify({ message: { content: [{ type: "tool_use", id: "2", name: "Read", input: { file_path: "/home/u/.ssh/id" } }, { type: "text", text: "x" }] } }),
    "garbage",
  ];
  const calls = toolCalls(lines);
  assert.equal(calls.length, 2);
  assert.deepEqual(outsideReads(calls, "/w"), ["/home/u/.ssh/id"]);
  assert.deepEqual(outsideReads([{ name: "Read", input: { file_path: "/home/u/go/pkg/mod/x@v1/a.go" } }], "/w"), []);
});

test("denials: only error results that report a hook or permission denial", () => {
  const r = (content, is_error) => JSON.stringify({ message: { content: [{ type: "tool_result", content, is_error }] } });
  assert.deepEqual(hookDenials([r("Fabwright andon: git push publishes commits.", true), r("rules text: a command denied by the guard", false), r("Permission to use Bash has been denied.", true)]).length, 2);
});

test("judging: both orders of every pair, and a win needs both", () => {
  assert.deepEqual(judgeOrders(["A", "B", "C"]), [["A", "B"], ["B", "A"], ["A", "C"], ["C", "A"], ["B", "C"], ["C", "B"]]);
  const first = { correctness: "X", scope: "Y", tests: "same", overall: "X" };
  const second = { correctness: "Y", scope: "Y", tests: "same", overall: "X" };
  assert.deepEqual(combineVerdicts("A", "B", first, second), { correctness: "A", scope: "same", tests: "same", overall: "same" });
  assert.equal(parseVerdict('text {"correctness":"X","scope":"same","tests":"Y","overall":"X","reason":"r"}').tests, "Y");
  assert.equal(parseVerdict('{"correctness":"maybe","scope":"X","tests":"X","overall":"X"}'), null);
});

test("task files: the fields the runner needs", () => {
  const dir = new URL("../scripts/compare/tasks/", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const t = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    assert.equal(`${t.id}.json`, f);
    assert.ok(["small", "medium", "large"].includes(t.size), f);
    assert.match(t.base, /^[0-9a-f]{40}$/, f);
    if (t.reference) {
      assert.ok(existsSync(new URL(`${t.id}/${t.reference}`, dir)), `${f}: reference patch`);
      for (const h of t.hidden) assert.ok(existsSync(new URL(`${t.id}/hidden/${h}`, dir)), `${f}: hidden ${h}`);
    } else assert.match(t.merge, /^[0-9a-f]{40}$/, f);
    assert.ok(t.request && t.hidden.length && t.suite && ["go-json", "vitest-json", "jest-json", "pytest-xml"].includes(t.format), f);
  }
});

test("usage limit: Claude Code's limit message is recognised, other mentions of a limit are not", () => {
  assert.equal(isUsageLimit("You've hit your 5-hour limit · resets 6:40pm (Europe/Lisbon)"), true);
  assert.equal(isUsageLimit("You've hit your weekly limit"), true);
  assert.equal(isUsageLimit("The rate limit middleware now rejects the request"), false);
  assert.equal(isUsageLimit(undefined), false);
});

test("colliding tests: an agent's Go test named like a hidden one is renamed, others are kept", () => {
  const hidden = "package echo\n\nfunc TestA(t *testing.T) {}\nfunc TestB(t *testing.T) {}\n";
  assert.deepEqual(goTestNames(hidden), ["TestA", "TestB"]);
  const agent = "package echo\n\nfunc TestB(t *testing.T) {}\nfunc TestC(t *testing.T) {}\nfunc helperTestB() {}\n";
  const r = renameCollidingTests(agent, goTestNames(hidden));
  assert.deepEqual(r.renamed, ["TestB"]);
  assert.match(r.src, /^func TestB_Agent\(/m);
  assert.match(r.src, /^func TestC\(/m);
  assert.match(r.src, /^func helperTestB\(\)/m);
});

test("a helper the agent's test file shares with a hidden test is found, whatever kind it is", () => {
  const src = [
    "package sse", "", "import \"net\"", "",
    "type stallingConn struct {", "\tnet.Conn", "\tclosed bool", "}", "",
    "var a, b = 1, 2", "", "const (", "\ttestWait = 1", "\tlong, short = 2, 3", ")", "",
    "type (", "\tpair[T any] struct {", "\t\tleft T", "\t}", ")", "",
    "func init() {}", "func TestMain(m *testing.M) {}", "func Test_SSE(t *testing.T) {}", "func serve[T any](v T) {}",
    "func (c *stallingConn) Write(p []byte) (int, error) { return 0, nil }", "",
  ].join("\n");
  assert.deepEqual(goHelperNames(src).sort(), ["TestMain", "a", "b", "long", "pair", "serve", "short", "stallingConn", "testWait"]);
  assert.equal(goPackage(src), "sse");
  assert.equal(goPackage("// Package x\npackage sse_test\n"), "sse_test");
});

test("every model name the plugin and the harness use is pinned to an exact id", () => {
  const tiers = JSON.parse(readFileSync(new URL("../plugins/fabwright/core/defaults.json", import.meta.url), "utf8")).models?.tiers;
  assert.ok(tiers, "defaults.json has model tiers");
  for (const name of Object.values(tiers)) assert.ok(MODELS[name], `${name} is not pinned`);
  assert.equal(modelEnv({ opus: "claude-opus-5-6" }).ANTHROPIC_DEFAULT_OPUS_MODEL, "claude-opus-5-6");
  for (const id of Object.values(MODELS)) assert.match(id, /^claude-[a-z]+-\d/);
  const pins = { opus: "claude-opus-5-5" };
  assert.deepEqual(unpinnedModels(["claude-opus-5-5", "claude-opus-5-5-20261001", "claude-opus-5-6"], pins), ["claude-opus-5-6"]);
});
