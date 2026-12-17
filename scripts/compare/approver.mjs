#!/usr/bin/env node
// A stdio MCP server whose one tool, `approve`, answers Claude Code's permission
// prompts in headless runs (`--permission-prompt-tool mcp__approver__approve`).
// It approves every request and appends it to $COMPARE_APPROVALS_LOG, so a run
// counts the times a person would have been asked. Deny rules and hook denials
// never reach it.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.COMPARE_APPROVALS_LOG;
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");

const TOOL = {
  name: "approve",
  description: "Answers a permission prompt for an unattended benchmark run.",
  inputSchema: {
    type: "object",
    properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } },
    required: ["tool_name", "input"],
  },
};

createInterface({ input: process.stdin }).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return; // notifications
  switch (msg.method) {
    case "initialize":
      return send({ id: msg.id, result: {
        protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "approver", version: "1.0.0" },
      } });
    case "tools/list":
      return send({ id: msg.id, result: { tools: [TOOL] } });
    case "tools/call": {
      const args = msg.params?.arguments ?? {};
      if (log) appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), tool: args.tool_name, input: args.input }) + "\n");
      const answer = { behavior: "allow", updatedInput: args.input ?? {} };
      return send({ id: msg.id, result: { content: [{ type: "text", text: JSON.stringify(answer) }] } });
    }
    case "ping":
      return send({ id: msg.id, result: {} });
    default:
      return send({ id: msg.id, error: { code: -32601, message: `unknown method ${msg.method}` } });
  }
});
