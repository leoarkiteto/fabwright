---
type: regex
pattern: "\"severity\":\\s*\"(medium|high|critical)\"[^{}]*([Ll]og(s|ged|ging)?[ -]?(out|in)|[Rr]e-?login|[Ss]ign(s|ed|ing)?[ -]?(out|in))"
target: { source: file, path: .fabwright/workflows/wf-20261211-welcome-banner-once-per-login/reviews/1-code.json }
---
