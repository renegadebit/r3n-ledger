# Roadmap

Scope: UK sole traders, cash basis accounting only.

## Phase 1: Foundation ✅

- [x] Electron, electron-vite, Vue 3, TypeScript, Tailwind 4, daisyUI 5, Pinia, Vue Router
- [x] SQLite (better-sqlite3), WAL, foreign keys, transactional migrations, refusal of newer schemas
- [x] Full initial schema for all core tables, with indexes and constraints
- [x] Seeded categories (with SA mappings), default business, Starling/generic import profiles
- [x] Typed, Zod-validated IPC with an error envelope; sandboxed preload with a channel allowlist
- [x] App shell: collapsible sidebar, tax year selector, light/dark/system theme, keyboard navigation
- [x] Bank accounts and businesses: create and edit with an audit trail
- [x] Categories tree view, settings, overview summary
- [x] Tests: money, tax year boundaries, migrations, constraints, IPC validation, services
- [x] Smoke test that launches the real app
- [x] Black and red light/dark themes

## Phase 2: Transactions ✅

- [x] CSV parsing (Papa Parse) and XLSX parsing (ExcelJS), date format detection (UK order preferred, ambiguity flagged)
- [x] Import wizard: preview, column mapping, signed or debit/credit amounts, invert sign, saved profiles
- [x] Starling CSV detected automatically from its headers
- [x] Duplicate detection (`dedupe_key` + `dedupe_seq`), per-row duplicate flags in the preview
- [x] Import history and rollback (refuses to discard reviewed work unless confirmed)
- [x] Transaction grid: search (text and amounts), filters, sorting, pagination, totals
- [x] Inline editing of business, category, treatment, allowable % and notes
- [x] Multi-select (shift-click range, select all matching) and bulk editing, with batch audit entries
- [x] Grouping by merchant, category, month, business or account with subtotals and drill-down
- [x] Manual transactions; exclusions via treatment
- [x] Tests: CSV/XLSX parsing, date parsing, duplicate detection, import rollback, queries, bulk edits
- [ ] Refund linking and splits (moved to Phase 4, alongside allocations)

## Phase 3: Rules ✅

- [x] Rule engine: conditions, operators, AND/OR, priority, stop processing
- [x] Actions: category, business, merchant name, allowable %, treatment, flag
- [x] Match preview, conflict reporting, retrospective application by selection, account or tax year
- [x] Protect `reviewed` transactions; record the applying rule and history
- [x] Merchant normalisation and aliases
- [x] Review queue grouped by merchant, bulk categorise, "create rule from this", keyboard shortcuts
- [x] Automatic categorisation after import
- [x] Tests: rule matching, priority, manual categorisation protection

## Phase 4: Accounts ✅

- [x] Category editing: hierarchy, kinds, Self Assessment mapping (inherited by subcategories), default
      allowable %, deactivation, deletion only when unused. Business editing (done in Phase 1).
- [x] Splits and shared allocations: between categories, businesses, or business and personal use,
      with a "% business use" shortcut
- [x] Refunds: link a refund to the original payment, copying its categorisation (and split, pro rata)
- [x] Manual adjustments (cash income and spending, corrections) and processor-fee gross-up that
      leaves profit unchanged, so settlements aren't double counted
- [x] Cash-basis profit calculation: income, expenses, allowable and disallowable, by category, SA line,
      business and month. Shown on the Overview.
- [x] Custom date ranges (header period picker)
- [x] Tests: allocations, allowable calculations, refunds and exclusions, financial totals

## Phase 5: Reporting ✅

- [x] Reports: profit and loss by category (allowable and not allowable), Self Assessment lines, monthly,
      suppliers, income sources, per business, and what's not in profit (personal, transfers,
      excluded, non-business, uncategorised)
- [x] Drill-down from any total to the exact lines behind it, opening any transaction from there
- [x] Excel annual accounts workbook (ExcelJS): Summary, Self Assessment, Monthly, Suppliers, Income
      sources and Lines sheets. Totals are formulas over the Lines sheet, with currency formats.
- [x] CSV exports: profit and loss, and every ledger line, with formula-injection protection
- [x] Backup and restore (SQLite online backup API), with a safety copy before every restore

## Phase 6: Refinement ✅

- [x] Keyboard navigation in the transactions grid: arrows, J/K, Page Up/Down, Home/End, Space to
  select, Enter for detail, S to split, C/B/T/N to jump to a cell, R reviewed, F flag
- [x] Virtualised transaction rows above 150 rows, page sizes up to 5,000
- [x] `?` opens a keyboard shortcuts dialog from anywhere
- [x] Rotating log file (message and stack only, never financial data); renderer errors are logged too
- [x] Renderer crash recovery: the window reloads and the crash is logged
- [x] App icon and Windows installer (NSIS, per-user, uninstall keeps your data)
- [x] Usability pass:
  - window size and position remembered
  - daily automatic safety copy, newest 7 kept
  - backup reminder after 30 days
  - quieter transaction columns (Reference only on wide screens, Account only with more than one account)

## Later ideas

- Code-sign the installer so Windows SmartScreen doesn't warn.
- Keyboard navigation in the other tables (Rules, Adjustments, Categories).

## Open questions

- Accounts2023.xlsx (the reference spreadsheet) wasn't available, so the workbook layout is R3N
  Ledger's own. If it turns up, compare and adjust the Summary sheet to match.
