// ADR-0040: what a review round no longer costs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DIMENSIONS } from "../plugins/fabwright/lib/classify.mjs";
import { checkReviewReport, normalizeReport } from "../plugins/fabwright/lib/contracts.mjs";
import { handle } from "../plugins/fabwright/lib/hook-main.mjs";
import { sameOldFailure } from "../plugins/fabwright/lib/red-check.mjs";
import { approveCommands } from "../plugins/fabwright/lib/approvals.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let installed, cli;
before(() => {
  installed = mkdtempSync(join(tmpdir(), "fabwright-cheap-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true, filter: (p) => !p.includes("/evals/") });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => rmSync(installed, { recursive: true, force: true }));

const write = (dir, files) => { for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); } };
const T = (name, expr) => `test("${name}", () => assert.equal(${expr}));\n`;
const HEAD = `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { max } from "../src/max.mjs";\n`;

/** A workflow in review: max() fixed over a wrong base, with a test. `risk` 2 asks for the architecture review too. */
function reviewing({ commands = { test: "node --test" }, base = {}, risk = 1 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-cheap-repo-"));
  const git = (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
  git("init", "-q");
  write(dir, { ".gitignore": ".fabwright/workflows/\n", ".fabwright/config.json": JSON.stringify({ schemaVersion: 1, validation: { commands } }), "src/max.mjs": "export const max = (a, b) => a;\n", ...base });
  if (base["lint.sh"]) chmodSync(join(dir, "lint.sh"), 0o755);
  git("add", ".");
  git("commit", "-q", "-m", "base");
  approveCommands(dir, commands);
  const run = (...args) => {
    const env = { ...process.env };
    delete env.CLAUDE_PROJECT_DIR;
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(cli, [...args, "--root", dir], { encoding: "utf8", env });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const ok = (...args) => { const r = run(...args); assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}`); return r.out; };
  const id = ok("new", "--title", "Max", "--request", "max returns the first");
  const wf = `.fabwright/workflows/${id}`;
  const inbox = (name, value) => { write(dir, { [`${wf}/inbox/${name}`]: JSON.stringify(value) }); return join(dir, wf, "inbox", name); };
  const scores = Object.fromEntries(DIMENSIONS.map((d) => [d, ["scope", "components", "testing", "complexity"].includes(d) ? 1 : d === "risk" ? risk : 0]));
  ok("classify", id, "--file", inbox("c.json", { scores, confidence: "high", rationale: "r" }));
  const manifest = join(dir, wf, "manifest.json");
  const show = () => JSON.parse(readFileSync(manifest, "utf8"));
  const task = { id: "T1", title: "t", role: "backend-worker", dependsOn: [], status: "completed", scope: { files: ["**"] }, acceptanceCriteria: ["a"], attempts: 1,
    assignment: { agent: "fabwright:backend-worker", model: "sonnet", effort: "medium" }, implementedBy: ["fabwright:backend-worker"] };
  writeFileSync(manifest, JSON.stringify({ ...show(), status: "reviewing", tasks: [task] }));
  write(dir, { "src/max.mjs": "export const max = (a, b) => (a > b ? a : b);\n", "tests/max.test.mjs": HEAD + T("second", "max(1, 2), 2") });
  const report = (kind = "code", extra = {}) => ({ schemaVersion: 1, workflowId: id, kind, reviewer: `fabwright:${kind}-reviewer`, attempt: 1, outcome: "APPROVED",
    independence: { independent: true, implementedBy: ["fabwright:backend-worker"] }, subject: { taskIds: ["T1"] }, findings: [], validationStatus: { status: "passed" }, ...extra });
  const finding = { id: "F1", severity: "medium", category: "testing", description: "equal values are not tested", evidence: "tests/max.test.mjs", required: false, suggestedChange: "add it", taskId: "T1" };
  return { dir, id, wf, run, ok, show, inbox, report, finding, done: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Round 1 approved with a finding to polish; `change` is the polish; then review-start. */
function polish(w, change, { validate = true } = {}) {
  w.ok("review-start", w.id);
  for (const kind of w.show().classification.scores.risk === 2 ? ["architecture", "code"] : ["code"]) {
    const extra = kind === "code" ? { outcome: "APPROVED_WITH_WARNINGS", findings: [w.finding] } : {};
    w.ok("review", w.id, "--file", w.inbox(`review-${kind}.json`, w.report(kind, extra)));
  }
  w.ok("transition", w.id, "executing", "--reason", "polish after review round 1: F1");
  change();
  w.ok("transition", w.id, "reviewing", "--reason", "polish done");
  if (validate) w.ok("run-validation", w.id, "--set", "preReview");
  return w.ok("review-start", w.id);
}
const addTest = (w, text) => () => appendFileSync(join(w.dir, "tests/max.test.mjs"), text);

test("a polish that only adds tests that fail without the change needs no review", () => {
  const w = reviewing({ risk: 2 });
  try {
    const out = polish(w, addTest(w, T("larger second", "max(3, 9), 9")));
    assert.match(out, /no review round needed: the polish only added tests \(tests\/max\.test\.mjs\)/);
    assert.match(out, /decision: integrate/);
    const m = w.show();
    assert.deepEqual(m.review.polishChecked.tests, ["tests/max.test.mjs"]);
    assert.equal(m.validation.at(-1).kind, "regression");
    w.ok("transition", w.id, "integrating", "--reason", "polish checked");
    w.ok("transition", w.id, "executing", "--reason", "one more change");
    assert.equal(w.show().review.polishChecked, undefined, "later work is not covered by the check");
    w.ok("transition", w.id, "reviewing", "--reason", "done");
    assert.match(w.run("transition", w.id, "integrating", "--reason", "x").err, /polish of review round 1 has not been reviewed/);
  } finally { w.done(); }
});

test("any other polish goes to a code review, and only that", () => {
  const cases = [
    ["code", (w) => () => write(w.dir, { "src/max.mjs": "export const max = (a, b) => (a >= b ? a : b);\n" }), /src\/max\.mjs is not a test file/],
    ["a rewritten test", (w) => () => write(w.dir, { "tests/max.test.mjs": HEAD + T("second", "typeof max(1, 2), \"number\"") }), /had lines changed or removed/],
    ["a skip", (w) => addTest(w, `test.skip("later", () => {});\n`), /skips a test/],
    ["a removed test file", (w) => () => rmSync(join(w.dir, "tests/max.test.mjs")), /was removed/],
    ["a test the bug does not break", (w) => () => write(w.dir, { "tests/first.test.mjs": HEAD + T("first", "max(2, 1), 2") }), /not proven .*do not detect the bug/],
    ["no validation on this tree", (w) => addTest(w, T("more", "max(3, 9), 9")), /test has not passed on this working tree/, { validate: false }],
  ];
  for (const [name, change, reason, opts] of cases) {
    const w = reviewing({ risk: 2 });
    try {
      const out = polish(w, change(w), opts);
      assert.match(out, reason, name);
      assert.match(out, /review round 2 of 3; required: code\n/, `${name}: the architecture review approved round 1`);
      assert.equal(w.show().review.polishChecked, undefined, name);
      assert.ok(!w.show().validation.some((v) => v.kind === "regression"), `${name}: an unproven test is not a failed check`);
      assert.match(w.run("transition", w.id, "integrating", "--reason", "x").err, /has not been reviewed/, name);
    } finally { w.done(); }
  }
});

test("subagent-stop saves the reviewer's report where review reads it", async () => {
  const w = reviewing();
  try {
    const stop = (body, extra = {}) => handle("subagent-stop", { cwd: w.dir, agent_type: "fabwright:code-reviewer", stop_hook_active: false, last_assistant_message: `Done.\n\n\`\`\`json\n${JSON.stringify(body)}\n\`\`\``, ...extra }, {});
    const path = join(w.dir, w.wf, "inbox/review-code.json");
    w.ok("review-start", w.id);
    const vet = w.report("code", { validationStatus: { status: "passed", commands: [{ kind: "vet", command: "go vet ./...", status: "passed" }] } });
    assert.match((await stop({ ...vet, outcome: "NEEDS_CHANGES" })).stdout, /needs at least one required finding/);
    assert.ok(!existsSync(path), "a report sent back is not saved");
    assert.equal((await stop(vet)).stdout, "", "an unknown command kind does not send the report back");
    assert.equal(JSON.parse(readFileSync(path, "utf8")).validationStatus.commands[0].kind, "custom");
    for (const other of [{ ...vet, workflowId: "wf-20260101-other" }, { ...vet, kind: "../x" }]) {
      rmSync(path, { force: true });
      await stop(other, { stop_hook_active: true });
      assert.ok(!existsSync(path));
    }
    await stop(vet, { agent_type: "fabwright:backend-worker", stop_hook_active: true });
    assert.ok(!existsSync(path), "only a reviewer's report");
    await stop(vet);
    w.ok("review-start", w.id);
    assert.ok(!existsSync(path), "a new round starts without the last one's report");
    await stop(vet, { stop_hook_active: true });
    assert.match(w.ok("review", w.id, "--file", path), /code review attempt 1: APPROVED/);
    assert.ok(!existsSync(path));
  } finally { w.done(); }
});

test("normalizeReport changes only unknown command kinds", () => {
  const r = { validationStatus: { status: "passed", commands: [{ kind: "race", command: "x", status: "passed" }, { kind: "test", command: "y", status: "passed" }, { command: "z", status: "passed" }] } };
  assert.deepEqual(normalizeReport(r).validationStatus.commands.map((c) => c.kind), ["custom", "test", undefined]);
  assert.equal(r.validationStatus.commands[0].kind, "race", "the input is not changed");
  for (const odd of [null, 3, {}, { validationStatus: { commands: "x" } }]) assert.equal(normalizeReport(odd), odd);
  assert.ok(checkReviewReport(normalizeReport({ validationStatus: { commands: [{ kind: 5 }] } })).length, "still checked");
});

const LINT = "#!/bin/sh\ngrep -n BAD src/*.mjs | sed 's/$/ is bad/'\n! grep -q BAD src/*.mjs\n";
test("a lint failure the base already had is an issue, not a question", () => {
  const w = reviewing({ commands: { test: "node --test", lint: "./lint.sh" }, base: { "lint.sh": LINT, "src/old.mjs": "// BAD\n", "src/new.mjs": "\n" } });
  try {
    const out = w.ok("run-validation", w.id, "--set", "preReview");
    assert.match(out, /lint: failed .*failed the same way before this workflow.*I1/);
    w.ok("run-validation", w.id, "--set", "preReview");
    assert.equal(w.show().issues.length, 1, "one issue per kind");
    assert.equal(w.show().validation.find((v) => v.kind === "lint").status, "failed", "still recorded as failed");
    w.ok("review-start", w.id);
    w.ok("review", w.id, "--file", w.inbox("review-code.json", w.report()));
    w.ok("transition", w.id, "integrating", "--reason", "approved");
    w.ok("run-validation", w.id, "--set", "final");
    const report = (text) => { write(w.dir, { [`${w.wf}/final-report.md`]: text }); w.ok("artifact", w.id, "finalReport", `${w.wf}/final-report.md`); };
    report("Done.\n");
    assert.match(w.run("transition", w.id, "completed", "--reason", "x").err, /does not mention unresolved issue\(s\) I1/);
    // A new finding of the change itself still blocks.
    write(w.dir, { "src/new.mjs": "// BAD\n" });
    assert.doesNotMatch(w.ok("run-validation", w.id, "--set", "final"), /failed the same way/);
    report("- `I1` lint\n");
    assert.match(w.run("transition", w.id, "completed", "--reason", "x").err, /validation failing: \.\/lint\.sh/);
    write(w.dir, { "src/new.mjs": "\n" });
    w.ok("run-validation", w.id, "--set", "final");
    report("- `I1` lint\n");
    w.ok("transition", w.id, "completed", "--reason", "checks ran");
  } finally { w.done(); }
});

test("a test failure the base already had still asks the user", () => {
  const w = reviewing({ base: { "tests/old.test.mjs": `import { test } from "node:test";\ntest("old", () => { throw new Error("no database"); });\n` } });
  try {
    assert.doesNotMatch(w.ok("run-validation", w.id, "--set", "preReview"), /failed the same way/);
    assert.equal(w.show().issues.length, 0);
  } finally { w.done(); }
});

test("sameOldFailure needs equal findings that point into the repository", () => {
  const files = ["api/table/a_test.go", "src/x.ts", "eslint.config.js"];
  const same = (output, over = {}, base = output) => sameOldFailure({ exitCode: 1, timedOut: false, output, dir: tmpdir(), ...over }, { exitCode: 1, timedOut: false, output: base, dir: tmpdir(), ...over }, files);
  assert.ok(same("# pkg\ntable/a_test.go:826:2: result not used"));
  assert.ok(same("vet: table/a_test.go:3:1: undefined: x"));
  assert.ok(same("src/x.ts(3,1): error TS1: no\nFound 1 error in 12ms", {}, "src/x.ts(3,1): error TS1: no\nFound 1 error in 1.4s"), "durations do not count");
  assert.ok(same(`${tmpdir()}/src/x.ts\n  3:1  error  no-undef`), "eslint's default format");
  assert.ok(!same("src/x.ts(3,1): error A", {}, "src/x.ts(4,1): error A"));
  assert.ok(!same("src/x.ts(3,1): error A", {}, "src/x.ts(3,1): error A\nsrc/x.ts(9,1): error B"));
  assert.ok(!same("sh: eslint: command not found", { exitCode: 127 }));
  assert.ok(!same("Oops! no configuration found"), "nothing was checked");
  assert.ok(!same("eslint . --config eslint.config.js\nfatal"));
  assert.ok(!same("src/x.ts:1:1 boom\n    at load (src/x.ts:1:1)"), "a crash");
  assert.ok(!same("", {}));
  assert.ok(!same("src/x.ts(3,1): error A", { timedOut: true }));
});
