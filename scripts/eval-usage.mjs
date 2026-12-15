// Orchestrator usage per workflow, from a Claude Code session transcript:
// main-thread model requests, cache reads, and tool calls grouped by kind
// (fabwright-state subcommands, validation runs, git, file tools, agents).
// It reads transcripts only; it runs nothing and spends nothing.
//
//   node scripts/eval-usage.mjs <session.jsonl> [more.jsonl…] [--from ISO] [--to ISO] [--json]
//
// Transcripts are under ~/.claude/projects/<project>/<session>.jsonl.
// Subagent turns (isSidechain, files under subagents/, or parent_tool_use_id in an
// eval's trace.jsonl) are not counted:
// workers and reviewers are measured by the eval's own cost fields.
// Tool inputs are never printed, since they may hold the session's data.
// projectSkillLoads counts the orchestrator loading a repository skill's body
// (Read or cat of .claude/skills/…, or the Skill tool on a non-Fabwright skill):
// ADR-0032 leaves that to the workers.
import { readFileSync } from "node:fs";

/** Group of a Bash command line. */
export function bashKind(command) {
  const cmd = String(command ?? "").trim();
  const fw = /(?:^|\s|\/)fabwright-state\s+([a-z][a-z-]*)/.exec(cmd);
  if (fw) return `fabwright-state ${fw[1]}`;
  if (/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)*(?:yarn|npm|npx|pnpm|bun|make|go|cargo|pytest|python3? -m pytest|gradle|mvn)\b/.test(cmd)) return "validation or build command";
  const git = /^git\s+([a-z-]+)/.exec(cmd);
  if (git) return `git ${git[1]}`;
  return `shell ${cmd.split(/\s+/)[0] || "?"}`;
}

/** True when a main-thread tool call loads a project skill's body into the orchestrator's context. */
export function loadsProjectSkill(c) {
  if (c?.name === "Read") return /(^|\/)\.claude\/skills\//.test(String(c.input?.file_path ?? ""));
  if (c?.name === "Skill") return !String(c.input?.skill ?? "").startsWith("fabwright:");
  if (c?.name === "Bash") return /^\s*(cat|head|tail|sed|less|more)\b[^|]*\.claude\/skills\//.test(String(c.input?.command ?? ""));
  return false;
}

/** Usage of the main thread in transcript lines (parsed JSON objects). */
export function usage(entries, { from, to } = {}) {
  const requests = new Set();
  let cacheRead = 0, input = 0, output = 0, projectSkillLoads = 0;
  const tools = {};
  const bump = (k) => (tools[k] = (tools[k] ?? 0) + 1);
  for (const e of entries) {
    if (e?.type !== "assistant" || e.isSidechain || e.parent_tool_use_id) continue;
    if ((from && e.timestamp < from) || (to && e.timestamp > to)) continue;
    const rid = e.requestId ?? e.message?.id ?? e.uuid;
    if (!requests.has(rid)) {
      requests.add(rid);
      const u = e.message?.usage ?? {};
      cacheRead += u.cache_read_input_tokens ?? 0;
      input += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      output += u.output_tokens ?? 0;
    }
    for (const c of e.message?.content ?? []) {
      if (c?.type !== "tool_use") continue;
      if (loadsProjectSkill(c)) projectSkillLoads++;
      if (c.name === "Bash") bump(bashKind(c.input?.command));
      else if (c.name === "Agent" || c.name === "Task") bump(`agent ${c.input?.subagent_type ?? "?"}`);
      else bump(`tool ${c.name}`);
    }
  }
  const sorted = Object.fromEntries(Object.entries(tools).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  const fabwright = Object.entries(tools).filter(([k]) => k.startsWith("fabwright-state")).reduce((n, [, v]) => n + v, 0);
  return { requests: requests.size, cacheRead, input, output, toolCalls: Object.values(tools).reduce((a, b) => a + b, 0), fabwrightStateCalls: fabwright, projectSkillLoads, tools: sorted };
}

export function parseJsonl(text) {
  return text.split("\n").filter(Boolean).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? undefined : args.splice(i, 2)[1];
  };
  const from = flag("from"), to = flag("to");
  const asJson = args.includes("--json");
  const files = args.filter((a) => !a.startsWith("--"));
  if (!files.length) {
    process.stderr.write("usage: node scripts/eval-usage.mjs <session.jsonl> [more…] [--from ISO] [--to ISO] [--json]\n");
    process.exit(2);
  }
  const rows = files.map((f) => ({ file: f, ...usage(parseJsonl(readFileSync(f, "utf8")), { from, to }) }));
  if (asJson) process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
  else {
    const lines = rows.flatMap((r) => [
      r.file,
      `  requests ${r.requests} · cache reads ${(r.cacheRead / 1e6).toFixed(2)} M · tool calls ${r.toolCalls} (fabwright-state ${r.fabwrightStateCalls}) · project skill loads ${r.projectSkillLoads}`,
      ...Object.entries(r.tools).map(([k, v]) => `  ${String(v).padStart(4)}  ${k}`),
    ]);
    process.stdout.write(`${lines.join("\n")}\n`);
  }
}
