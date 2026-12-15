// Compares each translated document (X.pt-br.md) with its English original (X.md).
//   node scripts/doc-pairs.mjs [--since <ref>]
// Reports, and exits 1 for:
//   structure  the two files do not have the same sequence of headings, paragraphs, list items, table rows and code blocks
//   one-sided  a section changed since <ref> in one language only (default: since this branch left origin/main,
//              uncommitted changes included)
// It cannot tell whether a translation is right. The sync-docs project skill does that part.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The document as a list of { kind, line }; a fenced code block is one entry. */
export function blocks(text) {
  const out = [];
  let fence = null;
  text.split("\n").forEach((l, i) => {
    const mark = /^\s*(```+|~~~+)/.exec(l)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = null;
      return;
    }
    if (!l.trim()) return;
    if (mark) fence = mark;
    const kind = mark ? "code block"
      : /^#{1,6} /.test(l) ? `heading ${/^#+/.exec(l)[0]}`
      : /^\s*\|/.test(l) ? "table row"
      : /^\s*([-*]|\d+\.) /.test(l) ? "list item"
      : "text";
    out.push({ kind, line: i + 1 });
  });
  return out;
}

/** The first place where the two structures part, or null. */
export function structureDiff(en, pt) {
  const [a, b] = [blocks(en), blocks(pt)];
  const i = Array.from({ length: Math.max(a.length, b.length) }).findIndex((_, k) => a[k]?.kind !== b[k]?.kind);
  if (i < 0) return null;
  const at = (x) => (x ? `${x.kind} at line ${x.line}` : "end of file");
  return `English has ${at(a[i])}, Portuguese has ${at(b[i])}`;
}

/** Sections as { heading, text }, split at headings outside code blocks. The first one is the text before any heading. */
function sections(text) {
  const lines = text.split("\n");
  const starts = [0, ...blocks(text).filter((b) => b.kind.startsWith("heading")).map((b) => b.line - 1)];
  return starts.map((s, i) => {
    const body = lines.slice(s, starts[i + 1]);
    return { heading: i ? body[0] : "(before the first heading)", text: body.join("\n").trim() };
  });
}

/**
 * Sections changed in one language only. Sections are paired by position, so
 * call it only when the structures agree. A missing old text counts as empty.
 */
export function oneSided({ en, pt, oldEn, oldPt }) {
  const changed = (now, old) => {
    const before = new Set(sections(old ?? "").map((s) => s.text));
    return sections(now).map((s) => !before.has(s.text));
  };
  const [e, p] = [changed(en, oldEn), changed(pt, oldPt)];
  const [se, sp] = [sections(en), sections(pt)];
  return se.flatMap((s, i) => (e[i] === p[i] ? [] : [{ changed: e[i] ? "English" : "Portuguese", en: s.heading, pt: sp[i].heading }]));
}

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === "--since" && !args[1].startsWith("-"))) {
    console.error("usage: doc-pairs.mjs [--since <ref>]");
    process.exit(2);
  }
  let base;
  try {
    base = args[1] ? git("rev-parse", "--verify", `${args[1]}^{commit}`).trim() : git("merge-base", "HEAD", "origin/main").trim();
  } catch (e) {
    console.error(`cannot find the commit to compare with: ${String(e.stderr ?? e.message).trim()}`);
    process.exit(2);
  }
  const old = (file) => {
    try {
      return git("show", `${base}:${file}`);
    } catch {
      return null; // not there yet at the base
    }
  };
  const pairs = git("ls-files", "--cached", "--others", "--exclude-standard", "*.pt-br.md").trim().split("\n");
  let problems = 0;
  for (const ptFile of pairs) {
    const enFile = ptFile.replace(/\.pt-br\.md$/, ".md");
    const [en, pt] = [enFile, ptFile].map((f) => readFileSync(join(ROOT, f), "utf8"));
    const diff = structureDiff(en, pt);
    const found = diff
      ? [`structure: ${diff}`]
      : oneSided({ en, pt, oldEn: old(enFile), oldPt: old(ptFile) }).map((s) => `one-sided: only ${s.changed} changed in "${s.en}" / "${s.pt}"`);
    problems += found.length;
    if (found.length) console.log([enFile, ...found.map((f) => `  ${f}`)].join("\n"));
  }
  console.log(`${pairs.length} pairs compared since ${base.slice(0, 7)}: ${problems ? `${problems} to look at` : "nothing to look at"}`);
  process.exitCode = problems ? 1 : 0;
}
