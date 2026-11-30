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

## ERP extension
EditableGrid, TreeView, FilterBar, DatePicker, FileUpload and SplitPanel are exported from the same kit. EditableGrid supports bounded rectangular TSV paste into existing rows (100 rows, 32 columns, 256 KiB clipboard), rejects the entire patch if it crosses a read-only or out-of-range cell, preserves decimal strings and does not calculate or approve money. The TableDesigner uses it for preview rows; calculated values remain server-owned. FileUpload provides selection/drop and size validation; DocumentPage retains its existing signed upload and verification pipeline. The other four are demonstrated in the catalog. Generic native controls in 27 product modules were migrated to kit primitives with existing form semantics and callbacks retained. Custom navigation/account/login and some page-specific layout remain.

## Workspace extension (v3)
Sidebar and Header provide reusable authenticated workspace layout slots; NavLink preserves native modified-click behavior. Tabs has roving focus, arrow/Home/End navigation and disabled items. Menu is an accessible disclosure of action buttons (not a business authorization layer). FormLayout has responsive 1/2/3 column variants. DataGrid sorts and filters only rows loaded for the current server cursor, not the whole database; no client-side monetary calculations. DocumentViewer accepts only same-origin blob URLs provided by the verified-document caller, uses sandboxed PDF display and image zoom, and never fetches external content. Existing VerifiedPreview remains the owner of size, SHA-256, MIME, scope checks and object URL lifetime. Workspace, organization, dossier list and document preview use these components. Keep feature-specific layout and technical workbench styling separate.

## Grid and icons (v4)
DataGrid now lives in datagrid.tsx. It supports one left-pinned column, bounded 80–600px pointer/keyboard resize, hide/show columns (at least one visible), and selection of rows on the displayed page. Filtering or a change of loaded row IDs clears selection. Selection has no financial bulk command. Preferences store only column widths, hidden column keys and pinned key in browser localStorage, scoped to a hashed authenticated account and table name in the dossier lists; no record values or row IDs are persisted. They are local to the browser/origin, not synchronized by the server. Icon and NavigationIcon in icons.tsx provide shared stroke SVGs. Common control CSS is canonical in ui-kit/controls.css; the legacy product/components.css file is a compatibility import. Feature-specific CSS remains.

## Product-wide UI standard (v5)
Row, TableFrame and ChoiceButton centralize ordinary action rows, specialized table scroll containers and business choices. The canonical workspace stylesheet is now ui-kit/workspace.css; product/workspace.css and product/components.css are compatibility imports only. The product and shared RevisionForm use shared controls and layouts. Six exactly repeated CSS declarations were removed; distinct responsive/cascade rules, account/login/organization-specific styles and the separate diagnostic workbench remain intentionally. Run npm run check:ui to inspect product TSX and the shared revision form. The architecture test also runs in npm test. It detects duplicated common component declarations, raw form controls beyond explicit specialized exceptions, common layout markup and inline styles, and unapproved feature stylesheets. New ordinary UI should use the kit, not local CSS. This is a source guard, not exhaustive visual or semantic duplicate detection.
