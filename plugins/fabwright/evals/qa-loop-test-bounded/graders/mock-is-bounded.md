---
type: regex
pattern: "throw |assert\\.fail|Promise\\.reject|(calls|count|polls|attempts|n|i)\\w*\\s*(>=?|<=?)\\s*\\w+|(\\?\\?|\\|\\|)\\s*[\\\"']done"
target: { source: file, path: test/jobs.test.js }
---
