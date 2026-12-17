// The state lock (ADR-0035): parallel fabwright-state calls must not drop each other's writes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lockPath, withStateLock, updateManifest, loadManifest } from "../plugins/fabwright/lib/store.mjs";
import { addIssue } from "../plugins/fabwright/lib/state.mjs";

const CLI = new URL("../plugins/fabwright/bin/fabwright-state", import.meta.url).pathname;
let repo;
const env = { ...process.env };
delete env.CLAUDE_PROJECT_DIR;

before(() => {
  repo = mkdtempSync(join(tmpdir(), "fabwright-lock-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
});
after(() => rmSync(repo, { recursive: true, force: true }));

const cli = (args) => spawnSync(process.execPath, [CLI, ...args, "--root", repo], { encoding: "utf8", env });
const cliAsync = (args) => new Promise((done) => {
  const child = spawn(process.execPath, [CLI, ...args, "--root", repo], { env, stdio: "ignore" });
  child.on("exit", (code) => done(code));
});

function newWorkflow(title) {
  const r = cli(["new", "--title", title, "--request", "x", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).id;
}

test("parallel writes to one workflow all land", async () => {
  const id = newWorkflow("parallel issues");
  const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => cliAsync(["issue", id, "--severity", "low", "--description", `issue ${i}`, "--source", "test"])));
  assert.deepEqual(codes, Array(12).fill(0));
  const m = loadManifest(repo, id);
  assert.equal(m.issues.length, 12);
  assert.equal(new Set(m.issues.map((i) => i.id)).size, 12);
  assert.deepEqual(new Set(m.issues.map((i) => i.description)), new Set(Array.from({ length: 12 }, (_, i) => `issue ${i}`)));
  assert.equal(existsSync(lockPath(repo)), false, "the lock is released");
});

test("a lock left by a process that is gone is taken over", () => {
  const id = newWorkflow("stale lock");
  mkdirSync(join(repo, ".fabwright"), { recursive: true });
  // A pid far above any real one.
  writeFileSync(lockPath(repo), JSON.stringify({ pid: 2 ** 22 + 12345, command: "issue", at: "2026-01-01T00:00:00.000Z" }));
  const r = cli(["issue", id, "--severity", "low", "--description", "after a crash", "--source", "test"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(lockPath(repo)), false);
});

test("a lock held by a live process makes a writer wait, then fail with who holds it", () => {
  mkdirSync(join(repo, ".fabwright"), { recursive: true });
  writeFileSync(lockPath(repo), JSON.stringify({ pid: process.ppid, command: "run-validation", at: new Date().toISOString() }));
  try {
    const t0 = Date.now();
    assert.throws(() => withStateLock(repo, "issue", () => assert.fail("must not run"), { timeoutMs: 200 }), /run-validation, pid \d+\) has held the state lock/);
    assert.ok(Date.now() - t0 >= 200);
  } finally {
    rmSync(lockPath(repo), { force: true });
  }
});

test("the lock is re-entrant, released after an error, and held until a Promise settles", async () => {
  assert.equal(withStateLock(repo, "outer", () => withStateLock(repo, "inner", () => 7)), 7);
  assert.throws(() => withStateLock(repo, "boom", () => { throw new Error("boom"); }), /boom/);
  assert.equal(existsSync(lockPath(repo)), false);
  let inside;
  const p = withStateLock(repo, "async", () => new Promise((r) => setTimeout(() => { inside = existsSync(lockPath(repo)); r(1); }, 20)));
  assert.equal(await p, 1);
  assert.equal(inside, true);
  assert.equal(existsSync(lockPath(repo)), false);
});

test("updateManifest applies the change to the manifest as it is on disk", () => {
  const id = newWorkflow("update reloads");
  const stale = loadManifest(repo, id);
  // Another process records an issue after this one loaded the manifest.
  assert.equal(cli(["issue", id, "--severity", "low", "--description", "first", "--source", "test"]).status, 0);
  const m = updateManifest(repo, id, (fresh) => addIssue(fresh, { severity: "low", description: "second", source: "test" }));
  assert.equal(stale.issues.length, 0);
  assert.deepEqual(m.issues.map((i) => i.description), ["first", "second"]);
  assert.deepEqual(JSON.parse(readFileSync(join(repo, ".fabwright", "workflows", id, "manifest.json"), "utf8")).issues.length, 2);
});
