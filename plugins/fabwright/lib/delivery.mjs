// Delivery (ADR-0033): a completed workflow becomes a branch, one commit, a
// push and a pull request. `planDelivery` reads only; `executeDelivery` runs a
// plan the user approved by its hash, and records each step as it succeeds so
// that a rerun plans only what is left.

import { unattendedNotice } from "./autonomy.mjs";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { git, gitStatus, run } from "./git.mjs";
import { matchesAny } from "./glob.mjs";
import { isProtected } from "./hooks.mjs";
import { DISCOVERY_DOCS } from "./providers.mjs";

export class DeliveryError extends Error {}

const sha = (s) => createHash("sha256").update(s).digest("hex");
const NETWORK_TIMEOUT = 120_000;

export const SUBJECT_MAX = 100;
export const BODY_MAX = 10_000;
export const PR_BODY_MAX = 60_000;
export const DELIVERY_MARKER = "<!-- fabwright:delivery -->";

/** Folder for the delivery's own files: the stored input, the commit message and the PR body. */
export const deliveryDir = (m) => `.fabwright/workflows/${m.id}/delivery`;

// ------------------------------------------------------------------ input

/**
 * Check the orchestrator's input: { subject?, body?, title?, prBody?, include? }.
 * Returns a list of error strings (empty when valid).
 */
export function inputErrors(input) {
  const errors = [];
  if (input === null || typeof input !== "object" || Array.isArray(input)) return ["input must be a JSON object"];
  const known = new Set(["subject", "body", "title", "prBody", "include"]);
  for (const k of Object.keys(input)) if (!known.has(k)) errors.push(`unknown key "${k}"`);
  const line = (k, max) => {
    if (input[k] === undefined) return;
    if (typeof input[k] !== "string" || !input[k].trim()) errors.push(`${k} must be a non-empty string`);
    else if (input[k].length > max) errors.push(`${k} is longer than ${max} characters`);
    else if (/[\u0000-\u001f\u007f]/.test(input[k])) errors.push(`${k} must be one line without control characters`);
  };
  const text = (k, max) => {
    if (input[k] === undefined) return;
    if (typeof input[k] !== "string" || !input[k].trim()) errors.push(`${k} must be a non-empty string`);
    else if (input[k].length > max) errors.push(`${k} is longer than ${max} characters`);
    else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input[k])) errors.push(`${k} has control characters`);
  };
  line("subject", SUBJECT_MAX);
  line("title", 256);
  text("body", BODY_MAX);
  text("prBody", PR_BODY_MAX);
  if (input.include !== undefined) {
    if (!Array.isArray(input.include) || input.include.some((p) => typeof p !== "string" || !p || p.startsWith("/") || p.split("/").includes(".."))) {
      errors.push("include must be a list of repository-relative paths");
    }
  }
  return errors;
}

// ----------------------------------------------------------- final report

/** `## ` sections of a Markdown report, by heading text. */
export function reportSections(text) {
  const sections = new Map();
  let current = null;
  for (const line of text.split("\n")) {
    const h = /^## (.+?)\s*$/.exec(line);
    if (h) {
      current = h[1];
      sections.set(current, []);
    } else if (current) sections.get(current).push(line);
  }
  return new Map([...sections].map(([k, v]) => [k, v.join("\n").trim()]));
}

const PR_SECTIONS = ["Outcome", "Requirements and acceptance", "Validation (actually executed)", "Observed in the running app (agent check, not a test)", "Review", "When you open the PR", "Open issues and follow-ups"];
const NOT_IN_PR = new Set(["Request", "Follow-up status", "Delivery"]);

/**
 * The PR body, built from the final report. The template's English headings
 * are picked in order; a report written with other headings is used whole,
 * without the request (the ticket text stays in the tracker) and the sections
 * Fabwright appends.
 */
export function prBodyFromReport(report, m) {
  const sections = reportSections(report);
  const picked = PR_SECTIONS.filter((h) => sections.get(h));
  const parts = picked.length >= 2
    ? picked.map((h) => `## ${h}\n\n${sections.get(h)}`)
    : [...sections].filter(([h, v]) => v && !NOT_IN_PR.has(h)).map(([h, v]) => `## ${h}\n\n${v}`);
  const footer = `\n\n---\nFabwright workflow \`${m.id}\` (${m.mode.replace("_", "-").toUpperCase()}).`;
  let body = parts.join("\n\n");
  const room = PR_BODY_MAX - footer.length;
  if (body.length > room) body = `${body.slice(0, room - 80).replace(/\n[^\n]*$/, "")}\n\n_(cut: the full report is in the workflow's final-report.md)_`;
  return body + footer;
}

/** The commit subject and body Fabwright proposes when the orchestrator gives none. */
export function defaultMessage(m, report) {
  const subject = `${m.ref ? `${m.ref}: ` : ""}${m.title}`.replace(/\s+/g, " ").trim().slice(0, SUBJECT_MAX);
  const outcome = reportSections(report).get("Outcome") ?? "";
  const body = `${outcome ? `${outcome.slice(0, BODY_MAX - 200)}\n\n` : ""}Fabwright workflow: ${m.id}`;
  return { subject, body };
}

/** The final report with its Delivery section added, or replaced when a rerun changed it. */
export function withDeliverySection(text, d) {
  const lines = [
    `- Branch: \`${d.branch}\`${d.createdBranch ? ` (created from \`${d.base ?? "a detached HEAD"}\`)` : ""}`,
    d.commit ? `- Commit: \`${d.commit.slice(0, 12)}\`` : null,
    d.pushed ? `- Pushed to: \`${d.remote}\`` : `- Not pushed yet`,
    d.pullRequest?.url ? `- Pull request: ${d.pullRequest.url}${d.pullRequest.draft ? " (draft)" : ""}` : `- Pull request: ${d.pullRequest?.provider === "none" ? "not opened by Fabwright; the title and body are in delivery/pr-body.md" : "not opened yet"}`,
    d.approvedBy === "policy" ? "- Delivery approved by policy, not by a person (ADR-0042)" : null,
  ].filter(Boolean);
  const section = `## Delivery\n${DELIVERY_MARKER}\n\nWritten by Fabwright when the workflow was delivered (ADR-0033).\n\n${lines.join("\n")}\n`;
  const trimmed = text.replace(/\s*$/, "");
  const at = trimmed.indexOf(`## Delivery\n${DELIVERY_MARKER}`);
  if (at === -1) return `${trimmed}\n\n${section}`;
  const after = trimmed.slice(at + 1);
  const next = after.search(/\n## /);
  return `${trimmed.slice(0, at)}${section}${next === -1 ? "" : `\n${after.slice(next + 1)}\n`}`;
}

// ------------------------------------------------------------- git facts

/** Host and path of a remote URL (scp-like, ssh://, https://), or null for a local path. */
export function parseRemote(url) {
  const strip = (p) => p.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    try {
      const u = new URL(url);
      if (u.protocol === "file:" || !u.hostname) return null;
      return { host: u.hostname.toLowerCase(), path: strip(decodeURIComponent(u.pathname)) };
    } catch {
      return null;
    }
  }
  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(url);
  if (scp && !/^[A-Za-z]$/.test(scp[1])) return { host: scp[1].toLowerCase(), path: strip(scp[2]) };
  return null;
}

/** The remote's default branch from refs/remotes/<remote>/HEAD, or null. Reads only local refs. */
export function defaultBranch(root, remote) {
  const r = git(root, ["symbolic-ref", "--short", "-q", `refs/remotes/${remote}/HEAD`]);
  return r.ok && r.out.startsWith(`${remote}/`) ? r.out.slice(remote.length + 1) : null;
}

const branchPattern = (p) => new RegExp(`^${p.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);

/** The new branch's name from the configured templates, lowercased. */
export function branchName(m, delivery) {
  const slug = m.id.replace(/^wf-\d{8}-/, "");
  const template = m.ref ? delivery.branchName.withRef : delivery.branchName.withoutRef;
  return template.replace(/\{(ref|slug|id)\}/g, (_, k) => ({ ref: m.ref, slug, id: m.id })[k]).toLowerCase();
}

/** Repository-relative paths the workflow's tasks declared: every report's filesChanged. */
function declaredFiles(root, m) {
  const files = new Set();
  const unreadable = [];
  for (const t of m.tasks) {
    for (const rel of t.reports ?? []) {
      try {
        for (const f of JSON.parse(readFileSync(join(root, rel), "utf8")).filesChanged ?? []) files.add(f.path);
      } catch {
        unreadable.push(rel);
      }
    }
  }
  return { files, unreadable };
}

/** What a path holds now, so a plan changes when a file does. */
function fileState(root, path) {
  const abs = join(root, path);
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) return `link:${sha(readlinkSync(abs)).slice(0, 16)}`;
    return sha(readFileSync(abs)).slice(0, 16);
  } catch {
    return existsSync(abs) ? "unreadable" : "deleted";
  }
}

// -------------------------------------------------------------- provider

function resolveProvider(setting, remoteUrl, notes, problems) {
  if (setting === "none") return { provider: "none" };
  const remote = remoteUrl ? parseRemote(remoteUrl) : null;
  const guess = remote ? (/(^|\.)github\.com$|github/.test(remote.host) ? "gh" : /gitlab/.test(remote.host) ? "glab" : null) : null;
  const provider = setting === "auto" ? guess : setting;
  const fail = (why) => {
    if (setting === "auto") {
      notes.push(`no pull request: ${why} (delivery.pullRequest: auto); the title and body are printed to paste`);
      return { provider: "none" };
    }
    problems.push(`delivery.pullRequest is ${setting}, but ${why}`);
    return { provider: setting };
  };
  if (!remote) return fail(`the remote ${remoteUrl ? `URL ${remoteUrl} names no host` : "is missing"}`);
  if (!provider) return fail(`${remote.host} is neither GitHub nor GitLab`);
  const auth = run(provider, ["auth", "status", "--hostname", remote.host], { timeout: 30_000 });
  if (auth.missing) return fail(`${provider} is not installed`);
  if (!auth.ok) return fail(`${provider} is not signed in to ${remote.host} (run \`${provider} auth login --hostname ${remote.host}\`)`);
  const repo = provider === "gh" ? `${remote.host}/${remote.path}` : `https://${remote.host}/${remote.path}`;
  return { provider, host: remote.host, repo };
}

/** An open PR for the branch, found with gh; null when none or when the provider cannot tell. */
function existingPullRequest(pr, branch) {
  if (pr.provider !== "gh") return null;
  const r = run("gh", ["pr", "view", branch, "--repo", pr.repo, "--json", "url,state"], { timeout: 30_000 });
  if (!r.ok) return null;
  try {
    const v = JSON.parse(r.out);
    return v.state === "OPEN" && typeof v.url === "string" ? v.url : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ plan

/**
 * Everything delivery would do, without doing any of it. `problems` must be
 * empty for the plan to run; `hash` changes when anything it would do changes.
 */
export function planDelivery({ root, m, config, input = {} }) {
  if (m.status !== "completed") throw new DeliveryError(`${m.id} is ${m.status}; only a completed workflow can be delivered`);
  const d = config.delivery;
  const prior = m.delivery ?? {};
  const problems = [];
  const notes = [];

  const head = git(root, ["rev-parse", "HEAD"]);
  // Say what git said: "not a git repository" and "git cannot run here" (a sandbox) need different fixes.
  if (!head.ok) throw new DeliveryError(`cannot read HEAD: ${head.err || "git failed"}. Delivery needs git to run here, in a repository with at least one commit`);
  const current = git(root, ["symbolic-ref", "--short", "-q", "HEAD"]).out || null;
  const remoteUrlR = git(root, ["remote", "get-url", d.remote]);
  const remoteUrl = remoteUrlR.ok ? remoteUrlR.out : null;
  if (!remoteUrl) problems.push(`there is no git remote named ${d.remote} (delivery.remote)`);
  const defBranch = defaultBranch(root, d.remote);
  if (!defBranch) notes.push(`the default branch of ${d.remote} is unknown here (\`git remote set-head ${d.remote} --auto\` records it); main and master are treated as protected`);
  const protectedList = [...(defBranch ? [defBranch] : ["main", "master"]), ...d.protectedBranches];
  const isProtectedBranch = (b) => protectedList.some((p) => branchPattern(p).test(b));

  // Branch.
  let branch;
  let createBranch = false;
  let base = null;
  if (prior.commit) {
    branch = prior.branch;
    base = prior.base ?? null;
    if (current !== branch) problems.push(`the delivery commit ${prior.commit.slice(0, 12)} is on ${branch}, but ${current ?? "a detached HEAD"} is checked out; check out ${branch} to continue`);
    else if (!git(root, ["merge-base", "--is-ancestor", prior.commit, "HEAD"]).ok) problems.push(`${branch} no longer contains the delivery commit ${prior.commit.slice(0, 12)}`);
  } else if (!current || isProtectedBranch(current)) {
    createBranch = true;
    branch = branchName(m, d);
    base = current;
    if (!git(root, ["check-ref-format", "--branch", branch]).ok) problems.push(`"${branch}" is not a valid branch name (delivery.branchName)`);
    else if (git(root, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]).ok) problems.push(`a branch named ${branch} already exists; check it out to deliver there, or change the ref (fabwright-state ref) or delivery.branchName`);
    if (isProtectedBranch(branch)) problems.push(`the new branch name ${branch} is a protected branch`);
  } else {
    branch = current;
    base = defBranch;
  }

  // Files.
  const files = [];
  const undeclared = [];
  const preexistingTouched = [];
  const neverStaged = [];
  let skippedPreexisting = 0;
  if (!prior.commit) {
    const status = gitStatus(root, { untracked: "all" });
    if (!status) throw new DeliveryError(`git status failed: ${git(root, ["status", "--porcelain"]).err || "no output"}`);
    const { files: declared, unreadable } = declaredFiles(root, m);
    for (const rel of unreadable) notes.push(`could not read the worker report ${rel}; files only it named are treated as undeclared`);
    const scopes = m.tasks.flatMap((t) => t.scope?.files ?? []);
    // Discovery writes these before there are tasks, so no task declares them (ADR-0043).
    const discovered = m.providers?.discovery?.status === "completed" ? DISCOVERY_DOCS : [];
    const isDeclared = (p) => declared.has(p) || matchesAny(p, scopes) || matchesAny(p, discovered);
    const pre = m.preexisting;
    if (!pre) notes.push("this workflow recorded no pre-existing changes (created before delivery existed, outside git, or too many to record); every changed file outside the tasks' scopes is listed as undeclared");
    const wasThere = (p) => pre?.some((x) => x === p || (x.endsWith("/") && p.startsWith(x))) ?? false;
    const include = new Set(input.include ?? []);
    for (const p of status.all) {
      if (isProtected(p, config)) neverStaged.push(p);
      else if (include.has(p)) files.push(p);
      else if (wasThere(p)) (isDeclared(p) ? preexistingTouched.push(p) : skippedPreexisting++);
      else if (isDeclared(p)) files.push(p);
      else undeclared.push(p);
    }
    for (const p of include) {
      if (isProtected(p, config) || /(^|\/)\.fabwright(\/|$)/.test(p)) problems.push(`${p} is never committed by delivery (security.protectedPaths or .fabwright/)`);
      else if (!status.all.includes(p)) problems.push(`include: ${p} has no uncommitted change`);
    }
    if (!files.length) problems.push("nothing to commit: no uncommitted change belongs to this workflow");
  }

  // Message and pull request text.
  const reportPath = m.artifacts.finalReport;
  let report = "";
  try {
    report = readFileSync(join(root, reportPath), "utf8");
  } catch {
    problems.push(`cannot read the final report ${reportPath}`);
  }
  const proposed = defaultMessage(m, report);
  const subject = input.subject ?? proposed.subject;
  const body = input.body ?? proposed.body;
  const title = input.title ?? subject;
  // The notice is not part of the input, so the text given for the body cannot leave it out (ADR-0042).
  const notice = unattendedNotice(m);
  const prBody = `${notice ? `${notice}\n\n` : ""}${input.prBody ?? prBodyFromReport(report, m)}`;

  // Steps.
  const pr = prior.pullRequest?.url ? { provider: prior.pullRequest.provider } : resolveProvider(d.pullRequest, remoteUrl, notes, problems);
  const steps = [];
  if (!prior.commit) {
    if (createBranch) steps.push("branch");
    steps.push("commit");
  }
  if (!prior.pushed) {
    if (branch && isProtectedBranch(branch)) problems.push(`delivery never pushes to the protected branch ${branch}`);
    steps.push("push");
  }
  let existingPr = null;
  if (!prior.pullRequest?.url && pr.provider !== "none") {
    existingPr = prior.pushed || !createBranch ? existingPullRequest(pr, branch) : null;
    steps.push(existingPr ? "link-pr" : "pr");
  }

  const fileStates = files.sort().map((p) => [p, fileState(root, p)]);
  const plan = {
    workflow: m.id,
    head: head.out,
    current,
    branch,
    createBranch,
    base,
    defaultBranch: defBranch,
    remote: d.remote,
    remoteUrl,
    files: files.sort(),
    undeclared: undeclared.sort(),
    preexistingTouched: preexistingTouched.sort(),
    neverStaged: neverStaged.sort(),
    skippedPreexisting,
    message: { subject, body },
    pullRequest: { provider: pr.provider, repo: pr.repo ?? null, draft: d.draft, title, body: prBody, existing: existingPr },
    steps,
    notes,
    problems,
  };
  plan.hash = sha(JSON.stringify([plan.head, current, branch, createBranch, base, d.remote, remoteUrl, fileStates, subject, body, pr.provider, pr.repo ?? null, d.draft, title, sha(prBody), existingPr, steps])).slice(0, 12);
  return plan;
}

/** The plan as the user reads it before approving. */
export function formatPlan(plan, m) {
  const out = [`Delivery plan for ${m.id} (hash ${plan.hash})`];
  if (!plan.steps.length) out.push("", "Nothing left to do: this workflow is delivered.");
  const step = (s) => plan.steps.includes(s);
  if (step("branch")) out.push(`- Create branch ${plan.branch} from ${plan.current ?? "the detached HEAD"} (${plan.current ? "a protected branch" : "no branch checked out"}).`);
  else if (step("commit")) out.push(`- Commit on the current branch ${plan.branch}.`);
  if (step("commit")) {
    out.push(`- Commit ${plan.files.length} file(s):`, ...plan.files.map((f) => `    ${f}`));
    out.push(`  Message: ${plan.message.subject}`, ...plan.message.body.split("\n").map((l) => `    ${l}`));
  }
  if (step("push")) out.push(`- Push ${plan.branch} to ${plan.remote} (${plan.remoteUrl ?? "no URL"}), without force.`);
  if (step("pr")) out.push(`- Open a ${plan.pullRequest.draft ? "draft " : ""}pull request with ${plan.pullRequest.provider} on ${plan.pullRequest.repo}${plan.base ? ` into ${plan.base}` : ""}: "${plan.pullRequest.title}". Body: see below.`);
  if (step("link-pr")) out.push(`- Record the open pull request ${plan.pullRequest.existing}; the push updates it.`);
  if (plan.pullRequest.provider === "none" && plan.steps.length) out.push("- No pull request: the title and body below are printed to paste.");
  if (plan.undeclared.length) out.push("", "Not committed: changed after the workflow started, but no task declared them. Add one with --include if it belongs to this change:", ...plan.undeclared.map((f) => `    ${f}`));
  if (plan.preexistingTouched.length) out.push("", "Not committed: a task changed these, but they already had uncommitted changes before the workflow; --include commits the whole file:", ...plan.preexistingTouched.map((f) => `    ${f}`));
  if (plan.neverStaged.length) out.push("", "Never committed (security.protectedPaths):", ...plan.neverStaged.map((f) => `    ${f}`));
  if (plan.skippedPreexisting) out.push("", `${plan.skippedPreexisting} other path(s) that already had changes before the workflow are left as they are.`);
  if (plan.notes.length) out.push("", "Notes:", ...plan.notes.map((n) => `- ${n}`));
  if (plan.problems.length) out.push("", "Cannot run until these are fixed:", ...plan.problems.map((p) => `- ${p}`));
  if (step("pr") || (plan.pullRequest.provider === "none" && plan.steps.length)) out.push("", `Pull request title: ${plan.pullRequest.title}`, "Pull request body:", "", plan.pullRequest.body);
  if (!plan.problems.length && plan.steps.length) out.push("", `To run it after the user approves: fabwright-state deliver ${m.id} --approve ${plan.hash}`);
  if (!plan.problems.length && plan.steps.length && m.autonomy) out.push(`Unattended: fabwright-state deliver ${m.id} --by-policy ${plan.hash}; it is refused when the policy does not cover this delivery`);
  return out.join("\n");
}

// --------------------------------------------------------------- execute

/**
 * Run an approved plan step by step. `record(patch)` saves the manifest's
 * `delivery` after each step and returns the saved manifest; `write(rel, text)`
 * writes a file in the repository. On a failure the steps done so far stay
 * recorded, the error is recorded, and a DeliveryError names the step.
 */
export function executeDelivery({ root, m, plan, record, write, approvedBy = "user" }) {
  const dir = deliveryDir(m);
  let manifest = m;
  const save = (patch) => (manifest = record(patch));
  const fail = (step, why) => {
    save({ error: `${step}: ${why}` });
    throw new DeliveryError(`delivery stopped at ${step}: ${why}${manifest.delivery?.commit ? `\nDone so far is recorded; fix the cause and run fabwright-state deliver ${m.id} again to plan the rest.` : ""}`);
  };
  const base = { approvedBy, ref: m.ref, branch: plan.branch, base: plan.base ?? undefined, remote: plan.remote, createdBranch: plan.createBranch || Boolean(m.delivery?.createdBranch) };

  for (const step of plan.steps) {
    if (step === "branch") {
      const r = git(root, ["switch", "-c", plan.branch]);
      if (!r.ok) fail("branch", r.err);
      save(base);
    } else if (step === "commit") {
      const msgRel = `${dir}/commit-message.txt`;
      write(msgRel, `${plan.message.subject}\n\n${plan.message.body}\n`);
      const add = git(root, ["add", "-A", "--", ...plan.files]);
      if (!add.ok) fail("commit", `git add failed: ${add.err}`);
      const c = git(root, ["commit", "--file", join(root, msgRel), "--", ...plan.files], { timeout: 600_000 });
      if (!c.ok) {
        git(root, ["reset", "-q", "--", ...plan.files]);
        fail("commit", `git commit failed (a pre-commit hook, or no author configured?): ${c.err || c.out}`);
      }
      save({ ...base, commit: git(root, ["rev-parse", "HEAD"]).out });
    } else if (step === "push") {
      const p = git(root, ["push", "-u", plan.remote, plan.branch], { timeout: NETWORK_TIMEOUT });
      if (!p.ok) fail("push", p.err);
      save({ ...base, pushed: true });
    } else if (step === "link-pr") {
      save({ ...base, pullRequest: { provider: plan.pullRequest.provider, url: plan.pullRequest.existing } });
    } else if (step === "pr") {
      const bodyRel = `${dir}/pr-body.md`;
      write(bodyRel, plan.pullRequest.body);
      const bodyFile = join(root, bodyRel);
      const { provider, repo, draft, title } = plan.pullRequest;
      const args = provider === "gh"
        ? ["pr", "create", "--repo", repo, "--head", plan.branch, "--title", title, "--body-file", bodyFile, ...(plan.base ? ["--base", plan.base] : []), ...(draft ? ["--draft"] : [])]
        : ["mr", "create", "--repo", repo, "--source-branch", plan.branch, "--title", title, "--description-file", bodyFile, "--push=false", "--yes", ...(plan.base ? ["--target-branch", plan.base] : []), ...(draft ? ["--draft"] : [])];
      const r = run(provider, args, { cwd: root, timeout: NETWORK_TIMEOUT });
      if (!r.ok) fail("pull request", r.err || r.out);
      const url = [...r.out.matchAll(/https?:\/\/\S+/g)].map((x) => x[0]).pop();
      if (!url) fail("pull request", `${provider} printed no URL: ${r.out}`);
      save({ ...base, pullRequest: { provider, url, draft } });
    }
  }
  if (plan.pullRequest.provider === "none" && !manifest.delivery?.pullRequest) {
    write(`${dir}/pr-body.md`, plan.pullRequest.body);
    save({ ...base, pullRequest: { provider: "none", draft: plan.pullRequest.draft } });
  }
  return save({ ...base, error: null });
}
