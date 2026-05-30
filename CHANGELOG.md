# Changelog

## 0.1.0 — 2026-05-27

Initial release. Vanilla-JS ranked-choice form field — drop-in replacement
for `<select multiple>` that records position as well as value. No
framework, no build step.

### Added
- Auto-init on any `select[multiple][data-rankchoice]`. The original
  `<select>` is hidden and a tap-to-pick / drag-to-reorder widget is
  rendered in its place.
- Ordered hidden `<input name="<name>[]">` fields written into the form
  on every change, so a normal POST carries the ranking as an array
  (Rails-style `params[:favorites] == ["tacos", "pizza"]`).
- `<option selected>` attributes kept in sync on every change for
  server-side fallback compatibility.
- Optional per-option `data-emoji` and select-level `data-value`
  (comma-separated ids in position order) and `data-label`.
- API: `RankChoice.init(el)`, `initAll(scope)`, plus per-instance
  `getValue()`, `setValue(ids)`, `destroy()`.
- Events on the original `<select>`: native `change` and
  `rankchoice:change` (with `detail.value`).
- Progressive enhancement: native multi-select still works as fallback if
  JavaScript fails to load.

### Package
- Name: `@goboldlyforward/rankchoice` (scoped,
  `publishConfig.access: public`).
- License: MIT.
- Files: `rankchoice.js`, `rankchoice.css`, `README.md`, `LICENSE`,
  `CHANGELOG.md`.
