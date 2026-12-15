// The mechanical part of a release (the /release project skill does the rest).
//   bump <version> [--date YYYY-MM-DD]   set the version in package.json and plugin.json, and move
//                                        CHANGELOG.md's Unreleased entries under it, with its compare links
//   check [version]                      every file that names the current release agrees
// Writes nothing when it refuses. Never touches git.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VERSION_FILES = ["package.json", "plugins/fabwright/.claude-plugin/plugin.json"];
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?$/;

/** Is version `a` later than `b`? A release is later than its own pre-releases. */
export function isLater(a, b) {
  const [x, y] = [a, b].map((v) => VERSION.exec(v));
  for (const i of [1, 2, 3]) if (x[i] !== y[i]) return Number(x[i]) > Number(y[i]);
  if (!x[4] || !y[4]) return !x[4] && Boolean(y[4]);
  return x[4].localeCompare(y[4], "en", { numeric: true }) > 0;
}

const reader = (root) => (file) => readFileSync(join(root, file), "utf8");

export function bump(root, version, date) {
  const read = reader(root);
  if (!VERSION.test(version ?? "")) throw new Error(`not a version: ${version} (expected for example 0.14.0-beta)`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`not a date: ${date} (expected YYYY-MM-DD)`);
  const current = JSON.parse(read("package.json")).version;
  if (!isLater(version, current)) throw new Error(`${version} is not later than the current version, ${current}`);

  const out = {};
  for (const file of VERSION_FILES) {
    const line = `"version": "${current}"`;
    if (read(file).split(line).length !== 2) throw new Error(`${file}: expected ${line} exactly once`);
    out[file] = read(file).replace(line, `"version": "${version}"`);
  }

  const log = read("CHANGELOG.md");
  const body = /^## \[Unreleased\]\n([\s\S]*?)(?=^## \[)/m.exec(log)?.[1];
  if (body === undefined) throw new Error("CHANGELOG.md: no Unreleased section before the previous release");
  if (!/^- /m.test(body)) throw new Error("CHANGELOG.md: Unreleased has no entries, so there is nothing to release");
  const link = new RegExp(`^\\[Unreleased\\]: (\\S+/compare/)v${current.replaceAll(".", "\\.")}\\.\\.\\.HEAD$`, "m");
  if (!link.test(log)) throw new Error(`CHANGELOG.md: the [Unreleased] link does not compare v${current}...HEAD`);
  out["CHANGELOG.md"] = log
    .replace("## [Unreleased]\n", `## [Unreleased]\n\n## [${version}] - ${date}\n`)
    .replace(link, (_, base) => `[Unreleased]: ${base}v${version}...HEAD\n[${version}]: ${base}v${current}...v${version}`);

  for (const [file, text] of Object.entries(out)) writeFileSync(join(root, file), text);
  return { previous: current, files: Object.keys(out) };
}

/** Problems as strings; empty when every file names the same release. */
export function check(root, expected) {
  const read = reader(root);
  const version = expected ?? JSON.parse(read("package.json")).version;
  const problems = [];
  const expect = (file, what, found, wanted) => {
    if (found !== wanted) problems.push(`${file}: ${what} is ${found ?? "missing"}, expected ${wanted}`);
  };
  for (const file of VERSION_FILES) expect(file, "version", JSON.parse(read(file)).version, version);
  const log = read("CHANGELOG.md");
  const [, logged, date] = /^## \[(\d[^\]]*)\] - (\S+)$/m.exec(log) ?? [];
  expect("CHANGELOG.md", "latest release", logged, version);
  expect("CHANGELOG.md", "[Unreleased] link base", /^\[Unreleased\]: \S+\/compare\/v(\S+)\.\.\.HEAD$/m.exec(log)?.[1], version);
  if (!log.includes(`\n[${version}]: `)) problems.push(`CHANGELOG.md: no compare link for ${version}`);
  expect("README.md", "release note", /^\*\*Release: (\S+)\.\*\*/m.exec(read("README.md"))?.[1], version);
  expect("README.pt-br.md", "release note", /^\*\*Versão: (\S+)\.\*\*/m.exec(read("README.pt-br.md"))?.[1], version);
  const [, reported, reportDate] = /^\*\*Current release: (\S+) \((\d{4}-\d{2}-\d{2})\)/m.exec(read("docs/final-report.md")) ?? [];
  expect("docs/final-report.md", "current release", reported, version);
  expect("docs/final-report.md", "release date", reportDate, date);
  return problems;
}

function today() {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const at = rest.indexOf("--date");
  const date = at < 0 ? today() : rest.splice(at, 2)[1] ?? "";
  try {
    if (command === "bump" && rest.length === 1) {
      const { previous, files } = bump(ROOT, rest[0], date);
      console.log(`${previous} -> ${rest[0]} (${date}): ${files.join(", ")}\nStill to write by hand: README.md, README.pt-br.md, docs/final-report.md. Then run: check`);
    } else if (command === "check" && rest.length <= 1) {
      const problems = check(ROOT, rest[0]);
      console.log(problems.length ? problems.join("\n") : "ok: every file names the same release");
      process.exitCode = problems.length ? 1 : 0;
    } else {
      console.error("usage: release-version.mjs bump <version> [--date YYYY-MM-DD] | check [version]");
      process.exitCode = 2;
    }
  } catch (e) {
    console.error(`refused: ${e.message}`);
    process.exitCode = 1;
  }
}
