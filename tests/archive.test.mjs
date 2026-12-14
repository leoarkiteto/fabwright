// Archive, restore, delete and follow-up links between workflows (ADR-0030).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as S from "../plugins/fabwright/lib/state.mjs";
import { isManifest, isRequestFile } from "../plugins/fabwright/lib/hooks.mjs";

const PLUGIN = new URL("../plugins/fabwright/", import.meta.url).pathname;
let repo, installed, cli;

before(() => {
  repo = mkdtempSync(join(tmpdir(), "fabwright-archive-repo-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  mkdirSync(join(repo, ".fabwright"));
  writeFileSync(join(repo, ".fabwright", "config.json"), '{ "schemaVersion": 1 }\n');
  installed = mkdtempSync(join(tmpdir(), "fabwright-archive-plugin-"));
  cpSync(PLUGIN, join(installed, "fabwright"), { recursive: true });
  cli = join(installed, "fabwright", "bin", "fabwright-state");
});
after(() => {
  rmSync(repo, { recursive: true, force: true });
  rmSync(installed, { recursive: true, force: true });
});

function fs(...args) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(cli, [...args, "--root", repo], { encoding: "utf8", env });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const json = (...args) => {
  const r = fs(...args, "--json");
  return { ...r, data: r.out ? JSON.parse(r.out) : null };
};
const active = (id) => join(repo, ".fabwright", "workflows", id);
const archived = (id) => join(repo, ".fabwright", "workflows", ".archive", id);
const manifestOf = (id) => json("show", id).data.manifest;

/** Put a workflow in integrating with a final report, as a test shortcut, then complete it. */
function complete(id, report) {
  const path = join(active(id), "manifest.json");
  const m = JSON.parse(readFileSync(path, "utf8"));
  const rel = `.fabwright/workflows/${id}/final-report.md`;
  writeFileSync(path, JSON.stringify({ ...m, status: "integrating", artifacts: { ...m.artifacts, finalReport: rel } }));
  writeFileSync(join(repo, rel), report);
  return fs("transition", id, "completed", "--reason", "done");
}

function origin(title, issues) {
  const id = fs("new", "--title", title, "--request", "r").out;
  for (const d of issues) assert.equal(fs("issue", id, "--severity", "medium", "--source", "code-reviewer round 1 F1", "--description", d).code, 0);
  assert.equal(complete(id, `# Final report\n\n## Open issues and follow-ups\n${issues.map((_, n) => `- I${n + 1}`).join("\n")}\n`).code, 0);
  return id;
}

// ----------------------------------------------------------- state rules

const base = () => ({ id: "wf-20261214-a", status: "completed", issues: [] });

test("archiveCheck: only completed or cancelled, unresolved issues need approval, a running follow-up blocks", () => {
  assert.deepEqual(S.archiveCheck(base()), []);
  assert.match(S.archiveCheck({ ...base(), status: "executing" })[0], /only completed or cancelled/);
  assert.match(S.archiveCheck({ ...base(), status: "failed" })[0], /can still be resumed/);
  const open = { ...base(), issues: [{ id: "I1", status: "open" }, { id: "I2", status: "accepted_risk" }] };
  assert.match(S.archiveCheck(open)[0], /unresolved issue\(s\) I1;/);
  assert.deepEqual(S.archiveCheck(open, { userApproved: true }), []);
  const taken = { ...base(), issues: [{ id: "I1", status: "open", followUp: "wf-20261214-b" }] };
  assert.match(S.archiveCheck(taken, { userApproved: true })[0], /I1 is being fixed in wf-20261214-b/);
});

test("parseFollowRef and mergeFollowRefs", () => {
  assert.deepEqual(S.parseFollowRef("wf-20261214-login:I1,I3"), { workflow: "wf-20261214-login", issues: ["I1", "I3"] });
  assert.throws(() => S.parseFollowRef("wf-20261214-login"), /is not <workflow>:<issues>/);
  assert.throws(() => S.parseFollowRef("login:I1"), /is not <workflow>:<issues>/);
  assert.deepEqual(S.mergeFollowRefs([S.parseFollowRef("wf-20261214-a:I1"), S.parseFollowRef("wf-20261214-a:I1,I2")]), [{ workflow: "wf-20261214-a", issues: ["I1", "I2"] }]);
});

test("withFollowUpStatus creates the section once and extends it", () => {
  const once = S.withFollowUpStatus("# Report\n\ntext\n\n", ["I1 resolved in wf-x"]);
  assert.match(once, /text\n\n## Follow-up status\n<!-- fabwright:follow-up-status -->\n/);
  const twice = S.withFollowUpStatus(once, ["I2 resolved in wf-y"]);
  assert.equal(twice.match(/## Follow-up status/g).length, 1);
  assert.match(twice, /- I1 resolved in wf-x\n- I2 resolved in wf-y\n$/);
});

test("hooks guard archived manifests and requests like active ones", () => {
  assert.ok(isManifest(".fabwright/workflows/.archive/wf-20261214-a/manifest.json"));
  assert.ok(isRequestFile(".fabwright/workflows/.archive/wf-20261214-a/request.md"));
});

// ----------------------------------------------------------------- CLI

test("archive, list --archived, show, restore, and IDs are not reused", () => {
  const id = fs("new", "--title", "Archive me", "--request", "r").out;
  assert.equal(fs("archive", id).code, 1, "an active workflow is refused");
  assert.match(fs("archive", id).out, /refused .*only completed or cancelled/);
  assert.equal(complete(id, "# Report\n").code, 0);

  assert.match(fs("archive", "--all", "--dry-run").out, new RegExp(`would archive ${id}`));
  assert.ok(existsSync(active(id)), "dry run moves nothing");
  assert.equal(fs("archive", id).code, 0);
  assert.ok(!existsSync(active(id)) && existsSync(join(archived(id), "manifest.json")));
  assert.ok(!fs("list").out.includes(id));
  assert.match(fs("list", "--archived").out, new RegExp(id));
  assert.match(fs("show", id).out, /\| archived/);
  assert.equal(fs("archive", id).code, 1, "already archived");

  const again = fs("new", "--title", "Archive me", "--request", "r").out;
  assert.equal(again, `${id}-2`, "an archived ID is not taken again");

  assert.equal(fs("restore", id).code, 0);
  assert.ok(existsSync(join(active(id), "manifest.json")));
  assert.equal(fs("restore", id).code, 1);
});

test("archive refuses unresolved issues unless approved; --all skips them", () => {
  const id = origin("Has issues", ["left over"]);
  const all = fs("archive", "--all", "--dry-run");
  assert.equal(all.code, 0);
  assert.match(all.out, new RegExp(`skipped ${id}: unresolved issue\\(s\\) I1`));
  assert.equal(fs("archive", id).code, 1);
  assert.equal(fs("archive", id, "--user-approved").code, 0);
  // Its issue is still listed.
  assert.match(fs("issues").out, new RegExp(`${id} I1 medium open: left over`));
  assert.equal(fs("delete", id, "--user-approved").code, 0);
});

test("delete needs approval and a finished workflow", () => {
  const id = fs("new", "--title", "Delete me", "--request", "r").out;
  assert.equal(fs("delete", id, "--user-approved").code, 1, "an active workflow is refused");
  assert.equal(complete(id, "# Report\n").code, 0);
  assert.match(fs("delete", id).err, /needs the user's approval/);
  assert.ok(existsSync(active(id)));
  assert.equal(fs("delete", id, "--user-approved").code, 0);
  assert.ok(!existsSync(active(id)));
  assert.equal(fs("delete", "../config", "--user-approved").code, 1);
});

test("a follow-up resolves its origin's issues on completion and notes it in the origin's report", () => {
  const from = origin("Origin", ["missing test", "slow query", "typo"]);

  assert.match(fs("new", "--title", "Bad", "--request", "r", "--follows", `${from}:I9`).err, /has no issue I9/);
  assert.match(fs("new", "--title", "Bad", "--request", "r", "--follows", "wf-20000101-none:I1").err, /not found/);
  assert.ok(!fs("list").out.includes("-bad"), "nothing is created when a link is refused");

  const fix = fs("new", "--title", "Fix origin", "--request", "r", "--follows", `${from}:I1,I2`);
  assert.equal(fix.code, 0);
  const fixId = fix.out;
  assert.match(fix.err, new RegExp(`follows up ${from} I1, I2`));
  assert.deepEqual(manifestOf(fixId).followsUp, [{ workflow: from, issues: ["I1", "I2"] }]);
  assert.equal(manifestOf(from).issues[0].followUp, fixId);
  assert.match(fs("show", from).out, new RegExp(`I1 open → being fixed in ${fixId}`));
  assert.match(fs("issues").out, new RegExp(`${from} I1 medium open: missing test → being fixed in ${fixId}`));

  // Another workflow cannot take the same issue while this one runs.
  assert.match(fs("new", "--title", "Twice", "--request", "r", "--follows", `${from}:I2`).err, /already being fixed in/);
  // The origin is not archived while its issue is being fixed, even with approval.
  assert.match(fs("archive", from, "--user-approved").out, /being fixed in/);

  // I2 turned out not to be fixed here.
  assert.match(fs("follows", fixId, "--drop", `${from}:I2`).out, new RegExp(`${from} I2 open again`));
  assert.deepEqual(manifestOf(fixId).followsUp, [{ workflow: from, issues: ["I1"] }]);
  assert.equal(manifestOf(from).issues[1].followUp, undefined);

  // The report must name the origin issues it fixed.
  assert.match(complete(fixId, "# Report\n").err, /does not name the follow-up issues/);
  const done = complete(fixId, `# Report\n\nFixes ${from} I1.\n`);
  assert.equal(done.code, 0);
  assert.match(done.out, new RegExp(`resolved ${from} I1`));

  const [i1, i2] = manifestOf(from).issues;
  assert.equal(i1.status, "resolved");
  assert.equal(i1.resolution, `fixed in ${fixId}`);
  assert.equal(i2.status, "open");
  const report = readFileSync(join(active(from), "final-report.md"), "utf8");
  assert.match(report, new RegExp(`## Follow-up status\\n<!-- fabwright:follow-up-status -->\\n[\\s\\S]*- I1 resolved in ${fixId} \\(\\d{4}-\\d{2}-\\d{2}\\)\\n$`));
  assert.ok(!fs("issues").out.includes(`${from} I1`));
  assert.match(fs("issues", "--all").out, new RegExp(`${from} I1 medium resolved: missing test → fixed in ${fixId}`));

  // A second follow-up, with the origin archived, extends the same section.
  assert.equal(fs("archive", from, "--user-approved").code, 0);
  const second = fs("new", "--title", "Fix more", "--request", "r", "--follows", `${from}:I2,I3`).out;
  assert.equal(complete(second, `# Report\n\n${from}: I2, I3\n`).code, 0);
  assert.deepEqual(json("show", from).data.manifest.issues.map((i) => i.status), ["resolved", "resolved", "resolved"]);
  const archivedReport = readFileSync(join(archived(from), "final-report.md"), "utf8");
  assert.equal(archivedReport.match(/## Follow-up status/g).length, 1);
  assert.match(archivedReport, new RegExp(`- I2 resolved in ${second} .*\\n- I3 resolved in ${second} `));
});

test("cancelling a follow-up frees the origin's issues", () => {
  const from = origin("Cancel origin", ["one"]);
  const fix = fs("new", "--title", "Cancel fix", "--request", "r", "--follows", `${from}:I1`).out;
  const r = fs("transition", fix, "cancelled", "--reason", "user dropped it", "--user-approved");
  assert.equal(r.code, 0);
  assert.match(r.out, new RegExp(`${from} I1 open again`));
  assert.equal(manifestOf(from).issues[0].followUp, undefined);
  assert.equal(fs("new", "--title", "Cancel fix again", "--request", "r", "--follows", `${from}:I1`).code, 0);
});

test("a link to a workflow that is no longer active is replaced", () => {
  const from = origin("Stale origin", ["one"]);
  const fix = fs("new", "--title", "Stale fix", "--request", "r", "--follows", `${from}:I1`).out;
  // A follow-up that failed keeps its link, but another workflow may take the issue.
  const path = join(active(fix), "manifest.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), status: "failed" }));
  const next = fs("new", "--title", "Stale fix two", "--request", "r", "--follows", `${from}:I1`);
  assert.equal(next.code, 0);
  assert.equal(manifestOf(from).issues[0].followUp, next.out);
});
