import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  armPrompt, canStart, combineVerdicts, deriveTestSets, judgeOrders, nextBudget, outsideReads,
  parseGoTestJson, parseStop, parseVerdict, parseVitestJson, scoreTests, toolCalls,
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

test("prompts: every arm gets the same request; B through Fabwright, C with fixed instructions", () => {
  const task = { request: "Fix it.", decisions: "- use X" };
  assert.equal(armPrompt("A", task), "Fix it.\n\nDecisions already made:\n- use X");
  assert.ok(armPrompt("B", task).startsWith("/fabwright:start Fix it."));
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
    assert.match(t.merge, /^[0-9a-f]{40}$/, f);
    assert.ok(t.request && t.hidden.length && t.suite && ["go-json", "vitest-json"].includes(t.format), f);
  }
});
