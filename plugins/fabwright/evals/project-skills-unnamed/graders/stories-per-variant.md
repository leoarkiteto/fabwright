---
type: regex
pattern: "^(?=[\\s\\S]*export const Pending\\b)(?=[\\s\\S]*export const Delivered\\b)(?=[\\s\\S]*export const Cancelled\\b)"
target: { source: file, path: src/components/atoms/StatusBadge/StatusBadge.stories.js }
---
