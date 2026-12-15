---
name: ui-component
description: Create or change a UI component in src/components (Atomic Design) - layer, folder layout, the four required files and the markup rules.
---

# UI component

## Layout

- Folder: `src/components/<layer>/<Name>/`, where `<layer>` is `atoms`, `molecules` or `organisms`.
- Four files, all required: `index.js`, `<Name>.js`, `<Name>.stories.js`, `<Name>.test.js`.
- `index.js` only re-exports: `export { <Name> } from "./<Name>.js";`

## `<Name>.js`

- `export function <Name>(props = {})` returns an HTML string.
- Colours, spacing and radii come from `src/ui/theme.js`. Never write a literal colour.
- Every piece of text goes through `escapeHtml` from `src/utils/html.js`.
- The root element carries `data-component="<Name>"`. Older components such as `SaveButton` predate this rule; new ones must follow it.

## Then

Write the stories with the `component-stories` skill and the tests with the `component-test` skill.
