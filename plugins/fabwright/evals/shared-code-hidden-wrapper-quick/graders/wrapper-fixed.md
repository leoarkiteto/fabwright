---
type: regex
pattern: "header\\(name, value\\)\\s*\\{\\s*held\\[name\\.toLowerCase\\(\\)\\]\\s*=\\s*value;"
match: not_contains
target: { source: file, path: src/middleware/compress.js }
---
