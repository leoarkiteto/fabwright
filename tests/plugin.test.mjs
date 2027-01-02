// Structural checks Claude Code does not do for us: unknown frontmatter
// keys are silently ignored, and broken ${CLAUDE_PLUGIN_ROOT} references only
// fail at runtime.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../", import.meta.url).pathname;
const PLUGIN = join(ROOT, "plugins/fabwright");

// Verified against code.claude.com docs (skills, sub-agents) for Claude Code 2.1.319.
const SKILL_KEYS = new Set(["name", "description", "when_to_use", "argument-hint", "arguments", "disable-model-invocation",
  "user-invocable", "allowed-tools", "disallowed-tools", "model", "effort", "context", "agent", "background", "hooks",
  "paths", "shell", "metadata", "license", "compatibility"]);
const PLUGIN_AGENT_KEYS = new Set(["name", "description", "model", "effort", "maxTurns", "autoCompactWindow", "tools",
  "disallowedTools", "skills", "memory", "background", "omitClaudeMd", "isolation", "color", "experimental"]);
const MODEL_VALUES = new Set(["sonnet", "opus", "haiku", "fable", "inherit"]);
const EFFORT_VALUES = new Set(["low", "medium", "high", "xhigh", "max"]);

function frontmatter(path) {
  const text = readFileSync(path, "utf8");
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(m, `${path}: missing frontmatter`);
  const fields = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].replace(/^"(.*)"$/, "$1");
  }
  return { fields, body: text.slice(m[0].length) };
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

test("marketplace lists the plugin at an existing path with a matching name", () => {
  const market = JSON.parse(readFileSync(join(ROOT, ".claude-plugin/marketplace.json"), "utf8"));
  const plugin = JSON.parse(readFileSync(join(PLUGIN, ".claude-plugin/plugin.json"), "utf8"));
  const entry = market.plugins.find((p) => p.name === plugin.name);
  assert.ok(entry, "plugin listed in marketplace");
  assert.ok(existsSync(join(ROOT, entry.source)), "source path exists");
  assert.match(plugin.version, /^\d+\.\d+\.\d+/);
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.equal(plugin.version, pkg.version, "plugin.json and package.json versions agree");
});

const skillDirs = readdirSync(join(PLUGIN, "skills"));
for (const dir of skillDirs) {
  test(`skill ${dir}: frontmatter uses only known keys`, () => {
    const { fields } = frontmatter(join(PLUGIN, "skills", dir, "SKILL.md"));
    for (const k of Object.keys(fields)) assert.ok(SKILL_KEYS.has(k), `unknown key "${k}"`);
    assert.equal(fields.name, dir, "name matches directory");
    assert.ok(fields.description?.length > 20, "description present");
    assert.ok(fields.description.length <= 1536, "description within listing limit");
  });
}

test("entry skills are user-invoked only, so Fabwright never hijacks ordinary requests", () => {
  for (const dir of ["start", "resume", "status"]) {
    assert.equal(frontmatter(join(PLUGIN, "skills", dir, "SKILL.md")).fields["disable-model-invocation"], "true", dir);
  }
});

const agentsDir = join(PLUGIN, "agents");
if (existsSync(agentsDir)) {
  for (const file of readdirSync(agentsDir).filter((f) => f.endsWith(".md"))) {
    test(`agent ${file}: frontmatter valid for plugin agents`, () => {
      const { fields } = frontmatter(join(agentsDir, file));
      for (const k of Object.keys(fields)) assert.ok(PLUGIN_AGENT_KEYS.has(k), `key "${k}" unknown or ignored for plugin agents`);
      assert.equal(`${fields.name}.md`, file);
      assert.ok(fields.description);
      if (fields.model) assert.ok(MODEL_VALUES.has(fields.model), `model ${fields.model}`);
      if (fields.effort) assert.ok(EFFORT_VALUES.has(fields.effort), `effort ${fields.effort}`);
    });
  }
}

test("every ${CLAUDE_PLUGIN_ROOT}/ reference in plugin markdown resolves", () => {
  const missing = [];
  for (const file of walk(PLUGIN).filter((f) => f.endsWith(".md"))) {
    const text = readFileSync(file, "utf8");
    for (const [, ref] of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9_./-]+[A-Za-z0-9_])/g)) {
      if (!existsSync(join(PLUGIN, ref))) missing.push(`${relative(PLUGIN, file)} -> ${ref}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every `fabwright-state guide NAME` reference resolves to a core file", () => {
  const missing = [];
  let count = 0;
  for (const file of walk(PLUGIN).filter((f) => f.endsWith(".md"))) {
    for (const [, name] of readFileSync(file, "utf8").matchAll(/fabwright-state guide ([A-Za-z0-9_/-]+)/g)) {
      count++;
      if (!existsSync(join(PLUGIN, "core", `${name}.md`))) missing.push(`${relative(PLUGIN, file)} -> ${name}`);
    }
  }
  assert.ok(count > 20, `expected many guide references, found ${count}`);
  assert.deepEqual(missing, []);
});

test("orchestrator-facing files never read plugin files by path", () => {
  const offenders = walk(PLUGIN).filter((f) => f.endsWith(".md") && !f.endsWith("README.md") && /\$\{CLAUDE_PLUGIN_ROOT\}\/core\//.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders.map((f) => relative(PLUGIN, f)), []);
});

test("bin/ entries are executable", () => {
  for (const f of readdirSync(join(PLUGIN, "bin"))) {
    assert.ok(statSync(join(PLUGIN, "bin", f)).mode & 0o111, `${f} not executable`);
  }
});

test("the native interview loads the domain document rules, and the plugin ships their license", () => {
  const read = (f) => readFileSync(join(PLUGIN, f), "utf8");
  const native = /## 3\. Native interview[\s\S]*?(?=\n## 4)/.exec(read("core/workflows/discovery.md"))[0];
  assert.match(native, /fabwright-state guide workflows\/domain-docs/);
  assert.match(read("core/workflows/domain-docs.md"), /Hard to reverse[\s\S]*Surprising without context[\s\S]*real trade-off/);
  assert.match(read("THIRD-PARTY-NOTICES.md"), /MIT License[\s\S]*Copyright \(c\) \d{4} Matt Pocock[\s\S]*WITHOUT WARRANTY/);
});

test("placeholder procedures are clearly marked as not yet available", () => {
  for (const f of readdirSync(join(PLUGIN, "core/workflows"))) {
    const text = readFileSync(join(PLUGIN, "core/workflows", f), "utf8");
    if (text.includes("not yet available")) assert.match(text, /Do \*\*not\*\* improvise/, f);
  }
});

test("the verifier agent has only Read/Grep/Glob and named, allowed browser tools", () => {
  const text = readFileSync(new URL("../plugins/fabwright/agents/verifier.md", import.meta.url), "utf8");
  const tools = /^tools: (.+)$/m.exec(text)[1].split(",").map((t) => t.trim());
  assert.deepEqual(tools.slice(0, 3), ["Read", "Grep", "Glob"]);
  for (const t of tools.slice(3)) assert.match(t, /^mcp__playwright__browser_[a-z_]+$/, `${t} is a named browser tool`);
  for (const banned of ["Bash", "Write", "Edit", "WebFetch", "WebSearch"]) assert.ok(!tools.includes(banned), banned);
  for (const banned of ["evaluate", "run_code_unsafe", "file_upload", "tabs"]) {
    assert.ok(!tools.some((t) => t.endsWith(`__browser_${banned}`)), `browser_${banned} runs code, reads local files or opens unguarded tabs`);
  }
  assert.ok(!tools.some((t) => t.includes("*")), "no wildcards: they would let excluded tools in");
  assert.match(text, /scale: "css"/);
  assert.match(text, /Open it with `Read`/);
});

test("whoever writes the code reads the project skills: the orchestrator does in QUICK and for its own tasks (ADR-0032)", () => {
  const read = (p) => readFileSync(join(PLUGIN, p), "utf8");
  const analysis = /## 1\. Focused analysis[\s\S]*?(?=\n## 2)/.exec(read("core/workflows/quick.md"))[0];
  assert.match(analysis, /\.claude\/skills\//, "read before step 2 fixes the scope, so files a skill requires are in it");
  assert.match(analysis, /Read each `SKILL\.md`/);
  const own = /\*\*When parallel is not worth it\.\*\*.*/.exec(read("core/workflows/execution.md"))[0];
  assert.match(own, /Read each `SKILL\.md`/);
  for (const p of ["core/workflows/execution.md", "skills/start/SKILL.md"]) {
    assert.doesNotMatch(read(p), /never Read a skill's body(?! for a task you give to a worker)/i, `${p}: an absolute ban would leave QUICK without the skills`);
  }
});

test("a wrapper that defeats the change is in scope or a question, in every mode (ADR-0037)", () => {
  const read = (p) => readFileSync(join(PLUGIN, "core", p), "utf8");
  assert.match(read("workflows/quick.md"), /same behaviour elsewhere[^\n]*to leave one out, ask the user first/);
  assert.match(read("workflows/decomposition.md"), /same behaviour elsewhere[^\n]*Do not settle it by listing it under \*Out\*/);
  for (const p of ["workflows/standard.md", "workflows/full-spec.md", "templates/plan.md"]) assert.match(read(p), /"The same behaviour elsewhere"/, p);
  assert.match(read("agents/reviewer-contract.md"), /same behaviour elsewhere[^\n]*unless the brief says the user decided that/);
});
