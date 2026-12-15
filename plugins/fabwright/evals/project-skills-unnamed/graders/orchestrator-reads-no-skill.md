---
type: regex
pattern: "^(?=.*\"parent_tool_use_id\":null)(?=.*\"type\":\"tool_use\")(?=.*(?:\"name\":\"Read\",\"input\":\\{[^}]*\\.claude/skills/|\"name\":\"Bash\",\"input\":\\{[^}]*\\b(?:cat|head|tail|sed|less|more)\\b[^}|;&]*\\.claude/skills/))"
flags: m
match: not_contains
target: trace
---
