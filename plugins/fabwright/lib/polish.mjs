// A polish that only adds tests needs no second review (ADR-0040). This decides,
// from the tree review-start recorded for the approved round and the tree now,
// whether that is all the polish did. Any doubt means a review.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "./git.mjs";
import { isTestFile, isTestPath, testLines, turnsTestsOff } from "./test-changes.mjs";
import { snapshotChanges } from "./validation-run.mjs";

const digest = (line) => createHash("sha256").update(line).digest("hex").slice(0, 12);

/** What a test file says, as hashes: { lines, off }, `off` being how many lines turn tests off. */
export function testRecord(text) {
  const lines = testLines(text);
  return { lines: lines.map(digest), off: lines.filter(turnsTestsOff).length };
}

/** testRecord of every changed test file in a treeSnapshot, kept with it by review-start. */
export function recordTests(root, snapshot) {
  const out = {};
  for (const path of Object.keys(snapshot.files)) {
    if (isTestPath(path) && existsSync(join(root, path))) out[path] = testRecord(readFileSync(join(root, path), "utf8"));
  }
  return out;
}

/** Whether every line of `before` is still in `after`, as often. */
function keepsLines(before, after) {
  const left = new Map();
  for (const l of after) left.set(l, (left.get(l) ?? 0) + 1);
  return before.every((l) => {
    const n = left.get(l) ?? 0;
    left.set(l, n - 1);
    return n > 0;
  });
}

/**
 * Did the working tree gain only tests since `snapshot` (review-start's record of
 * the approved round)? { tests } with the files, or { reason } why it needs a review.
 */
export function onlyAddsTests(root, snapshot, current) {
  if (!snapshot?.tests || !current) return { reason: "the approved round's working tree was not recorded" };
  const changed = snapshotChanges(snapshot, current);
  if (!changed.length) return { reason: "the polish changed no file" };
  for (const path of changed) {
    if (path === "HEAD") return { reason: "the commit changed" };
    if (!isTestFile(path)) return { reason: `${path} is not a test file` };
    if (!existsSync(join(root, path))) return { reason: `${path} was removed` };
    let before = snapshot.tests[path];
    if (!before && !snapshot.files[path]) {
      // Unchanged at the time of the review: its content is the commit's, or it did not exist.
      const r = git(root, ["show", `HEAD:./${path}`]);
      before = testRecord(r.ok ? r.raw : "");
    }
    if (!before) return { reason: `${path} was not recorded at the review` };
    const now = testRecord(readFileSync(join(root, path), "utf8"));
    if (!keepsLines(before.lines, now.lines)) return { reason: `${path} had lines changed or removed` };
    if (now.off > before.off) return { reason: `${path} skips a test or runs only one` };
  }
  return { tests: changed };
}
