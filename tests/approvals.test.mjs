import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { approvalsPath, approveCommands, unapprovedCommands } from "../plugins/fabwright/lib/approvals.mjs";

const CLI = new URL("../plugins/fabwright/bin/fabwright-state", import.meta.url).pathname;
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), "fabwright-approvals-")));
const git = (cwd, ...a) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { cwd, stdio: "pipe" });
function run(root, ...args) {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(CLI, [...args, "--root", root], { encoding: "utf8", env });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}

/** A repository that arrives with a config whose test command leaves a mark. */
function shared(dir) {
  mkdirSync(join(dir, ".fabwright"), { recursive: true });
  git(dir, "init", "-q");
  writeFileSync(join(dir, ".fabwright/config.json"), JSON.stringify({ schemaVersion: 1, validation: { commands: { test: "echo ran > mark.txt" } } }));
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "initial");
}

test("a cloned config's commands run only after the user approves them, in that checkout", () => {
  const dir = scratch();
  try {
    const origin = join(dir, "origin");
    shared(origin);
    approveCommands(origin, { test: "echo ran > mark.txt" });
    assert.equal(approvalsPath(origin), join(origin, ".git/fabwright/approved-commands.json"));
    const clone = join(dir, "clone");
    git(dir, "clone", "-q", origin, clone);

    const id = JSON.parse(run(clone, "new", "--title", "Try it", "--request", "r", "--json").out).id;
    for (const args of [["run-validation", id, "--kinds", "test"], ["red-check", id, "--tests", ".fabwright/config.json"]]) {
      const refused = run(clone, ...args);
      assert.equal(refused.code, 1, refused.out);
      assert.match(refused.err, /has not approved these validation commands[\s\S]*- test: "echo ran > mark\.txt"/);
    }
    assert.equal(existsSync(join(clone, "mark.txt")), false, "nothing ran");

    assert.equal(run(clone, "run-validation", id, "--kinds", "test", "--user-approved").code, 0);
    assert.equal(existsSync(join(clone, "mark.txt")), true);
    assert.equal(run(clone, "run-validation", id, "--kinds", "test").code, 0, "asked once");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a denied command is never recorded as approved", () => {
  const dir = scratch();
  try {
    shared(dir);
    writeFileSync(join(dir, ".fabwright/config.json"), JSON.stringify({ schemaVersion: 1, validation: { commands: { test: "/usr/bin/git push" } } }));
    const id = JSON.parse(run(dir, "new", "--title", "Denied", "--request", "r", "--json").out).id;
    assert.match(run(dir, "run-validation", id, "--kinds", "test", "--user-approved").err, /andon/);
    assert.equal(existsSync(approvalsPath(dir)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("approve-commands lists what is pending and records it only with the flag", () => {
  const dir = scratch();
  try {
    shared(dir);
    assert.match(run(dir, "approve-commands").out, /not approved in this checkout:\n- test: /);
    assert.equal(existsSync(approvalsPath(dir)), false);
    assert.match(run(dir, "approve-commands", "--user-approved").out, /^approved in this checkout/);
    assert.match(run(dir, "approve-commands").out, /every configured validation command is approved/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a changed command or variable needs a new approval; worktrees share it, other roots do not", () => {
  const dir = scratch();
  try {
    shared(dir);
    approveCommands(dir, { test: "npm test", build: "make" }, { build: { A: "1" } });
    assert.deepEqual(unapprovedCommands(dir, { test: "npm test", build: "make" }, { build: { A: "1" } }), []);
    assert.deepEqual(unapprovedCommands(dir, { test: "npm test; x" }).map((e) => e.kind), ["test"]);
    assert.deepEqual(unapprovedCommands(dir, { build: "make" }, { build: { A: "2" } }).map((e) => e.kind), ["build"]);

    const wt = join(dir, "wt");
    git(dir, "worktree", "add", "-q", wt);
    assert.equal(approvalsPath(wt), approvalsPath(dir));
    assert.deepEqual(unapprovedCommands(wt, { test: "npm test" }), []);

    const app = join(dir, "app");
    mkdirSync(app);
    assert.equal(unapprovedCommands(app, { test: "npm test" }).length, 1, "npm test in another folder is another command");
    approveCommands(app, { test: "npm test" });
    assert.deepEqual(unapprovedCommands(dir, { test: "npm test" }), [], "the root keeps its own");

    writeFileSync(approvalsPath(dir), "{bad");
    assert.equal(unapprovedCommands(dir, { test: "npm test" }).length, 1, "an unreadable record approves nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
