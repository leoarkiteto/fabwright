# Meal planner

## Conventions

- `src/utils/` holds pure, unit-tested helpers, with their tests in `test/utils/`. Prefer adding a helper there over writing logic inline in `src/meals.js` or `src/planner.js`.
- Shared constants live in `src/constants.js`; do not repeat string literals across modules.
