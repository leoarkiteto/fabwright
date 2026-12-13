import { test } from "node:test";
import assert from "node:assert/strict";
import { bashKind, usage, parseJsonl } from "../scripts/eval-usage.mjs";

const turn = (requestId, timestamp, content, usage = { cache_read_input_tokens: 1000, input_tokens: 10, output_tokens: 5 }, extra = {}) =>
  ({ type: "assistant", requestId, timestamp, message: { id: requestId, usage, content }, ...extra });
const bash = (command) => ({ type: "tool_use", name: "Bash", input: { command } });

test("bash commands are grouped by kind", () => {
  assert.equal(bashKind("fabwright-state transition wf-1 reviewing --reason 'x'"), "fabwright-state transition");
  assert.equal(bashKind("/plugins/fabwright/bin/fabwright-state run-validation wf-1 --set final"), "fabwright-state run-validation");
  assert.equal(bashKind("yarn --cwd client test"), "validation or build command");
  assert.equal(bashKind("NEXT_PUBLIC_X=https://placeholder yarn build"), "validation or build command");
  assert.equal(bashKind("git status --porcelain"), "git status");
  assert.equal(bashKind("lsof -i :3000"), "shell lsof");
});

test("usage counts main-thread requests once, and leaves subagents out", () => {
  const entries = [
    turn("r1", "2026-12-11T10:00:00Z", [bash("fabwright-state guide operating-rules rubric")]),
    // A second content block of the same request: counted as a tool call, not a request.
    turn("r1", "2026-12-11T10:00:00Z", [bash("git status --porcelain"), { type: "text", text: "…" }]),
    turn("r2", "2026-12-11T10:01:00Z", [{ type: "tool_use", name: "Agent", input: { subagent_type: "fabwright:verifier", prompt: "secret stays unread" } }, { type: "tool_use", name: "Write", input: {} }]),
    turn("s1", "2026-12-11T10:02:00Z", [bash("npm test")], undefined, { isSidechain: true }),
    { type: "user", timestamp: "2026-12-11T10:03:00Z", message: { content: "hi" } },
    turn("r3", "2026-12-11T11:00:00Z", [bash("fabwright-state next wf-1")]),
  ];
  const u = usage(entries);
  assert.equal(u.requests, 3);
  assert.equal(u.cacheRead, 3000);
  assert.equal(u.toolCalls, 5);
  assert.equal(u.fabwrightStateCalls, 2);
  assert.deepEqual(u.tools, { "agent fabwright:verifier": 1, "fabwright-state guide": 1, "fabwright-state next": 1, "git status": 1, "tool Write": 1 });
  assert.equal(usage(entries, { to: "2026-12-11T10:30:00Z" }).requests, 2, "a time window");
  assert.equal(parseJsonl('{"a":1}\nnot json\n{"b":2}\n').length, 2);
});
