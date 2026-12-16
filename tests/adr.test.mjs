// docs/adr/: numbering and status, and references to ADRs resolve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIR = join(ROOT, "docs/adr");
const files = readdirSync(DIR).sort();

test("ADRs are numbered 0001 upwards, without gaps or duplicates", () => {
  files.forEach((f, i) => {
    assert.match(f, /^\d{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$/, f);
    assert.equal(Number(f.slice(0, 4)), i + 1, `${f}: expected number ${i + 1}`);
  });
});

test("every ADR has a known status and one title", () => {
  for (const f of files) {
    const text = readFileSync(join(DIR, f), "utf8");
    assert.match(text, /^---\nstatus: (proposed|accepted|deprecated|superseded by ADR-\d{4})\n---\n+# \S/, f);
    assert.equal(text.match(/^# /gm).length, 1, `${f}: one title`);
  }
});

test("ADR references in the docs and contracts name an existing ADR", () => {
  const docs = ["docs/adr", "docs/contracts", "docs/guide"].flatMap((d) => readdirSync(join(ROOT, d)).map((f) => `${d}/${f}`));
  for (const f of [...docs, "docs/architecture.md", "CLAUDE.md", "CHANGELOG.md"]) {
    for (const [, n] of readFileSync(join(ROOT, f), "utf8").matchAll(/\bADR-(\d{4})\b/g)) {
      assert.ok(Number(n) >= 1 && Number(n) <= files.length, `${f}: ADR-${n} does not exist`);
    }
  }
});
