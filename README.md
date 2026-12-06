# R3N Ledger

Local-first desktop bookkeeping for **UK sole traders using cash basis accounting**, built to prepare the
self-employment figures for Self Assessment. It replaces a spreadsheet workflow with:

**Import → Categorise → Review → Report → Export**

All data stays on your computer in a single SQLite database. There is no account, no cloud service and no
network access.

> R3N Ledger helps you organise and total your records. It does not give tax advice and does not file
> anything with HMRC.

## Status

All six phases are complete: foundation, imports and transactions, rules and the review queue, accounts, reports/exports/backup, and refinement. See [ROADMAP.md](ROADMAP.md) for what comes next and
[ARCHITECTURE.md](ARCHITECTURE.md) for how the app is built.

## Requirements

- Node.js 22.12 or newer
- Windows (macOS/Linux should work but are not tested yet)

## Getting started

```sh
npm install        # also rebuilds better-sqlite3 for Electron
npm run dev        # run with hot reload
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the app in development mode with hot reload |
| `npm run build` | Typecheck, then build main, preload and renderer into `out/` |
| `npm test` | Run the Vitest suite inside Electron's Node runtime |
| `npm run typecheck` | Typecheck main/preload/shared/tests and the Vue renderer |
| `npm run smoke` | Build, launch the real app against a temporary database and verify it boots |
| `npm run dist` | Build a Windows installer into `release/` |

Tests run under Electron (`ELECTRON_RUN_AS_NODE`) because `better-sqlite3` is compiled for Electron's ABI;
this means tests use exactly the same native binary as the app.

## Installing

`npm run dist` builds `release/R3N-Ledger-Setup-<version>.exe`, a per-user installer with desktop and
Start menu shortcuts. It isn't code-signed, so Windows SmartScreen may warn the first time: choose
**More info → Run anyway**. Uninstalling never deletes your ledger.

The installer contains only `out/main`, `out/preload`, `out/renderer` and the runtime dependencies.
Never put statements, workbooks or databases inside those folders.

To regenerate the icons from `resources/r3n-ledger-icon.png`, run `npx electron scripts/make-icons.cjs`.

## Importing a statement

1. **Bank Accounts** → add your account (e.g. "Starling Business").
2. **Imports** → *Import statement* → choose the account and the exported CSV/XLSX.
3. Check the preview. Starling exports are recognised automatically, and rows already in the
   ledger are marked as duplicates and skipped.
4. Click *Import*. The header switches to the statement's tax year. Any import can be rolled back
   from the history table.

Tax years run 6 April – 5 April, so a statement exported "5 Apr – 4 Apr" puts its first day in the
previous tax year.

## Categorising: the review queue and rules

Enabled rules run automatically on every import. The **Review Queue** groups everything they didn't
categorise by merchant, with the busiest merchants first:

1. Pick a group. If you've categorised that merchant before, the queue suggests the same decision.
2. Choose a treatment (business, personal, transfer or excluded) and, for business rows, a category.
3. Leave *Create rule for future imports* ticked to have future imports from this merchant categorised automatically.
4. Press `Enter` to apply. The rows are marked *reviewed* and the next group opens.

**Rules** lists every rule in priority order (lowest number first). Each rule has conditions on
description, merchant, reference, amount, direction, type or bank category, and actions that set the
category, business, merchant name, allowable % or treatment, or flag the row. For each field the
first matching rule wins, and *Apply rules…* previews any conflicts before it changes anything.

Rules never change a transaction you've reviewed unless you tick *Also change manually reviewed* when applying rules.
Double-click any transaction to see its original bank data and its full change history, including
which rule changed what.

## Accounts: profit, splits, refunds and adjustments

The **Overview** shows your cash-basis profit for the selected period, as income less allowable
expenses. It also gives a Self Assessment summary by line, and lists anything not yet counted:
uncategorised transactions, flagged ones, and categories with no Self Assessment line. The period is
a tax year by default. Choose *Custom range…* in the header for any other dates.

- **Categories** can be added, edited, moved and deactivated. A subcategory has the same kind as its
  parent and uses the parent's Self Assessment line unless you set its own. A category's *default
  allowable %* is the share of its spending that counts as an allowable expense (Entertainment
  starts at 0%). A category can only be deleted when nothing uses it.
- **Split** a transaction (select one row, or open it with a double-click) when it covers more than
  one thing: several categories, two businesses, or a shared cost. For a shared cost such as a phone
  bill, enter the business-use percentage and the rest becomes personal. Rules never change a split
  transaction.
- **Refunds:** open a refund and use *Mark as a refund of…* to link it to the original payment. It
  takes the original's category, so it reduces that expense, or reduces income if you refunded a
  customer.
- **Adjustments** record business money that isn't on a bank statement, such as cash takings, cash
  spending and corrections.
  - **Processor fees:** if Etsy, PayPal or Stripe pay you sales minus their fees and you categorise
    the payouts as sales, use *Gross up processor fees*. It adds the fees to both sales and expenses,
    so turnover shows the gross figure and profit is unchanged.
  - Don't also enter those gross sales as an adjustment, or they'll be counted twice.

## Reports and exports

**Reports** shows the selected period as:

- profit and loss
- Self Assessment lines
- monthly figures
- suppliers and income sources
- businesses
- what's not in profit

Click any figure to see the exact lines behind it; they always add up to that figure. Double-click a
line to open the transaction and fix it.

**Exports**, from the Reports toolbar:

- **Excel workbook**
  - Sheets: Summary, Self Assessment, Monthly, Suppliers, Income sources, and Lines (every amount in
    the period).
  - Every total is a formula over the Lines sheet, so you can see where each figure comes from in Excel.
- **CSV**: profit and loss, or every ledger line. Text that a spreadsheet would treat as a formula is
  neutralised.

## Backup and restore

**Settings → Back up now…** saves a complete copy of your ledger as a single `.r3nbackup` file. It's
safe to run while you're working.

- Keep copies somewhere other than this computer, and store them securely: they contain your
  financial records.
- **Restore from backup…** checks the file and shows what it contains before replacing anything.
  Your current data is saved to a `backups` folder in the data folder first, and then the app
  restarts.
- The app also makes a **daily safety copy** (`backups/auto-YYYY-MM-DD.sqlite`, the newest 7 kept).
  It's on the same disk, so it guards against mistakes, not a lost computer. It doesn't replace your own backups.
- **Overview** reminds you if you haven't backed up for 30 days.

## Where your data lives

- Database: `%APPDATA%\R3N Ledger\r3n-ledger.sqlite` on Windows (shown in **Settings**).
- Override with the `R3N_DB_PATH` environment variable, for example to keep a separate test database.
- Log file: `logs/r3n-ledger.log` next to the database (**Settings → Open log folder**). It records
  errors and startup only, never your transactions, and rotates at 1 MB.
- Window size and position: `window-state.json` in the same folder.

## Privacy

Real statements and workbooks must never be committed. `.gitignore` excludes `*.csv`, `*.xlsx`, `*.sqlite`
and backups everywhere except `tests/fixtures/`, which holds synthetic data only.

## Keyboard shortcuts

Press `?` anywhere to see these in the app.

| Keys | Action |
| --- | --- |
| `?` | Show keyboard shortcuts |
| `Ctrl+B` | Toggle the sidebar |
| `Alt+1` … `Alt+0` | Jump to one of the first ten sections in the sidebar |
| `Ctrl+F` (Transactions) | Focus search |
| `Ctrl+A` (Transactions) | Select all rows on the page |
| `Shift+click` (Transactions) | Select a range of rows |
| `↓`/`↑` or `J`/`K` (Transactions) | Move between rows; with `Shift`, extend the selection |
| `PgDn`/`PgUp`, `Home`/`End` (Transactions) | Move 15 rows; first or last row |
| `Space` or `X` (Transactions) | Select or deselect the current row |
| `Enter` (Transactions) | Open the transaction's details |
| `S` (Transactions) | Split the transaction |
| `C` `B` `T` `N` (Transactions) | Edit the category, business, treatment or notes cell |
| `R` / `F` (Transactions) | Mark reviewed / flag or unflag |
| `Esc` (Transactions) | Clear selection |
| `J`/`K` or `↓`/`↑` (Review Queue) | Next or previous merchant |
| `B` `P` `T` `X` (Review Queue) | Business, personal, transfer, excluded |
| `C` (Review Queue) | Focus the category picker |
| `R` (Review Queue) | Toggle *Create rule for future imports* |
| `S` (Review Queue) | Skip this merchant |
| `/` (Review Queue) | Filter merchants |
| `Enter` (Review Queue) | Apply the decision |
