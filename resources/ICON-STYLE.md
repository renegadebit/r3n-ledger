# R3N office suite icons

The editable master is `r3n-ledger-icon.svg`. Ledger uses a bound book with three rows; Mailroom uses two sorting trays. Both use the same 512-unit canvas, charcoal `#101012` tile (16-unit inset, 480-unit square, 104-unit corner radius), and red `#ed2333` symbol. Keep the exterior transparent and the artwork flat, with bold silhouettes and no lettering.

Regenerate `icon.png` (512px) and `icon.ico` (16, 20, 24, 32, 40, 48, 64, 128, 256px) with `npx electron scripts/make-icons.cjs` from the project root. Unset `ELECTRON_RUN_AS_NODE` first if your shell sets it. Existing window and installer references use these files.

The production assets are rendered directly from SVG, replacing the previous illustrated book design.
