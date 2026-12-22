---
type: regex
pattern: "header\\(name, value\\)\\s*\\{\\s*headers\\[name\\.toLowerCase\\(\\)\\]\\s*=\\s*value;"
match: not_contains
target: { source: file, path: src/http/response.js }
---
