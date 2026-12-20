# Architecture

## Scope

R3N Ledger is built for UK sole traders using **cash basis** accounting. Income and expenses count on
the date money moves, so there are deliberately no accruals features: no debtors or creditors, no
depreciation, no stock valuation adjustments and no switch between bases.

## Processes and security

```
┌──────────────────────────┐   window.r3n.invoke(channel, input)   ┌──────────────────────────────┐
│ Renderer (Vue 3, Pinia)  │ ─────────────────────────────────────▶ │ Main process (Node, Electron)│
│ sandboxed, no Node       │ ◀───────────── IpcResult<T> ────────── │ Zod-validated handlers       │
└──────────────────────────┘        via preload allowlist           │ services → repositories → DB │
                                                                     └──────────────────────────────┘
```

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, plus a strict Content-Security-Policy.
- The preload (`src/preload/index.ts`) exposes one function, `invoke`, restricted to the channel
  allowlist in `src/shared/ipc/channels.ts`. It has no dependencies, which the sandbox requires.
- The main process accepts IPC only from its own window and renderer URL. It blocks navigation and pop-ups.
- Every response is an `IpcResult` envelope (`{ ok, data }` or `{ ok, error: { code, message } }`).
  Unexpected errors are logged in main and sent to the renderer as a generic `INTERNAL` message, so file
  paths and SQL never reach the renderer.

## Typed IPC contract

`src/shared/ipc/contract.ts` maps each channel to a Zod input schema and an output type.

- **Main**: `HandlerMap` requires exactly one handler per channel, so a missing channel is a compile
  error. `dispatch()` validates input before a handler runs. Handlers receive the parsed output, with
  defaults and transforms applied.
- **Renderer**: `call(channel, input)` in `src/renderer/src/api.ts` is fully typed and throws `IpcCallError`.

To add a channel:
1. Add its name to `channels.ts`.
2. Add its schema and output type to `contract.ts`.
3. Implement it in `src/main/ipc/handlers.ts`.

## Layers (main process)

| Layer | Location | Responsibility |
| --- | --- | --- |
| Connection and migrations | `src/main/db/` | Open SQLite with WAL and foreign keys, then apply migrations |
| Repositories | `src/main/repositories/` | SQL only. Map snake_case rows to camelCase domain types |
| Services | `src/main/services/` | Business rules, transactions, audit logging |
| IPC | `src/main/ipc/` | Validation, dispatch, error envelopes |
| Composition root | `src/main/context.ts` | Wires everything to one `Db`; tests reuse it with `:memory:` |

Shared, framework-free logic lives in `src/shared/`: money, dates, tax years, domain types, schemas and
the Self Assessment category list. Both processes and the tests use it.

## Data conventions

- **Money**: integer minor units (pennies) in `*_minor` columns, plus a `currency` column (GBP for now).
  `parseMoneyToMinor` parses strings without floating-point maths. Floats are used only for display.
- **Sign**: positive means money in, negative means money out.
- **Percentages**: integer basis points (`*_bp`), where 10000 = 100%. A transaction's `allowable_bp` of
  `NULL` means it inherits the category default.
- **Dates**: ISO `YYYY-MM-DD` strings, with no timezones. Timestamps are ISO-8601 UTC.
- **Tax years**: identified by their starting calendar year (2025 = 6 Apr 2025 – 5 Apr 2026). See
  `src/shared/taxYear.ts`.

## Database schema

Migrations live in `src/main/db/migrations/` and are append-only. Each one runs in its own transaction
together with its `schema_migrations` row. A database from a newer app version is refused.

| Table | Purpose |
| --- | --- |
| `accounts` | Bank, card, cash and payment-processor accounts |
| `businesses` | Trading activities within one set of books |
| `categories` | Hierarchical income, expense and non-business categories with an optional SA mapping and default allowable % |
| `transactions` | Imported or manual movements. `original_description` and `raw_data` are never modified |
| `transaction_allocations` | Splits and shared business/personal allocations. Must sum to the parent amount |
| `merchants`, `merchant_aliases` | Normalised merchant names and the raw strings that map to them |
| `rules`, `rule_conditions`, `rule_actions` | Categorisation engine. Independent of tax years |
| `import_profiles`, `imports` | Saved column mappings and import history, used for rollback |
| `adjustments` | Amounts not on statements: gross sales, processor fees, cash |
| `audit_log` | Field-level change history, with source (user, rule or import) and rule id |
| `settings` | JSON key/value app preferences |

### Key decisions

- **Treatment and category are separate.** `treatment` (`normal`, `personal`, `transfer` or
  `excluded`) decides whether a row counts towards profit. Non-business rows stay visible in the ledger.
- **Status protects manual work.** `uncategorised`, `auto`, `flagged` and `reviewed` are the statuses.
  Rules never overwrite `reviewed` rows unless the user explicitly asks them to.
- **Duplicate detection.** Each imported row gets a normalised `dedupe_key` and a `dedupe_seq`, which is
  the number of earlier identical rows in the same file. A unique index on
  `(account_id, dedupe_key, dedupe_seq)` has two effects:
  - Two genuine £3.50 coffees on the same day are both kept.
  - Re-importing an overlapping statement cannot insert either of them twice.
- **Rollback.** Transactions keep their `import_id` (`ON DELETE RESTRICT`). Rolling back an import
  deletes its transactions in one database transaction and marks the import `rolled_back`.
- **Adjustments, not edits**, are used for amounts that don't appear on bank statements, such as
  grossing up payment-processor settlements. Totals stay traceable to their source rows. The two
  halves of a fee gross-up share a `group_key` (migration 003), so they are deleted together.
- **Splits replace, never add.** A transaction with `transaction_allocations` is represented in the
  accounts only by its parts, which must add up to it and share its sign. Its own category is kept
  but ignored. Rules and bulk edits leave it alone; bulk edits report how many they skipped.
  Category and business filters match a split transaction through any of its parts.
- **Refunds** are ordinary transactions categorised like the original. `refund_of_id` records the
  link, and linking copies the original's categorisation (pro rata if it was split).
- **Categories** keep their kind consistent with their top-level ancestor. Changing a root's kind
  cascades to its subcategories and clears their now-invalid SA mappings. A category that is used
  cannot be deleted; it is deactivated instead, which hides it from pickers.

## Profit calculation

`ledgerRepository.lines(range)` returns one `LedgerLine` per amount that counts: each unsplit
transaction, each split part, and each adjustment. `calculateProfit` in `src/main/accounts/profit.ts` is a
pure function of those lines and the category list:

- Lines whose treatment isn't `normal`, lines with no category, and lines in non-business categories
  are totalled separately and never enter profit.
- Income categories add the signed amount, so a refund to a customer reduces income. Expense
  categories add the amount spent, so a supplier refund reduces the expense.
- The allowable part of each expense line is its allowable % (the line's, else the category default),
  rounded half away from zero for each line. Totals are therefore exact sums of line figures.
- Net profit is income less allowable expenses. Results are grouped by category, by SA line (the
  category's own line, else its nearest ancestor's, with unmapped ones reported separately), by
  business and by month.

The renderer's period is the tax year from settings, or a session-only custom range (`app.range`).

## Reports, drill-down and exports

`createClassifier` in `src/main/accounts/profit.ts` is the only place that decides what a ledger line
contributes. It assigns each line a bucket (income, expense, non-business, uncategorised, personal,
transfer or excluded) and its income, expense, allowable and disallowable amounts. The three
consumers below all use it, so they cannot disagree:

- `calculateProfit` builds the totals.
- `selectReportLines` returns the lines behind any total (`reports:lines`). A filter that describes
  a profit figure (category, SA line, merchant, month or business) only matches lines that count in
  profit, so a drill-down always sums to the figure that was clicked.
- The exports, in `src/main/exports/`. `exportService.gather` collects the data once for both formats:
  - `workbook.ts` writes the Lines sheet, one row per line, with the figures from the classifier.
    Every total on the other sheets is a `SUMPRODUCT` formula over Lines, matching exactly rather
    than with wildcards, and each formula stores its computed result.
  - `csv.ts` writes the same columns. Text starting with `=`, `+`, `-` or `@` gets an apostrophe in
    front, so opening the file can't run a formula.
- Category columns use full paths ("Operating expenses › Postage"), because names are only unique
  among siblings.

Save dialogs run in the main process. The renderer only learns the saved file's name.

## Backup and restore

`backupService` uses better-sqlite3's online backup API, so a backup is consistent while the app is
running. The copy is switched to `journal_mode=DELETE`, which makes it a single self-contained file.

A restore takes these steps:

1. Check that the chosen file is an intact R3N Ledger database (`quick_check`, required tables,
   schema version no newer than this app's).
2. Back up the live database to `<userData>/backups/before-restore-<timestamp>.sqlite`.
3. Close the live database and copy the chosen file over it.
4. Relaunch the app. Migrations bring an older backup up to date when it next opens.

`autoBackup` runs 15 seconds after startup. It writes at most one `auto-YYYY-MM-DD.sqlite` a day to the same
`backups` folder and keeps the newest seven. Safety copies don't update `lastBackupAt`, because they are
on the same disk as the ledger.

## Logging and crash handling

- `src/main/log.ts` writes `<dataDir>/logs/r3n-ledger.log`. Writes are synchronous. The log rotates at 1 MB
  to `.1`–`.3` and never throws.
- It records messages and stacks only. IPC inputs are never logged, because they can contain
  financial data.
- `dispatch()` logs INTERNAL errors. The main process logs `uncaughtException` and
  `unhandledRejection`, logs renderer crashes and reloads the window, and logs an unresponsive window.
- The renderer reports Vue errors, `window.onerror` and unhandled rejections over `app:logError`.
  It doesn't report expected IPC errors (`IpcCallError`). That channel's schema caps the message
  and stack lengths.
- `src/main/windowState.ts` keeps the window's normal bounds and maximised flag in `window-state.json`.
  It ignores them if they are no longer on a connected display.

## Import pipeline

`src/main/import/` contains pure functions, so they're easy to test:

1. `tabular.ts` reads a CSV (Papa Parse) or XLSX (ExcelJS, first sheet) into a `RawTable`. Blank CSV
   lines are kept so error row numbers match the file's line numbers. Excel dates become ISO strings.
2. `dateParsing.ts` parses explicit formats and detects the format that fits the most values. When
   DD/MM and MM/DD fit equally well, UK order wins and the result is flagged as ambiguous.
3. `normalise.ts` maps columns (matched by header name, case-insensitively) to `NormalisedRow`s.
   Bad rows are collected as errors, and good rows are never dropped because of them. The original
   cells are kept in `raw` and stored as `transactions.raw_data`.
4. `assignDedupeSeq` numbers identical rows within a file. The insert uses
   `ON CONFLICT (account_id, dedupe_key, dedupe_seq) DO NOTHING`, so duplicates are counted rather
   than inserted.

The renderer never sees file paths. `imports:chooseFile` opens a native dialog in main, and the
renderer gets back an opaque token that `imports:preview` and `imports:commit` use.

## Rules and merchants

`src/main/rules/engine.ts` is pure. `compileRules` turns stored rules into predicates once, and
`evaluate` runs them against one transaction:

- Rules run in ascending priority, then by id. Disabled rules are skipped.
- Each condition tests a field: description, merchant, reference, counterparty, amount, direction,
  type, bank category or account. Text is compared with collapsed whitespace and, by default,
  case-insensitively. Conditions combine with AND (`all`) or OR (`any`).
- For each field the first matching rule wins. A later matching rule that disagrees is recorded as
  a conflict, not applied. `stopProcessing` ends evaluation for that transaction.
- `set_merchant` updates the merchant name that later rules in the same pass see. The merchant
  falls back from merchant name to counterparty to description.

`ruleService.apply` decides which rows it may touch. Uncategorised rows are always eligible. `auto`
rows are eligible with `includeAuto`, and flagged rows only if a rule flagged them. `reviewed` rows
are eligible only with `overwriteReviewed`, so manual work is never silently overwritten. Every
change is audited with `source = 'rule'`, the rule id and a batch id, and the transaction records
`categorised_by_rule_id`. A manual edit clears that attribution and marks the row `reviewed`.

Merchants are normalised through `merchant_aliases`, which map a raw counterparty to a merchant. The
import resolves aliases before rules run, then applies the enabled rules to the new rows inside the
same database transaction. `reviewService.applyGroup` categorises a whole merchant group, adds the
aliases and can create the equivalent rule. It reuses an existing rule with identical conditions
instead of adding a duplicate.

## Renderer

- Vue 3 `<script setup>`, Pinia setup stores, Vue Router with hash history (works with `file://`).
- Tailwind CSS 4 and daisyUI 5. The app uses its own black and red themes, `r3n-light` and
  `r3n-dark`, defined in `styles.css` and shared in style with R3N Mailroom. Screens are rounded
  `.panel`s on a darker canvas; red marks what is selected, the main action and money going out.
  The preference is stored in the database and cached in `localStorage` so the first paint uses the
  right theme. The font is Geist, bundled with the app; its licence is installed in `resources/licenses`.
- A 15px base font with `*-sm` controls keeps the layout dense but readable.
- Field, table and sidebar overrides are deliberately unlayered CSS. daisyUI's component styles live
  in a cascade layer that would otherwise win. They also beat Tailwind utilities, so padding set on a
  `.data-table` cell needs the important form (`pl-6!`).
- The transactions grid renders only visible rows once a page has more than 150
  (`composables/useVirtualRows.ts`, fixed-height rows, spacer rows above and below, overscan 12).
  Keyboard focus is a row index: `ensureVisible` scrolls the focused row into view, and cells carry
  `data-cell` so single-key shortcuts can focus an editor. `utils/keys.ts` ignores keys typed into
  inputs or pressed while a dialog is open.
- `stores/app.ts` holds settings, the selected tax year and the theme. `stores/reference.ts` caches
  businesses, accounts, categories and profiles.

## Testing

- Vitest runs inside Electron's Node (`scripts/run-tests.mjs`), so the native module matches.
  The runner always starts Vitest from the canonical project path with an upper-case drive letter.
  On Windows a `d:\...` working directory, which is common in VS Code terminals, otherwise makes
  Node load Vitest twice, once as `d:` and once as `D:`, and every suite then fails with "failed
  to find the current suite".
- `tests/helpers.ts` builds a fully migrated in-memory database through the real composition root.
- `npm run smoke` launches the built app with `R3N_SMOKE_TEST=1`. The main process checks that:
  - the UI mounted
  - IPC round-trips
  - invalid input is rejected
  - no Node globals leak into the renderer

  It exits 0 only if every check passes. `R3N_SMOKE_SEED_CSV`, `R3N_SMOKE_ROUTE`,
  `R3N_SMOKE_THEME` and `R3N_SMOKE_SCREENSHOT` let it import a synthetic statement and capture a
  screenshot for visual checks. `R3N_SMOKE_EXPORT` also writes the 2025/26 workbook and CSV.
- All test data is synthetic.
