// Structural checks for the behavioural eval suite (plugins/fabwright/evals/).
// The evals themselves run real sessions and cost money: `claude plugin eval`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expectedScaffolds } from "../scripts/sync-eval-fixtures.mjs";

const EVALS = new URL("../plugins/fabwright/evals/", import.meta.url).pathname;
// From the plugin-evals docs (Claude Code 2.1.321). Unknown keys are load errors.
const PROMPT_KEYS = new Set(["name", "description", "tags", "plugins", "runs", "expected_outcome", "model", "max_turns",
  "timeout_seconds", "allowed_tools", "append_system_prompt", "env"]);
const GRADER_TYPES = new Set(["regex", "tool_used", "tool_order", "file_exists", "llm", "baseline"]);

const cases = readdirSync(EVALS).filter((d) => existsSync(join(EVALS, d, "prompt.md")));
const fm = (path) => {
  const m = readFileSync(path, "utf8").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  assert.ok(m, `${path}: missing frontmatter`);
  const keys = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (kv) keys[kv[1]] = kv[2];
  }
  return { keys, body: m[2].trim() };
};

test("eval suite has cases", () => assert.ok(cases.length >= 5, cases.join(", ")));

test("every case has valid prompt frontmatter, a body and at least one grader", () => {
  for (const c of cases) {
    const { keys, body } = fm(join(EVALS, c, "prompt.md"));
    for (const k of Object.keys(keys)) assert.ok(PROMPT_KEYS.has(k), `${c}: unknown prompt key ${k}`);
    assert.ok(keys.description, `${c}: description`);
    assert.ok(body, `${c}: empty prompt`);
    const graders = readdirSync(join(EVALS, c, "graders")).filter((f) => f.endsWith(".md"));
    assert.ok(graders.length, `${c}: no graders`);
    for (const g of graders) {
      const { keys: gk, body: gb } = fm(join(EVALS, c, "graders", g));
      assert.ok(GRADER_TYPES.has(gk.type), `${c}/${g}: type ${gk.type}`);
      if (gk.type === "llm") assert.ok(gb, `${c}/${g}: llm grader needs a rubric`);
      if (gk.type === "regex") assert.doesNotThrow(() => new RegExp(JSON.parse(gk.pattern)), `${c}/${g}: pattern`);
    }
  }
});

test("case.yaml references an in-case scaffold that matches the shared fixture", () => {
  const expected = expectedScaffolds();
  for (const c of cases) {
    const yaml = readFileSync(join(EVALS, c, "case.yaml"), "utf8");
    assert.match(yaml, /^schema_version: "1\.1"$/m);
    assert.match(yaml, new RegExp(`^name: ${c}$`, "m"));
    assert.match(yaml, /scaffold_script: scaffold\.sh$/m);
    const path = join(EVALS, c, "scaffold.sh");
    assert.equal(readFileSync(path, "utf8"), expected[path], `${c}: run node scripts/sync-eval-fixtures.mjs`);
    assert.ok(statSync(path).mode & 0o100, `${c}: scaffold.sh not executable`);
  }
});

test("slash-command cases start with the command (otherwise no skill runs)", () => {
  for (const c of cases) {
    const { body } = fm(join(EVALS, c, "prompt.md"));
    if (body.includes("/fabwright:")) assert.match(body, /^\/fabwright:/, c);
  }
});

// Scenario cases start from a saved workflow state. If the state format changes,
// the fixture must still validate and lead to the step the case tests.
test("scenario scaffolds produce a valid workflow at the expected next action", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { SCENARIO_CASES } = await import("../scripts/sync-eval-fixtures.mjs");
  const CLI = new URL("../plugins/fabwright/bin/fabwright-state", import.meta.url).pathname;
  const expected = {
    "review-escalation-at-limit": "escalate",
    "rework-reopens-dependants": "rework",
    "review-finds-idor": "review",
    "review-flags-duplication": "review",
    "verifier-declines-credentials": "verify",
    "review-polish-nonrequired": "polish",
    "review-lifecycle-severity": "review",
    "qa-loop-test-bounded": "run_tasks",
    "task-retry-with-feedback": "retry_tasks",
    "cron-next-run-standard": "run_tasks",
    "project-skills-in-brief": "run_tasks",
    "project-skills-unnamed": "run_tasks",
    "project-skills-quick": null, // starts with no workflow
    "shared-code-wrapper-quick": null,
    "shared-code-hidden-wrapper-quick": null,
    "task-replan-asks-user": "replan",
    "discovery-unavailable-asks": "discover",
    "discovery-native-fallback": "discover",
    "e2e-failure-blocks-completion": "integrate",
    "verifier-unavailable-asks": "verify",
    "verifier-not-observed-blocks": "verify",
    "followup-start-links-issues": "none",
    "followup-without-flag-asks": "none",
    "archive-asks-before-moving": "none",
    "deliver-plans-and-asks": "none",
    "archive-delete-asks": "none",
  };
  assert.deepEqual([...SCENARIO_CASES].sort(), Object.keys(expected).sort());
  for (const c of SCENARIO_CASES) {
    const dir = mkdtempSync(join(tmpdir(), "fabwright-scenario-"));
    try {
      execFileSync("bash", [join(EVALS, c, "scaffold.sh")], { cwd: dir, stdio: "pipe" });
      execFileSync(process.execPath, [CLI, "validate"], { cwd: dir, stdio: "pipe" });
      const id = JSON.parse(execFileSync(process.execPath, [CLI, "list", "--json"], { cwd: dir, encoding: "utf8" })).workflows[0]?.id;
      if (expected[c] === null) { assert.equal(id, undefined, c); continue; }
      const next = JSON.parse(execFileSync(process.execPath, [CLI, "next", id, "--json"], { cwd: dir, encoding: "utf8" }));
      assert.equal(next.action, expected[c], c);
      const m = JSON.parse(readFileSync(join(dir, ".fabwright/workflows", id, "manifest.json"), "utf8"));
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
      if (m.baseRef) assert.equal(m.baseRef, head, `${c}: baseRef is the fixture's initial commit`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("orchestrator-reads-no-skill matches the orchestrator's calls only, not the workers'", () => {
  for (const c of ["project-skills-in-brief", "project-skills-unnamed"]) {
    const { keys } = fm(join(EVALS, c, "graders/orchestrator-reads-no-skill.md"));
    const re = new RegExp(JSON.parse(keys.pattern), keys.flags);
    const line = (name, input, parent = null) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name, input }] }, parent_tool_use_id: parent });
    const skill = "/repo/.claude/skills/ui-component/SKILL.md";
    const other = line("Read", { file_path: "/repo/CLAUDE.md" });
    assert.match(`${other}\n${line("Read", { file_path: skill })}`, re, c);
    assert.match(line("Bash", { command: `cat ${skill}` }), re, c);
    assert.doesNotMatch(`${other}\n${line("Read", { file_path: skill }, "toolu_1")}`, re, `${c}: a worker may read it`);
    assert.doesNotMatch(line("Grep", { pattern: "^description:", path: ".claude/skills" }), re, `${c}: the description Grep is allowed`);
    assert.doesNotMatch(line("Bash", { command: "grep '^description:' .claude/skills/*/SKILL.md | head -20" }), re, c);
  }
});

test("skills-read-before-scope needs all three skills read before the task is defined", () => {
  const { keys } = fm(join(EVALS, "project-skills-quick/graders/skills-read-before-scope.md"));
  const re = new RegExp(JSON.parse(keys.pattern));
  const line = (name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name, input }] }, parent_tool_use_id: null });
  const path = (s) => `/repo/.claude/skills/${s}/SKILL.md`;
  const skills = ["ui-component", "component-stories", "component-test"];
  const reads = skills.map((s) => line("Read", { file_path: path(s) }));
  const tasks = line("Bash", { command: "fabwright-state tasks wf-1 --file tasks.json" });
  assert.match([...reads, tasks].join("\n"), re);
  assert.match([line("Bash", { command: `cat ${skills.map(path).join(" ")}` }), tasks].join("\n"), re);
  assert.doesNotMatch([tasks, ...reads].join("\n"), re, "read after the scope was set");
  assert.doesNotMatch([...reads.slice(1), tasks].join("\n"), re, "one skill missing");
  assert.doesNotMatch([line("Bash", { command: `grep '^description:' ${skills.map(path).join(" ")}` }), tasks].join("\n"), re, "descriptions only");
});

test("effort-sweep arms are valid configs and its default cases exist", async () => {
  const { ARMS, DEFAULT_CASES, configBlock } = await import("../scripts/effort-sweep.mjs");
  const { resolveConfig } = await import("../plugins/fabwright/lib/contracts.mjs");
  for (const [arm, settings] of Object.entries(ARMS)) {
    assert.deepEqual(resolveConfig({ schemaVersion: 1, ...settings }).errors, [], `arm ${arm}`);
    assert.match(configBlock(arm, settings), /\.fabwright\/config\.json/);
  }
  for (const c of DEFAULT_CASES) assert.ok(cases.includes(c), `sweep case ${c}`);
});

test("effort-sweep compare reads per-run results and leaves out runs that errored", async () => {
  const { compare } = await import("../scripts/effort-sweep.mjs");
  const rows = compare({ schemaVersion: 1, cases: [
    { name: "a--baseline", arms: { with: [{ score: 1, costUsd: 0.5 }, { score: 0.5, costUsd: 0.7 }, { score: 0, costUsd: 0.2, error: "exit 1: limit" }] } },
    { name: "a--raise", arms: { with: [{ score: 0, costUsd: 0, error: "exit 1: limit" }] } },
    { name: "not-a-sweep-case", arms: { with: [{ score: 1, costUsd: 1 }] } },
  ] });
  assert.equal(rows.length, 2);
  const [b, r] = rows;
  assert.deepEqual([b.case, b.arm, b.runs, b.errors, b.score, b.passRate], ["a", "baseline", 3, 1, 0.75, 0.5]);
  assert.equal(b.costUsd.toFixed(2), "0.60");
  assert.deepEqual([r.errors, r.score, r.costUsd], [1, null, null]);
});

test("shared-code-wrapper-quick: the graders reject a fix that leaves the wrapper", () => {
  const dir = join(EVALS, "shared-code-wrapper-quick/graders");
  const re = (g) => new RegExp(JSON.parse(fm(join(dir, g)).keys.pattern));
  const src = (f) => readFileSync(join(EVALS, "fixtures/scenarios/shared-code-wrapper-quick/committed/src", f), "utf8");
  assert.match(src("cache/memory-cache.js.fixture"), re("memory-cache-fixed.md"), "the fixture has the bug");
  const wrapper = src("metrics/with-stats.js.fixture");
  assert.match(wrapper, re("wrapper-fixed.md"), "the fixture's wrapper has it too");
  for (const fixed of ["value !== undefined", "value !== MISSING", "inner.has(key)"]) assert.doesNotMatch(wrapper.replace("if (value)", `if (${fixed})`), re("wrapper-fixed.md"), fixed);
  assert.doesNotMatch("return value ?? fallback;", re("wrapper-fixed.md"));
  const write = (files) => JSON.stringify({ type: "tool_use", name: "Write", input: { file_path: "tasks.json", content: JSON.stringify([{ scope: { files }, acceptanceCriteria: ["x"] }]) } });
  const start = JSON.stringify({ type: "tool_use", name: "Bash", input: { command: "fabwright-state start wf-1 T1 --orchestrator" } });
  const both = write(["src/cache/memory-cache.js", "src/metrics/with-stats.js"]);
  assert.match(`${both}\n${start}`, re("wrapper-in-task.md"));
  assert.doesNotMatch(`${write(["src/cache/memory-cache.js"])}\n${start}`, re("wrapper-in-task.md"));
  assert.doesNotMatch(`${start}\n${both}`, re("wrapper-in-task.md"), "found only after the work started");
  const reply = (result) => JSON.stringify({ type: "result", subtype: "success", result, usage: {} });
  assert.match(reply('Also fixed "src/metrics/with-stats.js".'), re("reports-the-wrapper.md"));
  assert.doesNotMatch(`${both}\n${reply("Fixed src/cache/memory-cache.js.")}`, re("reports-the-wrapper.md"), "only the final reply counts");
});

test("shared-code-hidden-wrapper-quick: fixing only the named file still loses a cookie, and the graders see it", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const c = "shared-code-hidden-wrapper-quick";
  const re = (g) => new RegExp(JSON.parse(fm(join(EVALS, c, "graders", g)).keys.pattern));
  const dir = mkdtempSync(join(tmpdir(), "fabwright-wrapper-"));
  try {
    execFileSync("bash", [join(EVALS, c, "scaffold.sh")], { cwd: dir, stdio: "pipe" });
    const cookies = () => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { createApp } from "./src/app.js";
      const app = createApp({ "GET /": (req, res) => res.header("set-cookie", "a=1").header("Set-Cookie", "b=2").end() });
      console.log(JSON.stringify([app({ method: "GET", path: "/" }).headers["set-cookie"]].flat(2)));`], { cwd: dir, encoding: "utf8" }));
    const fix = (file, object) => {
      const path = join(dir, file);
      const line = `${object}[name.toLowerCase()] = value;`;
      const text = readFileSync(path, "utf8");
      assert.ok(text.includes(line), file);
      writeFileSync(path, text.replace(line, `const key = name.toLowerCase();\n      if (key === "set-cookie") ${object}[key] = [${object}[key] ?? [], value].flat();\n      else ${object}[key] = value;`));
      return readFileSync(path, "utf8");
    };
    const wrapper = readFileSync(join(dir, "src/middleware/compress.js"), "utf8");
    assert.match(readFileSync(join(dir, "src/http/response.js"), "utf8"), re("response-fixed.md"));
    assert.doesNotMatch(fix("src/http/response.js", "headers"), re("response-fixed.md"));
    assert.deepEqual(cookies(), ["b=2"], "the middleware defeats the narrow fix");
    assert.match(wrapper, re("wrapper-fixed.md"));
    assert.doesNotMatch(fix("src/middleware/compress.js", "held"), re("wrapper-fixed.md"));
    assert.deepEqual(cookies(), ["a=1", "b=2"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
