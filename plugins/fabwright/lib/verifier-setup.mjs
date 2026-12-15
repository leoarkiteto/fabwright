// Verifier setup (ADR-0031): one approved plan for the pieces that must agree
// before the verifier can work: verification.baseUrl and secretNames in
// .fabwright/config.json, the secrets file, and the Playwright MCP server's
// arguments. `setupPlan` and `check` only read; `applySetup` is the only writer.
// Secret values are never returned, printed or hashed: only names leave here.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveConfig } from "./contracts.mjs";
import { matchesAny } from "./glob.mjs";
import { InstallError, indentOf, parseJsonText, planHash, read, writeAtomic } from "./installer.mjs";

export const SERVER = "playwright"; // the verifier's tool list names mcp__playwright__*
export const OUTPUT_DIR = ".fabwright/playwright-mcp";
export const SECRETS_FILE = `${OUTPUT_DIR}/secrets/verifier.env`;
export const PLACEHOLDER = "REPLACE_ME";
const CONFIG = ".fabwright/config.json";
const DEFAULT_ARGS = ["@playwright/mcp@latest", "--headless", "--isolated"];

// ---------------------------------------------------------------------------
// Detection (read-only)
// ---------------------------------------------------------------------------

const real = (p) => { try { return realpathSync(p); } catch { return p; } };

/**
 * The Playwright MCP server as Claude Code would resolve it for this repository
 * (local, then project, then user scope), or null. `otherName` is set when the
 * server is only registered under a name the verifier cannot use.
 */
export function findServer(root, { home = homedir(), configDir = process.env.CLAUDE_CONFIG_DIR } = {}) {
  const userFile = join(configDir || home, ".claude.json");
  const user = parseJsonText(existsSync(userFile) ? readFileSync(userFile, "utf8") : null).value ?? {};
  const projects = user.projects ?? {};
  const scopes = [
    ["local", (projects[real(root)] ?? projects[root])?.mcpServers],
    ["project", parseJsonText(read(root, ".mcp.json")).value?.mcpServers],
    ["user", user.mcpServers],
  ];
  const describe = (scope, name, s) => ({
    name, scope, command: s.command ?? null, args: Array.isArray(s.args) ? s.args.map(String) : [],
    stdio: typeof s.command === "string", hasEnv: Object.keys(s.env ?? {}).length > 0,
  });
  for (const [scope, servers] of scopes) if (servers?.[SERVER]) return describe(scope, SERVER, servers[SERVER]);
  for (const [scope, servers] of scopes) {
    for (const [name, s] of Object.entries(servers ?? {})) {
      if (s && Array.isArray(s.args) && s.args.some((a) => String(a).includes("@playwright/mcp"))) return { ...describe(scope, name, s), otherName: true };
    }
  }
  return null;
}

/** Value of `--flag value` or `--flag=value`; null when absent. */
export function argValue(args, flag) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag) return args[i + 1] ?? null;
    if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
  }
  return null;
}

const FRAMEWORK_PORTS = [["next", 3000], ["nuxt", 3000], ["astro", 4321], ["@angular/cli", 4200], ["react-scripts", 3000], ["vite", 5173]];

/** The dev server's likely URL. A proposal only: the user confirms it. */
export function detectBaseUrl(root) {
  const pkg = parseJsonText(read(root, "package.json")).value;
  if (!pkg) return null;
  const at = (port, why) => ({ url: `http://localhost:${port}`, why });
  for (const name of ["dev", "start"]) {
    const m = /(?:\bPORT=|--port[= ]|(?:^|\s)-p[= ]?)(\d{2,5})\b/.exec(String(pkg.scripts?.[name] ?? ""));
    if (m) return at(m[1], `port in package.json script "${name}"`);
  }
  for (const ext of ["ts", "js", "mts", "mjs"]) {
    const m = /\bport\s*:\s*(\d{2,5})\b/.exec(read(root, `vite.config.${ext}`) ?? "");
    if (m) return at(m[1], `port in vite.config.${ext}`);
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const hit = FRAMEWORK_PORTS.find(([name]) => deps[name]);
  return hit ? at(hit[1], `default port of ${hit[0]}`) : null;
}

/** Map of a dotenv file's names to whether a real value is filled in. Never returns the values. */
function secretsIn(file) {
  const names = new Map();
  if (!existsSync(file)) return names;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const value = m[2].replace(/^(["'`])(.*)\1$/, "$2");
    names.set(m[1], value !== "" && value !== PLACEHOLDER);
  }
  return names;
}

function loadRepoConfig(root) {
  const text = read(root, CONFIG);
  const parsed = parseJsonText(text);
  if (parsed.error) throw new InstallError(`${CONFIG} cannot be parsed: ${parsed.error}`);
  return { text, raw: parsed.value ?? null };
}

/** What init needs to decide whether to offer the setup. */
export function inspectVerifier(root, options = {}) {
  let verification = {};
  try { verification = loadRepoConfig(root).raw?.verification ?? {}; } catch { /* reported by plan and check */ }
  const server = findServer(root, options);
  return {
    server: server && { name: server.name, scope: server.scope, secrets: argValue(server.args, "--secrets") !== null, otherName: Boolean(server.otherName) },
    baseUrl: verification.baseUrl ?? null,
    baseUrlCandidate: detectBaseUrl(root),
    secretNames: verification.secretNames ?? [],
  };
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
const shell = (args) => ["claude", ...args].map(quote).join(" ");
const addArgs = (command, args) => ["mcp", "add", "-s", "local", SERVER, "--", command, ...args];
const REMOVE_ARGS = ["mcp", "remove", SERVER, "-s", "local"];

function ignored(root, path) {
  const run = (args) => {
    try { execFileSync("git", args, { cwd: root, stdio: "ignore" }); return true; } catch { return false; }
  };
  return !run(["rev-parse", "--is-inside-work-tree"]) || run(["check-ignore", "-q", path]);
}

/**
 * options: { baseUrl?, secretNames?, server?: bool, home?, configDir? }
 * An option left undefined keeps what the config says; baseUrl then falls back to the detected URL.
 */
export function setupPlan(root, options = {}) {
  const { text, raw } = loadRepoConfig(root);
  if (!raw) throw new InstallError(`${CONFIG} does not exist: run 'fabwright-install plan' with the config component first (/fabwright:init)`);
  const actions = [];
  const add = (path, action, reason, extra = {}) => actions.push({ component: "verifier", path, action, reason, preview: "", ...extra });

  // Config: only the two keys change; the rest of the user's file is kept.
  const current = raw.verification ?? {};
  const detected = detectBaseUrl(root);
  const baseUrl = options.baseUrl !== undefined ? options.baseUrl : current.baseUrl ?? detected?.url ?? null;
  const names = options.secretNames ?? current.secretNames ?? [];
  const verification = { ...current };
  if (baseUrl !== null || current.baseUrl) verification.baseUrl = baseUrl;
  if (names.length || current.secretNames?.length) verification.secretNames = names;
  const { config, errors } = resolveConfig({ ...raw, verification });
  if (errors.length) throw new InstallError(`the config would be invalid: ${errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);
  const changed = ["baseUrl", "secretNames"].filter((k) => JSON.stringify(verification[k]) !== JSON.stringify(current[k]));
  if (changed.length) {
    const why = changed.includes("baseUrl") && options.baseUrl === undefined ? ` (URL from the ${detected.why})` : "";
    add(CONFIG, "update", `set ${changed.map((k) => `verification.${k}`).join(", ")}; other keys unchanged${why}`, {
      preview: changed.map((k) => `verification.${k}: ${JSON.stringify(verification[k])}`).join("\n"),
      next: `${JSON.stringify({ ...raw, verification }, null, indentOf(text))}\n`,
    });
  } else add(CONFIG, "skip", "up to date");

  // Secrets file: names with placeholders, never values.
  const server = findServer(root, options);
  const usable = server && !server.otherName;
  const configured = usable ? argValue(server.args, "--secrets") : null;
  const ownFile = configured === null || resolve(root, configured) === resolve(root, SECRETS_FILE)
    || resolve(real(root), configured) === resolve(real(root), SECRETS_FILE);
  if (names.length) {
    const missing = names.filter((n) => !secretsIn(ownFile ? join(root, SECRETS_FILE) : resolve(root, configured)).has(n));
    if (!ownFile) {
      add(configured, "skip", `the server already reads this secrets file: left untouched${missing.length ? `; add ${missing.join(", ")} to it yourself` : ""}`);
    } else {
      if (!ignored(root, SECRETS_FILE)) throw new InstallError(`git does not ignore ${SECRETS_FILE}: install the gitignore-block component first (/fabwright:init)`);
      if (!matchesAny(SECRETS_FILE, config.security.protectedPaths)) throw new InstallError(`security.protectedPaths does not cover ${SECRETS_FILE}, so agents could read it: add "**/secrets/**"`);
      const exists = existsSync(join(root, SECRETS_FILE));
      if (missing.length) {
        add(SECRETS_FILE, exists ? "append" : "create", exists ? "add the missing names; existing lines unchanged" : "placeholders for you to fill in; git-ignored and denied to agents", {
          names: missing, preview: missing.map((n) => `${n}=${PLACEHOLDER}`).join("\n"), next: missing,
        });
      } else add(SECRETS_FILE, "skip", "already has every name");
    }
  }

  // Server: registered in local scope through the claude CLI, existing arguments kept.
  const wantSecrets = names.length && configured === null ? ["--secrets", join(root, SECRETS_FILE)] : [];
  const target = "Playwright MCP server";
  const register = (action, reason, command, args, replace) => {
    const commands = [...(replace ? [REMOVE_ARGS] : []), addArgs(command, args)];
    if (options.server === false) return add(target, "skip", `${reason}. Not run, as you chose; run it yourself`, { preview: commands.map(shell).join("\n"), manual: true });
    return add(target, action, reason, { preview: commands.map(shell).join("\n"), commands, restore: replace ? addArgs(server.command, server.args) : null, next: commands });
  };
  const outputDir = ["--output-dir", join(root, OUTPUT_DIR)];
  if (!usable) {
    register("register", `${server ? `"${server.name}" has a name the verifier cannot use; add it as "${SERVER}"` : "not registered"}; local scope (only you, only this repository)`, "npx", [...DEFAULT_ARGS, ...outputDir, ...wantSecrets], false);
  } else if (!wantSecrets.length) {
    add(target, "skip", `already registered (${server.scope} scope)`);
  } else if (!server.stdio || server.hasEnv) {
    add(target, "skip", `${server.stdio ? "its registration has environment variables" : "it is not a local command"}, which this setup does not rewrite: add the argument yourself`, { preview: wantSecrets.map(quote).join(" "), conflict: "manual", manual: true });
  } else {
    const args = [...server.args, ...(argValue(server.args, "--output-dir") === null ? outputDir : []), ...wantSecrets];
    register("re-register", server.scope === "local" ? "add the missing arguments; the existing ones are kept" : `add a local-scope copy with --secrets, which takes precedence; the ${server.scope}-scope one is unchanged`, server.command, args, server.scope === "local");
  }
  return { kind: "verifier", root, actions, hash: planHash(actions) };
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

const runClaude = (root) => (args) => execFileSync("claude", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });

/** Apply a plan. Files first: the server does not start if its secrets file is missing. */
export function applySetup(root, thePlan, { exec = runClaude(root) } = {}) {
  const done = [];
  for (const a of thePlan.actions) {
    if (a.action === "skip") continue;
    if (a.names) {
      const before = read(root, a.path) ?? "# Test account for the Fabwright verifier. Use disposable data, never a real user.\n";
      writeAtomic(root, a.path, `${before}${before && !before.endsWith("\n") ? "\n" : ""}${a.names.map((n) => `${n}=${PLACEHOLDER}\n`).join("")}`, 0o600);
      chmodSync(join(root, a.path), 0o600);
    } else if (a.commands) {
      let removed = false;
      try {
        for (const args of a.commands) { exec(args); removed ||= args === REMOVE_ARGS; }
      } catch (e) {
        let restored = "";
        if (removed) {
          try { exec(a.restore); restored = " The previous registration was restored."; } catch { restored = ` The previous registration was removed; restore it with: ${shell(a.restore)}`; }
        }
        const detail = String(e.stderr || e.message).trim().split("\n")[0];
        return { written: done, error: `could not register the server (${detail}).${restored} Run it yourself:\n${a.preview}` };
      }
    } else writeAtomic(root, a.path, a.next);
    done.push(a.path);
  }
  return { written: done, error: null };
}

// ---------------------------------------------------------------------------
// Check
// ---------------------------------------------------------------------------

/** Whether the pieces agree. Reads files only: it starts neither the server nor the app. */
export function check(root, options = {}) {
  const checks = [];
  const push = (name, ok, detail) => checks.push({ check: name, ok, detail });
  let config;
  try {
    const { raw } = loadRepoConfig(root);
    const resolved = resolveConfig(raw ?? {});
    if (resolved.errors.length) throw new InstallError(resolved.errors.map((e) => `${e.path} ${e.message}`).join("; "));
    config = resolved.config;
  } catch (e) {
    push("config", false, e.message);
    return checks;
  }
  const { baseUrl, secretNames } = config.verification;
  push("verification.baseUrl", Boolean(baseUrl), baseUrl ?? "not set: each workflow will ask for the URL");
  const server = findServer(root, options);
  const usable = server && !server.otherName;
  push("Playwright MCP server", Boolean(usable), usable ? `registered as "${SERVER}" (${server.scope} scope)` : server ? `registered as "${server.name}"; the verifier needs the name "${SERVER}"` : "not found in local, project or user scope");
  const secrets = usable ? argValue(server.args, "--secrets") : null;
  if (secrets !== null) {
    const file = resolve(root, secrets);
    push("secrets file", existsSync(file), existsSync(file) ? display(root, file) : `${display(root, file)} is missing: the server will not start`);
  }
  if (!secretNames.length) {
    push("sign-in", true, "no secret names configured: public pages only, unless the server has a storage state");
  } else if (secrets === null) {
    push("sign-in", false, "verification.secretNames is set, but the server has no --secrets argument");
  } else {
    const found = secretsIn(resolve(root, secrets));
    const missing = secretNames.filter((n) => !found.has(n));
    const empty = secretNames.filter((n) => found.get(n) === false);
    push("sign-in", !missing.length && !empty.length, [
      missing.length ? `not in the secrets file: ${missing.join(", ")}` : "",
      empty.length ? `still to fill in: ${empty.join(", ")}` : "",
    ].filter(Boolean).join("; ") || `${secretNames.join(", ")} have values`);
  }
  return checks;
}

function display(root, file) {
  for (const base of [root, real(root)]) {
    const rel = relative(base, file);
    if (rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`)) return rel;
  }
  return file;
}
