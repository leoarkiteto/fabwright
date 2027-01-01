// The autonomy policy (ADR-0042): who may approve what in an unattended run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { handle } from "../plugins/fabwright/lib/hook-main.mjs";
import { autonomyEnabled, autonomyPath, setAutonomy } from "../plugins/fabwright/lib/approvals.mjs";
import { DIMENSIONS, classify } from "../plugins/fabwright/lib/classify.mjs";
import { loadDefaults } from "../plugins/fabwright/lib/contracts.mjs";
import * as S from "../plugins/fabwright/lib/state.mjs";

const CLI = new URL("../plugins/fabwright/bin/fabwright-state", import.meta.url).pathname;
const config = loadDefaults();
const TASK = { id: "T1", title: "t", role: "backend-worker", dependsOn: [], status: "pending", scope: { files: ["src/**"] }, acceptanceCriteria: ["a"] };

/** A classification whose score total picks the mode. */
function classification(mode, extra = {}) {
  const scores = Object.fromEntries(DIMENSIONS.map((d) => [d, 0]));
  const points = { quick: 0, standard: 6, full_spec: 14 }[mode];
  let left = points;
  for (const d of DIMENSIONS.filter((x) => x !== "architecturalImpact")) {
    scores[d] = Math.min(2, left);
    left -= scores[d];
  }
  return classify({ scores, confidence: "high", rationale: "r", ...extra }, config);
}

/** A workflow in planning (or classifying, for quick), with its plan recorded. */
function planned({ mode = "standard", autonomy = true, ...extra } = {}) {
  let m = S.createWorkflow({ title: "t", request: "r", config, autonomy });
  m = S.setClassification(m, classification(mode, extra));
  if (m.mode !== "quick") m = S.transition(m, "planning", { reason: "x" }, config);
  m = S.setTasks(m, [TASK]);
  m.artifacts.plan = `.fabwright/workflows/${m.id}/plan.md`;
  return m;
}
const execute = (m, opts = {}) => S.transition(m, "executing", { reason: "x", ...opts }, config);

test("without autonomy nothing changes: no record is needed and the policy approves nothing", () => {
  const m = planned({ autonomy: false });
  assert.equal(execute(m).status, "executing");
  assert.equal("autonomy" in m, false);
  assert.throws(() => S.policyApprovePlan(m), /not started with autonomy/);
});

test("an unattended STANDARD plan needs an approval on record, the policy's or the user's", () => {
  const m = planned();
  assert.throws(() => execute(m), /plan is not approved: run fabwright-state policy-approve/);
  const byPolicy = execute(S.policyApprovePlan(m));
  assert.equal(byPolicy.planApproval.by, "policy");
  assert.equal(byPolicy.history.at(-1).approvedBy, "policy");
  const byUser = execute(m, { userApproved: true });
  assert.equal(byUser.planApproval.by, "user");
  assert.equal(byUser.history.at(-1).approvedBy, "user");
});

test("the policy leaves these plans to the user", () => {
  const cases = [
    [planned({ confidence: "low" }), /low confidence/],
    [planned({ securityAreas: ["authentication"] }), /security areas \(authentication\)/],
    [planned({ mode: "full_spec", forceMode: "standard", forceReason: "the issue said so" }), /suggested full_spec/],
    [S.block(planned(), "user_input", "which colour?"), /waits for user_input/],
  ];
  for (const [m, why] of cases) {
    assert.throws(() => S.policyApprovePlan(m), why);
    if (!m.blockedOn) assert.throws(() => execute(m), /the user must approve this one/);
    assert.equal(execute(m, { userApproved: true }).status, "executing");
  }
});

test("a changed plan or classification needs a new approval", () => {
  const m = S.policyApprovePlan(planned());
  assert.equal(S.setTasks(m, [{ ...TASK, title: "other" }]).planApproval, undefined);
  const replanning = S.transition(execute(m), "replanning", { reason: "x" }, config);
  assert.equal(S.setClassification(replanning, classification("standard")).planApproval, undefined);
});

test("an unattended QUICK workflow starts alone, unless the user must decide", () => {
  assert.equal(execute(planned({ mode: "quick" })).status, "executing");
  const risky = planned({ mode: "quick", securityAreas: ["data"] });
  assert.match(S.nextAction(risky, config).detail, /user must approve: .*security areas/);
  assert.throws(() => execute(risky), /the user must approve this one/);
  assert.equal(execute(risky, { userApproved: true }).planApproval.by, "user");
});

test("the final report says when a policy approved the plan", () => {
  const m = execute(S.policyApprovePlan(planned()));
  assert.ok(S.finalReportFailures(m, "# Report").some((f) => /approved by policy/.test(f)));
  assert.ok(!S.finalReportFailures(m, "The plan was approved by policy.").some((f) => /approved by policy/.test(f)));
});

// ------------------------------------------------------------ the switch

const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), "fabwright-autonomy-")));
const gitIn = (cwd) => (...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function cli(root, args, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  delete env.CLAUDE_PROJECT_DIR;
  if (!extraEnv.CLAUDECODE) delete env.CLAUDECODE;
  const r = spawnSync(CLI, [...args, "--root", root], { encoding: "utf8", env });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

test("autonomy is switched on per checkout, outside Claude Code, and a clone does not bring it", () => {
  const dir = scratch();
  try {
    const origin = join(dir, "origin");
    mkdirSync(join(origin, ".fabwright"), { recursive: true });
    writeFileSync(join(origin, ".fabwright/config.json"), JSON.stringify({ schemaVersion: 1 }));
    const git = gitIn(origin);
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "initial");
    assert.match(cli(origin, ["autonomy"]).out, /is off/);
    const inside = cli(origin, ["autonomy", "on"], { CLAUDECODE: "1" });
    assert.equal(inside.code, 1);
    assert.match(inside.err, /outside Claude Code/);
    assert.equal(autonomyEnabled(origin), false);

    const before = JSON.parse(cli(origin, ["new", "--title", "Before", "--request", "r", "--json"]).out).id;
    assert.equal(cli(origin, ["autonomy", "on"]).code, 0);
    assert.match(cli(origin, ["policy-approve", before, "plan"]).err, /not started with autonomy/);
    const during = cli(origin, ["new", "--title", "During", "--request", "r"]);
    assert.match(during.err, /autonomy is enabled/);

    git("clone", "-q", origin, join(dir, "clone"));
    assert.equal(autonomyEnabled(join(dir, "clone")), false);
    assert.equal(cli(origin, ["autonomy", "off"], { CLAUDECODE: "1" }).code, 0, "anyone may turn it off");
    assert.equal(existsSync(autonomyPath(origin)), false);
    assert.match(cli(origin, ["policy-approve", during.out, "plan"]).err, /not enabled in this checkout/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("outside git autonomy cannot be enabled", () => {
  const dir = scratch();
  try {
    mkdirSync(join(dir, ".fabwright"));
    assert.match(cli(dir, ["autonomy", "on"]).err, /needs a git repository/);
    assert.equal(autonomyEnabled(dir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the hook denies the model the switch and its record, and not the rest", async () => {
  const root = scratch();
  try {
    mkdirSync(join(root, ".fabwright"));
    const decide = async (tool_name, tool_input) => {
      const { stdout } = await handle("pre-tool-use", { cwd: root, tool_name, tool_input }, {});
      return stdout ? JSON.parse(stdout).hookSpecificOutput.permissionDecision : null;
    };
    for (const command of ["fabwright-state autonomy on", "/x/bin/fabwright-state --root . autonomy on", "npm test && fabwright-state autonomy --json on"]) {
      assert.equal(await decide("Bash", { command }), "deny", command);
    }
    for (const command of ["fabwright-state autonomy", "fabwright-state autonomy off", "fabwright-state deliver wf-1 --by-policy abc", "fabwright-state policy-approve wf-1 plan", "grep -rn 'fabwright-state autonomy on' docs"]) {
      assert.equal(await decide("Bash", { command }), null, command);
    }
    assert.equal(await decide("Write", { file_path: join(root, ".git/fabwright/autonomy.json") }), "deny");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// -------------------------------------------------------------- delivery

/** A completed unattended workflow on main, a GitHub remote that really is a local folder, and a fake gh. */
function completed({ patch = (m) => m, config: cfg = {}, stray = false } = {}) {
  const dir = scratch();
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  mkdirSync(join(repo, ".fabwright"), { recursive: true });
  mkdirSync(bin);
  const git = gitIn(repo);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(dir, "remote.git")]);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  writeFileSync(join(repo, "a.txt"), "a\n");
  writeFileSync(join(repo, ".gitignore"), ".fabwright/\n");
  git("add", ".");
  git("commit", "-q", "-m", "initial");
  git("remote", "add", "origin", "https://github.com/o/r.git");
  git("config", "remote.origin.pushurl", join(dir, "remote.git"));
  writeFileSync(join(repo, ".fabwright/config.json"), JSON.stringify({ schemaVersion: 1, ...cfg }));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$@" >> "${join(dir, "gh.log")}"\n[ "$1 $2" = "pr create" ] && echo https://github.com/o/r/pull/7\n[ "$1 $2" = "pr view" ] && exit 1\nexit 0\n`);
  chmodSync(join(bin, "gh"), 0o755);
  setAutonomy(repo, true);
  const run = (...args) => cli(repo, args, { PATH: `${bin}${delimiter}${process.env.PATH}` });
  const id = run("new", "--title", "Add feature", "--request", "r", "--ref", "SPK-1").out;
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/f.js"), "1\n");
  if (stray) writeFileSync(join(repo, "stray.txt"), "s\n");
  const finalReport = `.fabwright/workflows/${id}/final-report.md`;
  writeFileSync(join(repo, finalReport), "# Final Report\n\n## Outcome\nDone; the plan was approved by policy.\n\n## Review\nok\n");
  const path = join(repo, ".fabwright/workflows", id, "manifest.json");
  const m = JSON.parse(readFileSync(path, "utf8"));
  Object.assign(m, { mode: "standard", status: "completed", planApproval: { by: "policy", at: m.createdAt }, tasks: [{ ...TASK, status: "completed" }], artifacts: { ...m.artifacts, finalReport } });
  writeFileSync(path, JSON.stringify(patch(m)));
  const hash = () => JSON.parse(run("deliver", id, "--json").out).hash;
  return { dir, repo, run, id, hash, git, finalReport, manifest: () => JSON.parse(readFileSync(path, "utf8")), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("the policy delivers a clean workflow as a draft, and says that nobody read the plan", () => {
  const t = completed();
  try {
    assert.match(t.run("deliver", t.id, "--by-policy", "000000000000").err, /plan changed/);
    const r = t.run("deliver", t.id, "--by-policy", t.hash());
    assert.equal(r.code, 0, r.out + r.err);
    const d = t.manifest().delivery;
    assert.equal(d.approvedBy, "policy");
    assert.equal(d.pullRequest.url, "https://github.com/o/r/pull/7");
    assert.match(readFileSync(join(t.dir, "gh.log"), "utf8"), /pr create .*--draft/);
    assert.match(readFileSync(join(t.repo, `.fabwright/workflows/${t.id}/delivery/pr-body.md`), "utf8"), /^> \*\*Unattended run\.\*\* The plan was approved by policy/);
    assert.match(readFileSync(join(t.repo, t.finalReport), "utf8"), /Delivery approved by policy/);
  } finally {
    t.cleanup();
  }
});

test("the policy refuses a delivery the user should see, and does nothing", () => {
  const issue = { id: "I1", severity: "low", description: "d", source: "s", status: "accepted_risk", resolution: "r" };
  const cases = [
    [{ patch: (m) => ({ ...m, mode: "full_spec" }) }, /FULL-SPEC/],
    [{ patch: (m) => ({ ...m, issues: [issue] }) }, /I1 were accepted as a risk/],
    [{ patch: (m) => ({ ...m, history: [...m.history, { at: m.createdAt, from: "reviewing", to: "integrating", reason: "r", approvedBy: "user" }] }) }, /waived a guard/],
    [{ patch: ({ autonomy, ...m }) => m }, /not started with autonomy/],
    [{ config: { delivery: { draft: false } } }, /not be a draft/],
    [{ config: { delivery: { pullRequest: "none" } } }, /no pull request can be opened/],
    [{ stray: true }, /no task declared stray\.txt/],
  ];
  for (const [opts, why] of cases) {
    const t = completed(opts);
    try {
      const r = t.run("deliver", t.id, "--by-policy", t.hash());
      assert.equal(r.code, 1, String(why));
      assert.match(r.err, why);
      assert.equal(t.git("branch", "--show-current"), "main");
      assert.equal(t.manifest().delivery, undefined);
    } finally {
      t.cleanup();
    }
  }
});

test("a plan the user approved can still be delivered by policy, without the notice", () => {
  const t = completed({ patch: (m) => ({ ...m, planApproval: { by: "user", at: m.createdAt }, history: [...m.history, { at: m.createdAt, from: "planning", to: "executing", reason: "r", approvedBy: "user" }] }) });
  try {
    assert.doesNotMatch(JSON.parse(t.run("deliver", t.id, "--json").out).pullRequest.body, /Unattended run/);
    assert.equal(t.run("deliver", t.id, "--by-policy", t.hash()).code, 0);
  } finally {
    t.cleanup();
  }
});
