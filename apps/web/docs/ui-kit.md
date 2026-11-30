# Nam Việt UI Kit v1
Single UI contract for the product frontend. React 19, Tailwind 4. One source for DEV and LIVE; do not copy component definitions into feature folders.

## Structure
- src/ui-kit/theme.css: semantic color, spacing, density, typography, light/dark, Tailwind aliases.
- src/ui-kit/kit.css: common component and HTML element styles.
- src/ui-kit/primitives.tsx + index.ts: typed component API.
- src/ui-kit/Showcase.tsx: authenticated /admin/ui-kit catalog, synthetic local examples only; no API writes.
- src/product/Controls.tsx: compatibility export of the shared Button.
- src/product/components.css: existing compact controls, backed by the same tokens.
- src/style.css: technical workbench scoped to .shell; global reset only outside it.

## Rules
Use 4px spacing, 8px gaps, 8–12px panels, 32px controls/rows, 40px mobile controls, 4px control radius, 6px panel radius. No decorative page intros. Do not create local color palettes or override control heights. Use semantic Tailwind classes (bg-surface, text-ink, text-muted, border-line, bg-brand, rounded-control). Keep business logic, API calls, authorization and idempotency in feature modules. Components do not grant permissions. Use native dialog, labelled inputs, focus-visible and disabled/busy states. DataTable receives typed rows and cell renderers; pagination must use server cursors for real data.

## Components
Button, Input, Select, Textarea, Checkbox, Field, Panel, Toolbar, Stack, Badge, Alert, EmptyState, Loading, DataTable, Pagination, Dialog. Add new variants to this kit, not per-screen CSS. Existing page-specific layout CSS stays until migrated; do not claim all legacy JSX is already converted. Technical workbench stays separate.
