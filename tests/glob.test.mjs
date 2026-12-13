import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesAny, globsMayOverlap, scopeWarnings } from "../plugins/fabwright/lib/glob.mjs";

test("glob matching", () => {
  assert.ok(matchesAny("src/api/refunds/routes.ts", ["src/api/refunds/**"]));
  assert.ok(matchesAny("src/api/refunds/routes.ts", ["src/**/*.ts"]));
  assert.ok(matchesAny("src/a.ts", ["src/**/*.ts"]), "** matches zero segments");
  assert.ok(!matchesAny("src/api/refunds.ts", ["src/api/refunds/**"]));
  assert.ok(!matchesAny("src/a/b.ts", ["src/*.ts"]), "* does not cross segments");
  assert.ok(matchesAny("config/.env", [".env"]), "slash-less pattern matches at any depth");
  assert.ok(matchesAny("a.key", ["**/*.key"]));
  assert.ok(!matchesAny("src/a.tsx", ["src/*.ts"]));
});

test("overlap is conservative", () => {
  assert.ok(!globsMayOverlap(["src/api/**"], ["web/src/**"]));
  assert.ok(globsMayOverlap(["src/**"], ["src/api/**"]));
  assert.ok(globsMayOverlap(["src/api/routes.ts"], ["src/api/*.ts"]));
  assert.ok(!globsMayOverlap(["src/api/routes.ts"], ["src/web/*.ts"]));
  assert.ok(globsMayOverlap(["*.md"], ["docs/**"]), "depth-agnostic patterns assume overlap");
  assert.ok(!globsMayOverlap(["tests/refunds/**"], ["src/api/refunds/**"]));
});

test("brackets are literal, so Next.js dynamic segments are written as they are", () => {
  assert.ok(matchesAny("app/recipes/[slug]/page.tsx", ["app/recipes/[slug]/page.tsx"]));
  assert.ok(matchesAny("app/[[...rest]]/page.tsx", ["app/[[...rest]]/page.tsx"]));
  assert.ok(matchesAny("app/recipes/[slug]/page.tsx", ["app/recipes/*/page.tsx"]));
  // The fnmatch escape a model may reach for matches nothing.
  assert.ok(!matchesAny("app/recipes/[slug]/page.tsx", ["app/recipes/[[]slug]/page.tsx"]));
});

test("scope warnings: bracket escapes and literal paths in missing folders", () => {
  const dirs = new Set(["app/recipes/[slug]", "src"]);
  const exists = (d) => dirs.has(d);
  const w = scopeWarnings(["app/recipes/[[]slug]/page.tsx", "app/recipes/[slug]/page.tsx", "src/new.ts", "scr/typo.ts", "lib/**", "README.md"], exists);
  assert.deepEqual(w.map((x) => x.pattern), ["app/recipes/[[]slug]/page.tsx", "scr/typo.ts"]);
  assert.match(w[0].message, /brackets are literal.*write app\/recipes\/\[slug\]\/page\.tsx/);
  assert.match(w[1].message, /folder scr\/ does not exist/);
  assert.deepEqual(scopeWarnings(["a/[]]x/b.ts"], () => true).length, 1, "[]] is an escape too");
});
