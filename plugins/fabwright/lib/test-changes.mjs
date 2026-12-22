// Which existing tests a workflow changed (ADR-0038). A suite that passes after
// its assertions were rewritten does not show that the old behaviour still
// holds, so the user must hear about it. Adding tests to a file is not reported.
// Read-only, and no configuration: test files are recognised by their path.

import { git } from "./git.mjs";

const TEST_PATH = [
  /(^|\/)(tests?|specs?|__tests__|__snapshots__|testdata|e2e|cypress)\//i,
  /[._-](test|spec|e2e|cy)\.[^/.]+$/i,
  /(^|\/)test_[^/]+\.py$/,
  /(^|\/)[^/]+Tests?\.(java|kt|kts|cs|swift|scala|php)$/,
  /\.(snap|golden)$/,
];

/** Whether a repository-relative path looks like a test, a snapshot or test data. */
export const isTestPath = (path) => !/\.(md|mdx)$/i.test(path) && TEST_PATH.some((re) => re.test(path));

const TEST_FILE = [/[._-](test|spec|e2e|cy)\.[^/.]+$/i, /(^|\/)test_[^/]+\.py$/, /(^|\/)[^/]+Tests?\.(java|kt|kts|cs|swift|scala|php)$/];

/** Whether a path is a file of tests a runner takes: not a helper, a snapshot or test data. */
export const isTestFile = (path) => !/\.(mdx?|snap|golden|json|ya?ml|txt)$/i.test(path) && TEST_FILE.some((re) => re.test(path));

// Lines that say nothing about what a test asserts: punctuation, comments, imports.
const NEUTRAL = /^(?:[^\p{L}\p{N}]*$|\/\/|\/?\*|#(?!\[)|import\b|from\s+\S+\s+import\b|export\s.*\sfrom\s|(?:const|let|var)\s.*=\s*require\()/u;

// Turns every other test off, wherever it is added.
const ONLY = /\b(?:it|test|describe|context|suite)\.only\b/;
// Turns a test off. In a hunk that also declares a test, it is usually the new test's own skip
// ("fish is not installed"), so it counts only where no test is declared.
const SKIP = /\b(?:describe|context|suite)\.skip\b|\bxdescribe\s*\(|\b[tb]\.Skip(?:f|Now)?\(|@pytest\.mark\.(?:skip|xfail)|@unittest\.(?:skip|expectedFailure)|@(?:Disabled|Ignore)\b|#\[ignore\b/;
const DECLARES = /^(?:func\s+(?:\([^)]*\)\s*)?Test\w*\s*\(|(?:async\s+)?def\s+test|x?(?:it|test)(?:\.\w+)*\s*\(|@Test\b|#\[(?:\w+::)?test\b)/;

/** The lines of a test file that say what it tests, trimmed: no imports, comments or punctuation. */
export const testLines = (text) => text.split("\n").map((l) => l.trim()).filter((l) => !NEUTRAL.test(l));

/** Whether a line turns off its test, or every other one. */
export const turnsTestsOff = (line) => ONLY.test(line) || SKIP.test(line) || /\b(?:it|test)\.(?:skip|todo)\b|\bx(?:it|test)\s*\(/.test(line);

/**
 * What a `git diff -U0` of one test file did to the tests that were there:
 * { removed, disabled }. `removed` counts lines that are gone or rewritten; a
 * line that only moved is not one. `it("x")` turned into `it.skip("x")` counts
 * there, as a rewritten line.
 */
export function readTestDiff(patch) {
  const lines = patch.split("\n");
  const start = lines.findIndex((l) => l.startsWith("@@"));
  if (start === -1) return { removed: 0, disabled: false };
  const added = new Map();
  const removed = [];
  let disabled = false;
  let hunk = { skip: false, declares: false };
  const closeHunk = () => {
    if (hunk.skip && !hunk.declares) disabled = true;
    hunk = { skip: false, declares: false };
  };
  for (const line of lines.slice(start)) {
    if (line.startsWith("@@")) closeHunk();
    const text = line.slice(1).trim();
    if (line.startsWith("+")) {
      added.set(text, (added.get(text) ?? 0) + 1);
      if (ONLY.test(text)) disabled = true;
      if (SKIP.test(text)) hunk.skip = true;
      if (DECLARES.test(text)) hunk.declares = true;
    } else if (line.startsWith("-") && !NEUTRAL.test(text)) removed.push(text);
  }
  closeHunk();
  let count = 0;
  for (const text of removed) {
    const moved = added.get(text) ?? 0;
    if (moved) added.set(text, moved - 1);
    else count++;
  }
  return { removed: count, disabled };
}

/**
 * Test files that existed at `baseRef` and whose tests the working tree
 * changed, removed or turned off: [{ path, change }]. null when it cannot be
 * known (no baseRef, or not a git repository).
 */
export function existingTestChanges(root, baseRef) {
  if (!baseRef) return null;
  const DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--relative", "-M"];
  const r = git(root, [...DIFF, "--name-status", "-z", baseRef, "--", ".", ":(exclude).fabwright"]);
  if (!r.ok) return null;
  const fields = r.raw.split("\0");
  const out = [];
  for (let i = 0; i + 1 < fields.length;) {
    const code = fields[i++][0];
    const from = fields[i++];
    const path = code === "R" || code === "C" ? fields[i++] : from;
    if (code === "A" || code === "C" || !isTestPath(from)) continue;
    if (code === "D") {
      out.push({ path, change: "deleted" });
      continue;
    }
    const d = git(root, [...DIFF, "-w", "-U0", baseRef, "--", ...new Set([from, path])]);
    if (/^Binary files /m.test(d.raw)) {
      out.push({ path, change: "binary content changed" });
      continue;
    }
    const { removed, disabled } = readTestDiff(d.raw);
    const what = [];
    if (removed) what.push(`${removed} existing line${removed === 1 ? "" : "s"} changed or removed`);
    if (disabled) what.push("a skip or only marker added");
    if (what.length) out.push({ path, change: what.join("; ") });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** One line for command output, or null when there is nothing to say. */
export function testChangesLine(changes) {
  if (!changes?.length) return null;
  const shown = changes.slice(0, 20).map((c) => `${c.path} (${c.change})`).join(", ");
  return `existing tests changed: ${shown}${changes.length > 20 ? ` and ${changes.length - 20} more` : ""}`;
}

/**
 * The changed tests that the final report does not explain. An explanation is a
 * list item with the path in backticks and a reason; the Changes table names
 * every file, so a table row does not count. No heading is required, because the
 * report may be in any language.
 */
export function unexplainedTestChanges(changes, reportText) {
  const items = reportText.split("\n").filter((l) => /^\s*[-*]\s/.test(l));
  return (changes ?? []).filter(({ path }) => !items.some((l) => l.includes(`\`${path}\``) && l.replace(/`[^`]*`/g, "").replace(/[^\p{L}]/gu, "").length >= 10));
}
