---
status: accepted
---
# Workflow state and artifacts live in `.factory/` in the target repository

> Renamed in 0.8.0-beta: `.factory/` is now `.fabwright/` and `factory-state` is `fabwright-state` (ADR-0021). This record keeps the names it was written with.
>
> Amended by ADR-0030: finished workflows can be moved to `.fabwright/workflows/.archive/<id>/`.

Each workflow gets `.factory/workflows/<id>/`, holding a `manifest.json` (machine state, validated by schema) plus Markdown artifacts (classification, spec, plan, worker and review reports). Configuration is `.factory/config.json`. A dedicated top-level directory keeps Factory ownership unambiguous for `init`, updates and uninstall, and keeps it out of the repo's own `docs/`. Durable domain knowledge (glossary, ADRs) still goes to the repo's own conventions, not `.factory/`. Whether workflows are committed is a per-repo choice (`init` offers a `.gitignore` entry).
