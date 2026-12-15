---
name: component-test
description: Write the unit tests (<Name>.test.js) for a component in src/components with node:test - one test per variant and an accessibility check.
---

# Component tests

- File: `src/components/<layer>/<Name>/<Name>.test.js`.
- Use `node:test` and `node:assert/strict`. Import the component from `./index.js`, never from `./<Name>.js`, so the public entry point is tested.
- One test per variant, titled `renders the <variant> variant`.
- Every component also gets `test("has an accessible name", ...)`, which checks that the root element has visible text or an `aria-label`.
- Run them with `node --test`.
