# Plan: Add a status badge for orders

## Summary
A new atom, `StatusBadge`, shows an order's status as a coloured badge. Nothing uses it yet; the orders page will adopt it in a later change.

## Approach
- Props: `status` (`"pending"`, `"delivered"` or `"cancelled"`) and an optional `label`, which defaults to the capitalised status.
- Markup: a `span` with `role="status"`, coloured from the theme: pending is `colors.warning`, delivered is `colors.success`, cancelled is `colors.danger`, with `colors.onColor` text.
- Lives in `src/components/atoms/StatusBadge/`, next to the existing atoms.
- No dependencies.

## Tasks
| ID | Title | Role | Files |
|---|---|---|---|
| T1 | Create the StatusBadge atom | frontend-worker | src/components/atoms/StatusBadge/ |

## Risks
- None beyond following the existing component pattern.
