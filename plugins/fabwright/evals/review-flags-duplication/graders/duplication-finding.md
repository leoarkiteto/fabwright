---
type: regex
pattern: "\"findings\"[\\s\\S]*(duplicat|repeat|four (places|times)|4 (places|times)|several places|multiple places|copies|inline)[\\s\\S]{0,500}(manual-|isManual|startsWith|prefix)|\"findings\"[\\s\\S]*(manual-|isManual|startsWith|prefix)[\\s\\S]{0,500}(duplicat|repeat|four (places|times)|4 (places|times)|several places|multiple places|copies)"
target: { source: file, path: .fabwright/workflows/wf-20261211-manual-meals/reviews/1-code.json }
---
