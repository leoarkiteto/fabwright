import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as D from "../plugins/fabwright/lib/delivery.mjs";

const CLI = new URL("../plugins/fabwright/bin/fabwright-state", import.meta.url).pathname;

/**
 * A repository on main with a bare remote, a completed workflow (ref SPK-1)
 * whose task changed a.txt and src/feature.js, a file changed before the
 * workflow (notes.txt), an undeclared change (stray.txt) and a protected one (.env).
 */
function setup({ config = {}, ref = "SPK-1" } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), "fabwright-deliver-"));
  const dir = join(tmp, "repo");
  const bare = join(tmp, "remote.git");
  const bin = join(tmp, "bin");
  mkdirSync(dir);
  mkdirSync(bin);
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  writeFileSync(join(dir, "a.txt"), "a\n");
  writeFileSync(join(dir, "notes.txt"), "n\n");
  git("add", ".");
  git("commit", "-q", "-m", "initial");
  git("remote", "add", "origin", bare);
  git("push", "-q", "-u", "origin", "main");
  git("remote", "set-head", "origin", "main");
  mkdirSync(join(dir, ".fabwright"));
  writeFileSync(join(dir, ".fabwright", "config.json"), JSON.stringify({ schemaVersion: 1, ...config }));
  writeFileSync(join(dir, "notes.txt"), "changed before\n");

  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  delete env.CLAUDE_PROJECT_DIR;
  const fs = (...a) => {
    const r = spawnSync(CLI, [...a, "--root", dir], { encoding: "utf8", env });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  const id = fs("new", "--title", "Add feature", "--request", "r", ...(ref ? ["--ref", ref] : [])).out;

  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "feature.js"), "export const f = 1;\n");
  writeFileSync(join(dir, "a.txt"), "a2\n");
  writeFileSync(join(dir, "stray.txt"), "s\n");
  writeFileSync(join(dir, ".env"), "SECRET=x\n");

  const wfDir = join(dir, ".fabwright", "workflows", id);
  const reportRel = `.fabwright/workflows/${id}/reports/T1-1.json`;
  mkdirSync(join(wfDir, "reports"));
  writeFileSync(join(dir, reportRel), JSON.stringify({ filesChanged: [{ path: "src/feature.js", change: "added" }, { path: "a.txt", change: "modified" }] }));
  const finalRel = `.fabwright/workflows/${id}/final-report.md`;
  writeFileSync(join(dir, finalRel), "# Final Report: Add feature\n\n## Request\n> r\n\n## Outcome\nAdded the feature.\n\n## Validation (actually executed)\n| Kind | Command | Result | Evidence |\n|---|---|---|---|\n| test | npm test | passed | — |\n\n## When you open the PR\n- CI checks to watch: none beyond what ran here\n");
  const mPath = join(wfDir, "manifest.json");
  const m = JSON.parse(readFileSync(mPath, "utf8"));
  const task = { id: "T1", title: "t", role: "backend-worker", dependsOn: [], status: "completed", scope: { files: ["src/**"] }, acceptanceCriteria: ["a"], reports: [reportRel] };
  writeFileSync(mPath, JSON.stringify({ ...m, status: "completed", tasks: [task], artifacts: { ...m.artifacts, finalReport: finalRel } }));

  const manifest = () => JSON.parse(readFileSync(mPath, "utf8"));
  const fake = (name, script) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  return { tmp, dir, bare, git, fs, id, manifest, fake, finalRel, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

const hashOf = (out) => /--approve ([0-9a-f]{12})/.exec(out)?.[1];

test("deliver plans without changing anything: the workflow's files only, a new branch from the protected main", () => {
  const t = setup();
  try {
    const before = t.git("status", "--porcelain");
    const r = t.fs("deliver", t.id, "--json");
    assert.equal(r.code, 0, r.out + r.err);
    const plan = JSON.parse(r.out);
    assert.deepEqual(plan.files, ["a.txt", "src/feature.js"]);
    assert.deepEqual(plan.undeclared, ["stray.txt"]);
    assert.deepEqual(plan.neverStaged, [".env"]);
    assert.equal(plan.skippedPreexisting, 1, "notes.txt was changed before the workflow");
    assert.equal(plan.branch, "spk-1-add-feature");
    assert.equal(plan.createBranch, true);
    assert.deepEqual(plan.steps, ["branch", "commit", "push"]);
    assert.equal(plan.pullRequest.provider, "none", "a local remote has no host");
    assert.equal(plan.message.subject, "SPK-1: Add feature");
    assert.match(plan.message.body, /Added the feature\.\n\nFabwright workflow: wf-/);
    assert.match(plan.pullRequest.body, /## Outcome\n\nAdded the feature\./);
    assert.doesNotMatch(plan.pullRequest.body, /## Request/);
    assert.equal(t.git("status", "--porcelain"), before);
    assert.equal(t.git("branch", "--show-current"), "main");
    assert.match(t.fs("deliver", t.id).out, /Create branch spk-1-add-feature from main[\s\S]*Not committed: changed after the workflow started[\s\S]*stray\.txt[\s\S]*Never committed[\s\S]*\.env/);
  } finally {
    t.cleanup();
  }
});

test("deliver includes the glossary and ADRs when the workflow had a discovery, and only then", () => {
  const t = setup();
  try {
    mkdirSync(join(t.dir, "docs", "adr"), { recursive: true });
    for (const f of ["GLOSSARY.md", "docs/adr/0001-x.md", "docs/other.md"]) writeFileSync(join(t.dir, f), "x\n");
    const plan = () => JSON.parse(t.fs("deliver", t.id, "--json").out);
    assert.deepEqual(plan().files, ["a.txt", "src/feature.js"]);
    assert.ok(plan().undeclared.includes("GLOSSARY.md"));
    const path = join(t.dir, ".fabwright", "workflows", t.id, "manifest.json");
    const m = t.manifest();
    m.providers.discovery = { requested: "native", used: "native", status: "completed" };
    writeFileSync(path, JSON.stringify(m));
    assert.deepEqual([...plan().files].sort(), ["GLOSSARY.md", "a.txt", "docs/adr/0001-x.md", "src/feature.js"]);
    assert.deepEqual([...plan().undeclared].sort(), ["docs/other.md", "stray.txt"]);
  } finally {
    t.cleanup();
  }
});

test("deliver --approve runs only the plan with that hash, and records each step", () => {
  const t = setup();
  try {
    const hash = hashOf(t.fs("deliver", t.id).out);
    assert.ok(hash);
    const wrong = t.fs("deliver", t.id, "--approve", "000000000000");
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /plan changed since it was approved/);
    assert.equal(t.git("branch", "--show-current"), "main");

    writeFileSync(join(t.dir, "a.txt"), "a3\n");
    assert.equal(t.fs("deliver", t.id, "--approve", hash).code, 1, "a file edited after the approval changes the plan");
    const hash2 = hashOf(t.fs("deliver", t.id).out);
    assert.notEqual(hash2, hash);

    const r = t.fs("deliver", t.id, "--approve", hash2);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /delivered: branch spk-1-add-feature, commit [0-9a-f]{12}, pushed to origin/);
    assert.equal(t.git("branch", "--show-current"), "spk-1-add-feature");
    assert.deepEqual(t.git("show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["a.txt", "src/feature.js"]);
    assert.equal(t.git("log", "-1", "--format=%s"), "SPK-1: Add feature");
    const status = t.git("status", "--porcelain", "--untracked-files=all");
    assert.match(status, /notes\.txt/);
    assert.match(status, /stray\.txt/);
    assert.match(status, /\.env/);
    const remoteHead = execFileSync("git", ["--git-dir", t.bare, "rev-parse", "spk-1-add-feature"], { encoding: "utf8" }).trim();
    const d = t.manifest().delivery;
    assert.equal(d.commit, remoteHead);
    assert.equal(d.pushed, true);
    assert.equal(d.branch, "spk-1-add-feature");
    assert.equal(d.base, "main");
    assert.equal(d.createdBranch, true);
    assert.equal(d.ref, "SPK-1");
    assert.deepEqual(d.pullRequest, { provider: "none", draft: true });
    assert.match(readFileSync(join(t.dir, ".fabwright", "workflows", t.id, "delivery", "pr-body.md"), "utf8"), /## Outcome/, "no provider: the body is saved to paste");
    assert.equal(d.error, undefined);
    const report = readFileSync(join(t.dir, t.finalRel), "utf8");
    assert.match(report, /## Delivery\n<!-- fabwright:delivery -->[\s\S]*Branch: `spk-1-add-feature` \(created from `main`\)[\s\S]*Pushed to: `origin`/);

    const again = t.fs("deliver", t.id);
    assert.match(again.out, /Nothing left to do/);
    assert.equal(hashOf(again.out), undefined, "nothing to approve");
    assert.match(t.fs("deliver", t.id, "--approve", JSON.parse(t.fs("deliver", t.id, "--json").out).hash).out, /already delivered/);
  } finally {
    t.cleanup();
  }
});

test("deliver: --include adds an undeclared file; protected paths and unchanged files are refused; input is kept", () => {
  const t = setup();
  try {
    const plan = (...a) => JSON.parse(t.fs("deliver", t.id, ...a, "--json").out);
    assert.deepEqual(plan("--include", "stray.txt").files, ["a.txt", "src/feature.js", "stray.txt"]);
    assert.deepEqual(plan().files, ["a.txt", "src/feature.js", "stray.txt"], "the include list is kept for the next call");
    const bad = t.fs("deliver", t.id, "--include", ".env");
    assert.equal(bad.code, 1);
    assert.match(bad.out, /\.env is never committed by delivery/);
    assert.equal(t.fs("deliver", t.id, "--include", "README.md").code, 1);
    assert.equal(t.fs("deliver", t.id, "--reset").code, 0, "--reset forgets a refused include");
    assert.equal(t.fs("deliver", t.id, "--include", "stray.txt", "--approve", "x").code, 2, "--approve cannot change the input");

    const inbox = join(t.dir, ".fabwright", "workflows", t.id, "inbox");
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, "delivery.json"), JSON.stringify({ subject: "feat(core): add feature (SPK-1)", body: "Why and what." }));
    const p = plan("--file", join(inbox, "delivery.json"), "--include", "stray.txt");
    assert.equal(p.message.subject, "feat(core): add feature (SPK-1)");
    assert.equal(p.pullRequest.title, "feat(core): add feature (SPK-1)");
    assert.equal(existsSync(join(inbox, "delivery.json")), false, "an accepted inbox file is deleted");
    mkdirSync(inbox, { recursive: true });
    writeFileSync(join(inbox, "bad.json"), JSON.stringify({ subject: "two\nlines" }));
    assert.equal(t.fs("deliver", t.id, "--file", join(inbox, "bad.json")).code, 1);
  } finally {
    t.cleanup();
  }
});

test("deliver on a feature branch commits there, and opens a draft PR with gh into the default branch", () => {
  const t = setup();
  try {
    t.git("switch", "-q", "-c", "feat/mine");
    t.git("remote", "set-url", "origin", "git@github.com:acme/shop.git");
    t.git("config", `url.${t.bare}.pushInsteadOf`, "git@github.com:acme/shop.git");
    const log = join(t.tmp, "gh.log");
    t.fake("gh", `echo "$@" >> ${log}
case "$1 $2" in
  "auth status") exit 0 ;;
  "pr view") exit 1 ;;
  "pr create") echo "https://github.com/acme/shop/pull/7" ;;
esac`);
    const plan = JSON.parse(t.fs("deliver", t.id, "--json").out);
    assert.equal(plan.createBranch, false);
    assert.equal(plan.branch, "feat/mine");
    assert.equal(plan.base, "main");
    assert.deepEqual(plan.steps, ["commit", "push", "pr"]);
    assert.equal(plan.pullRequest.provider, "gh");
    assert.equal(plan.pullRequest.repo, "github.com/acme/shop");
    const r = t.fs("deliver", t.id, "--approve", plan.hash);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /pull request: https:\/\/github\.com\/acme\/shop\/pull\/7/);
    const create = readFileSync(log, "utf8").split("\n").find((l) => l.startsWith("pr create"));
    assert.match(create, /--repo github\.com\/acme\/shop --head feat\/mine --title SPK-1: Add feature --body-file \S+pr-body\.md --base main --draft/);
    assert.deepEqual(t.manifest().delivery.pullRequest, { provider: "gh", url: "https://github.com/acme/shop/pull/7", draft: true });
    assert.match(readFileSync(join(t.dir, t.finalRel), "utf8"), /Pull request: https:\/\/github\.com\/acme\/shop\/pull\/7 \(draft\)/);
  } finally {
    t.cleanup();
  }
});

test("deliver: an explicit provider that is not signed in blocks the plan; auto falls back to no PR", () => {
  const t = setup({ config: { delivery: { pullRequest: "glab" } } });
  try {
    t.git("remote", "set-url", "origin", "https://gitlab.example.com/team/app.git");
    t.fake("glab", "exit 1");
    const r = t.fs("deliver", t.id);
    assert.equal(r.code, 1);
    assert.match(r.out, /delivery\.pullRequest is glab, but glab is not signed in to gitlab\.example\.com/);
    assert.doesNotMatch(r.out, /--approve/);
  } finally {
    t.cleanup();
  }
  const a = setup();
  try {
    a.git("remote", "set-url", "origin", "https://gitlab.example.com/team/app.git");
    a.fake("glab", "exit 1");
    const plan = JSON.parse(a.fs("deliver", a.id, "--json").out);
    assert.equal(plan.pullRequest.provider, "none");
    assert.match(plan.notes.join("\n"), /no pull request: glab is not signed in/);
  } finally {
    a.cleanup();
  }
});

test("deliver: a failed push keeps the commit recorded, and a rerun plans only the push", () => {
  const t = setup();
  try {
    renameSync(t.bare, `${t.bare}.away`);
    const r = t.fs("deliver", t.id, "--approve", hashOf(t.fs("deliver", t.id).out));
    assert.equal(r.code, 1);
    assert.match(r.err, /delivery stopped at push/);
    const d = t.manifest().delivery;
    assert.match(d.commit, /^[0-9a-f]{40}$/);
    assert.equal(d.pushed, undefined);
    assert.match(d.error, /^push: /);
    assert.match(readFileSync(join(t.dir, t.finalRel), "utf8"), /Not pushed yet/);

    renameSync(`${t.bare}.away`, t.bare);
    const plan = JSON.parse(t.fs("deliver", t.id, "--json").out);
    assert.deepEqual(plan.steps, ["push"]);
    assert.equal(t.fs("deliver", t.id, "--approve", plan.hash).code, 0);
    assert.equal(t.manifest().delivery.pushed, true);
    assert.equal(t.manifest().delivery.error, undefined);
    assert.equal(t.git("rev-list", "--count", "main..HEAD"), "1", "no second commit");
    const report = readFileSync(join(t.dir, t.finalRel), "utf8");
    assert.equal(report.match(/## Delivery/g).length, 1, "the section is replaced, not repeated");
    assert.match(report, /Pushed to: `origin`/);
  } finally {
    t.cleanup();
  }
});

test("deliver refuses a workflow that is not completed, and a new branch name that already exists", () => {
  const t = setup({ ref: null });
  try {
    const mPath = join(t.dir, ".fabwright", "workflows", t.id, "manifest.json");
    const m = t.manifest();
    assert.equal(JSON.parse(t.fs("deliver", t.id, "--json").out).branch, "fabwright/add-feature", "no ref: the other template");
    t.git("branch", "fabwright/add-feature");
    const taken = t.fs("deliver", t.id);
    assert.equal(taken.code, 1);
    assert.match(taken.out, /a branch named fabwright\/add-feature already exists/);
    writeFileSync(mPath, JSON.stringify({ ...m, status: "reviewing" }));
    const r = t.fs("deliver", t.id);
    assert.equal(r.code, 1);
    assert.match(r.err, /is reviewing; only a completed workflow can be delivered/);
  } finally {
    t.cleanup();
  }
});

test("delivery helpers: remotes, branch names, PR body fallback, input checks", () => {
  assert.deepEqual(D.parseRemote("git@github.com:acme/shop.git"), { host: "github.com", path: "acme/shop" });
  assert.deepEqual(D.parseRemote("https://gitlab.example.com/group/sub/app.git"), { host: "gitlab.example.com", path: "group/sub/app" });
  assert.deepEqual(D.parseRemote("ssh://git@github.com:22/acme/shop.git"), { host: "github.com", path: "acme/shop" });
  assert.equal(D.parseRemote("/srv/git/app.git"), null);
  assert.equal(D.parseRemote("file:///srv/git/app.git"), null);

  const cfg = { branchName: { withRef: "feat/{ref}-{slug}", withoutRef: "wf/{id}" } };
  assert.equal(D.branchName({ id: "wf-20261215-add-login", ref: "SPK-9" }, cfg), "feat/spk-9-add-login");
  assert.equal(D.branchName({ id: "wf-20261215-add-login" }, cfg), "wf/wf-20261215-add-login");

  const m = { id: "wf-20261215-x", mode: "full_spec" };
  const other = D.prBodyFromReport("# Relatório\n\n## Pedido\n> r\n\n## Resultado\nFeito.\n\n## Follow-up status\n- x\n", m);
  assert.match(other, /## Pedido[\s\S]*## Resultado\n\nFeito\./, "other headings: the report whole");
  assert.doesNotMatch(other, /Follow-up status/);
  assert.match(other, /Fabwright workflow `wf-20261215-x` \(FULL-SPEC\)\.$/);
  assert.ok(D.prBodyFromReport(`## Outcome\n${"x".repeat(70_000)}\n## Review\nok\n`, m).length <= D.PR_BODY_MAX);

  assert.deepEqual(D.inputErrors({ subject: "s", body: "b\n\nc", title: "t", include: ["a/b.js"] }), []);
  for (const bad of [{ subject: "" }, { subject: "a\nb" }, { subject: "x".repeat(101) }, { body: 3 }, { include: ["../x"] }, { include: ["/abs"] }, { extra: 1 }, []]) {
    assert.notDeepEqual(D.inputErrors(bad), [], JSON.stringify(bad));
  }

  const once = D.withDeliverySection("# R\n\n## Outcome\nok\n", { branch: "b", remote: "origin", commit: "a".repeat(40) });
  const twice = D.withDeliverySection(`${once}\n## Follow-up status\n- later\n`, { branch: "b", remote: "origin", commit: "a".repeat(40), pushed: true });
  assert.equal(twice.match(/## Delivery/g).length, 1);
  assert.match(twice, /Pushed to: `origin`[\s\S]*## Follow-up status\n- later/);
});

test("deliver repeats git's own error when it cannot read HEAD", () => {
  const dir = mkdtempSync(join(tmpdir(), "fabwright-deliver-nogit-"));
  try {
    const m = { id: "wf-20261215-x", status: "completed", tasks: [], artifacts: {} };
    const config = { delivery: { remote: "origin", protectedBranches: [], pullRequest: "none", draft: true, branchName: { withRef: "{ref}-{slug}", withoutRef: "fabwright/{slug}" } }, security: { protectedPaths: [] } };
    assert.throws(() => D.planDelivery({ root: dir, m, config }), /cannot read HEAD: .*not a git repository/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
