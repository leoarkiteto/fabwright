---
type: regex
pattern: "\\|\\|\\s*fallback"
match: not_contains
target: { source: file, path: src/cache/memory-cache.js }
---
