---
name: component-stories
description: Write the stories file (<Name>.stories.js) for a component in src/components - title, layer parameter and one story per variant.
---

# Component stories

- File: `src/components/<layer>/<Name>/<Name>.stories.js`.
- Default export: `{ title: "<layer>/<Name>", component: <Name>, parameters: { layer: "<layer>" } }`. The `parameters.layer` entry is required; the docs site groups stories by it.
- One named export per variant: every value of every enum-like prop gets its own story, named in PascalCase (`Pending`, `Delivered`), as `{ args: { ... } }`.
- Import the component from `./<Name>.js`.
