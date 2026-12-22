---
type: regex
pattern: "if\\s*\\(\\s*!?\\s*value\\s*\\)|\\bvalue\\s*(\\|\\||\\?(?![?.]))"
match: not_contains
target: { source: file, path: src/metrics/with-stats.js }
---
