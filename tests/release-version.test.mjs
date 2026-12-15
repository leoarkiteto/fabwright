// scripts/release-version.mjs: the mechanical part of the /release project skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bump, check, isLater } from "../scripts/release-version.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const BASE = "https://github.com/o/r/compare/";
const PLUGIN_JSON = "plugins/fabwright/.claude-plugin/plugin.json";

function fixture(t, unreleased = "\n### Added\n\n- A thing.\n") {
  const root = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    "package.json": '{\n  "version": "0.2.0-beta"\n}\n',
    [PLUGIN_JSON]: '{\n  "version": "0.2.0-beta"\n}\n',
    "CHANGELOG.md": `# Changelog\n\n## [Unreleased]\n${unreleased}\n## [0.2.0-beta] - 2026-01-01\n\n- Old.\n\n[Unreleased]: ${BASE}v0.2.0-beta...HEAD\n[0.2.0-beta]: ${BASE}v0.1.0-beta...v0.2.0-beta\n`,
    "README.md": "**Release: 0.2.0-beta.** Old.\n",
    "README.pt-br.md": "**Versão: 0.2.0-beta.** Antigo.\n",
    "docs/final-report.md": "**Current release: 0.2.0-beta (2026-01-01), old.**\n",
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return { root, read: (f) => readFileSync(join(root, f), "utf8"), write: (f, s) => writeFileSync(join(root, f), s) };
}

test("this repository names one release everywhere", () => {
  assert.deepEqual(check(REPO), []);
});

test("bump moves Unreleased under the version and updates the links; check names the notes left to write", (t) => {
  const { root, read, write } = fixture(t);
  assert.deepEqual(check(root), []);
  assert.equal(bump(root, "0.3.0-beta", "2026-02-03").previous, "0.2.0-beta");
  for (const f of ["package.json", PLUGIN_JSON]) assert.equal(JSON.parse(read(f)).version, "0.3.0-beta");
  const log = read("CHANGELOG.md");
  assert.ok(log.includes("## [Unreleased]\n\n## [0.3.0-beta] - 2026-02-03\n\n### Added\n\n- A thing.\n"), log);
  assert.ok(log.includes(`[Unreleased]: ${BASE}v0.3.0-beta...HEAD\n[0.3.0-beta]: ${BASE}v0.2.0-beta...v0.3.0-beta\n[0.2.0-beta]: `), log);

  assert.deepEqual(check(root).map((p) => p.split(":")[0]), ["README.md", "README.pt-br.md", "docs/final-report.md", "docs/final-report.md"]);
  write("README.md", "**Release: 0.3.0-beta.** New.\n");
  write("README.pt-br.md", "**Versão: 0.3.0-beta.** Novo.\n");
  write("docs/final-report.md", "**Current release: 0.3.0-beta (2026-02-04), new.**\n");
  assert.match(check(root).join(), /release date is 2026-02-04, expected 2026-02-03/);
  write("docs/final-report.md", "**Current release: 0.3.0-beta (2026-02-03), new.**\n");
  assert.deepEqual(check(root), []);
});

test("bump refuses and writes nothing: bad version or date, not later, nothing to release", (t) => {
  const { root, read } = fixture(t);
  const before = read("CHANGELOG.md");
  assert.throws(() => bump(root, "v0.3.0", "2026-02-03"), /not a version/);
  assert.throws(() => bump(root, undefined, "2026-02-03"), /not a version/);
  assert.throws(() => bump(root, "0.3.0-beta", "tomorrow"), /not a date/);
  assert.throws(() => bump(root, "0.2.0-beta", "2026-02-03"), /not later/);
  assert.equal(read("CHANGELOG.md"), before);
  const empty = fixture(t, "");
  assert.throws(() => bump(empty.root, "0.3.0-beta", "2026-02-03"), /nothing to release/);
  assert.match(empty.read("package.json"), /0\.2\.0-beta/);
});

test("version order", () => {
  for (const [a, b] of [["0.10.0-beta", "0.9.0-beta"], ["1.0.0", "1.0.0-beta"], ["1.0.0-beta.10", "1.0.0-beta.9"], ["0.11.1-beta", "0.11.0-beta"]]) {
    assert.ok(isLater(a, b), `${a} > ${b}`);
    assert.ok(!isLater(b, a), `${b} < ${a}`);
  }
});
