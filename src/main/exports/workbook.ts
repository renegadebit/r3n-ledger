import ExcelJS from 'exceljs'
import { ADJUSTMENTS_MERCHANT } from '../accounts/profit'
import { LINE_COLUMNS, lineRows, type ExportData } from './exportData'

const MONEY = '£#,##0.00;[Red]-£#,##0.00'
const RED = 'FFB91C1C'
const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111111' } }
const pounds = (minor: number) => minor / 100

/** Column letters on the Lines sheet, by header. */
const COL = Object.fromEntries(LINE_COLUMNS.map((h, i) => [h, String.fromCharCode(65 + i)])) as Record<(typeof LINE_COLUMNS)[number], string>

/**
 * The annual accounts workbook.
 *
 * "Lines" lists every amount in the period with what it contributes. Every figure on the
 * other sheets is a SUMPRODUCT formula over Lines, so the workbook stays traceable and
 * recalculates if lines are edited. Formulas carry their computed result, so values show
 * even in viewers that don't recalculate.
 */
export function buildWorkbook(data: ExportData): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'R3N Ledger'
  wb.created = data.generatedAt
  wb.calcProperties.fullCalcOnLoad = true

  const rows = lineRows(data)
  const last = Math.max(rows.length + 1, 2)
  const range = (header: (typeof LINE_COLUMNS)[number]) => `Lines!$${COL[header]}$2:$${COL[header]}$${last}`
  /** SUMPRODUCT of a Lines column where another column equals a cell (exact match, no wildcards). */
  const sumWhere = (sumCol: (typeof LINE_COLUMNS)[number], matchCol: (typeof LINE_COLUMNS)[number], cell: string) =>
    `SUMPRODUCT((${range(matchCol)}=${cell})*${range(sumCol)})`

  const summary = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] })
  const sa = wb.addWorksheet('Self Assessment', { views: [{ showGridLines: false }] })
  const monthly = wb.addWorksheet('Monthly', { views: [{ state: 'frozen', ySplit: 4 }] })
  const suppliers = wb.addWorksheet('Suppliers', { views: [{ state: 'frozen', ySplit: 4 }] })
  const sources = wb.addWorksheet('Income sources', { views: [{ state: 'frozen', ySplit: 4 }] })
  const linesSheet = wb.addWorksheet('Lines', { views: [{ state: 'frozen', ySplit: 1 }] })

  // ---------------------------------------------------------------- Lines
  linesSheet.columns = LINE_COLUMNS.map((header) => ({ header, key: header, width: 14 }))
  for (const [header, width] of [['Description', 40], ['Merchant', 24], ['Category', 36], ['Self Assessment line', 36], ['Counted as', 18], ['Notes', 30], ['Account', 18], ['Business', 18]] as const) {
    linesSheet.getColumn(COL[header]).width = width
  }
  for (const r of rows) {
    linesSheet.addRow([
      isoToExcelDate(r.date), r.type, r.account, r.description, r.merchant, r.business, r.category, r.countedAs, r.saLine,
      pounds(r.amountMinor), pounds(r.incomeMinor), pounds(r.expenseMinor), r.allowablePercent, pounds(r.allowableMinor),
      pounds(r.disallowableMinor), r.notes, r.transactionId, r.month
    ])
  }
  linesSheet.getColumn(COL.Date).numFmt = 'dd/mm/yyyy'
  for (const h of ['Amount', 'Income', 'Expense', 'Allowable', 'Not allowable'] as const) linesSheet.getColumn(COL[h]).numFmt = MONEY
  linesSheet.getColumn(COL['Allowable %']).numFmt = '0.##"%"'
  styleHeader(linesSheet.getRow(1))
  linesSheet.autoFilter = { from: 'A1', to: `${COL.Month}1` }

  // ---------------------------------------------------------------- Summary
  const pl = data.pl
  summary.columns = [{ width: 52 }, { width: 16 }, { width: 16 }, { width: 16 }]
  title(summary, data, 'Profit and loss (cash basis)')
  let row = 6
  header(summary, row++, ['Income', 'Amount'])
  const incomeStart = row
  for (const c of pl.incomeByCategory) {
    summary.getCell(`A${row}`).value = data.categoryPath(c.categoryId)
    summary.getCell(`B${row}`).value = { formula: sumWhere('Income', 'Category', `$A${row}`), result: pounds(c.totalMinor) }
    row++
  }
  const incomeTotalRow = row
  total(summary, row++, 'Total income', [['B', incomeStart, incomeTotalRow - 1, pl.incomeMinor]])

  row++
  header(summary, row++, ['Expenses', 'Total', 'Not allowable', 'Allowable'])
  const expenseStart = row
  for (const c of pl.expensesByCategory) {
    summary.getCell(`A${row}`).value = data.categoryPath(c.categoryId)
    summary.getCell(`B${row}`).value = { formula: sumWhere('Expense', 'Category', `$A${row}`), result: pounds(c.totalMinor) }
    summary.getCell(`C${row}`).value = { formula: sumWhere('Not allowable', 'Category', `$A${row}`), result: pounds(c.disallowableMinor) }
    summary.getCell(`D${row}`).value = { formula: sumWhere('Allowable', 'Category', `$A${row}`), result: pounds(c.allowableMinor) }
    row++
  }
  const expenseTotalRow = row
  total(summary, row++, 'Total expenses', [
    ['B', expenseStart, expenseTotalRow - 1, pl.expensesMinor],
    ['C', expenseStart, expenseTotalRow - 1, pl.disallowableExpensesMinor],
    ['D', expenseStart, expenseTotalRow - 1, pl.allowableExpensesMinor]
  ])

  row++
  summary.getCell(`A${row}`).value = 'Net profit (income less allowable expenses)'
  summary.getCell(`D${row}`).value = { formula: `B${incomeTotalRow}-D${expenseTotalRow}`, result: pounds(pl.netProfitMinor) }
  summary.getRow(row).font = { bold: true, size: 12 }
  summary.getCell(`D${row}`).border = { top: { style: 'thin' }, bottom: { style: 'double' } }
  row += 2

  const notCounted: [string, number, number][] = [
    ['Personal (not in profit)', pl.excluded.personal.inMinor, pl.excluded.personal.outMinor],
    ['Internal transfers (not in profit)', pl.excluded.transfer.inMinor, pl.excluded.transfer.outMinor],
    ['Excluded (not in profit)', pl.excluded.excluded.inMinor, pl.excluded.excluded.outMinor],
    ['Non-business categories (not in profit)', pl.nonBusiness.inMinor, pl.nonBusiness.outMinor],
    ['Uncategorised (not in profit; categorise before filing)', pl.uncategorised.inMinor, pl.uncategorised.outMinor]
  ]
  header(summary, row++, ['Not included in profit', 'Money in', 'Money out'])
  for (const [label, inMinor, outMinor] of notCounted) {
    summary.getCell(`A${row}`).value = label
    summary.getCell(`B${row}`).value = pounds(inMinor)
    summary.getCell(`C${row}`).value = pounds(outMinor)
    if (label.startsWith('Uncategorised') && (inMinor || outMinor)) summary.getRow(row).font = { color: { argb: RED } }
    row++
  }
  money(summary, ['B', 'C', 'D'])

  // ---------------------------------------------------------------- Self Assessment
  sa.columns = [{ width: 60 }, { width: 16 }, { width: 18 }]
  title(sa, data, 'Self Assessment summary (self-employment, cash basis)')
  row = 6
  for (const section of ['income', 'expense'] as const) {
    const items = pl.bySaLine.filter((s) => s.section === section)
    if (!items.length) continue
    header(sa, row++, section === 'income' ? ['Income', 'Total'] : ['Expenses', 'Total', 'Disallowable'])
    const start = row
    for (const s of items) {
      sa.getCell(`A${row}`).value = s.label
      if (section === 'income') {
        sa.getCell(`B${row}`).value = { formula: sumWhere('Income', 'Self Assessment line', `$A${row}`), result: pounds(s.totalMinor) }
      } else {
        sa.getCell(`B${row}`).value = { formula: sumWhere('Expense', 'Self Assessment line', `$A${row}`), result: pounds(s.totalMinor) }
        sa.getCell(`C${row}`).value = { formula: sumWhere('Not allowable', 'Self Assessment line', `$A${row}`), result: pounds(s.disallowableMinor) }
      }
      if (s.code === null) sa.getRow(row).font = { color: { argb: RED } }
      row++
    }
    const sums: [string, number, number, number][] = [['B', start, row - 1, items.reduce((t, s) => t + s.totalMinor, 0)]]
    if (section === 'expense') sums.push(['C', start, row - 1, items.reduce((t, s) => t + s.disallowableMinor, 0)])
    total(sa, row++, section === 'income' ? 'Total income' : 'Total expenses', sums)
    row++
  }
  sa.getCell(`A${row}`).value =
    'Box numbers differ between the short and full self-employment pages and change between years: check against the current HMRC form.'
  sa.getCell(`A${row}`).font = { italic: true, color: { argb: 'FF666666' } }
  money(sa, ['B', 'C'])

  // ---------------------------------------------------------------- Monthly
  monthly.columns = [{ width: 12 }, { width: 16 }, { width: 16 }, { width: 18 }, { width: 16 }]
  title(monthly, data, 'Monthly')
  header(monthly, 4, ['Month', 'Income', 'Expenses', 'Allowable expenses', 'Net profit'])
  row = 5
  for (const m of pl.byMonth) {
    monthly.getCell(`A${row}`).value = m.month
    monthly.getCell(`B${row}`).value = { formula: sumWhere('Income', 'Month', `$A${row}`), result: pounds(m.incomeMinor) }
    monthly.getCell(`C${row}`).value = { formula: sumWhere('Expense', 'Month', `$A${row}`), result: pounds(m.expensesMinor) }
    monthly.getCell(`D${row}`).value = { formula: sumWhere('Allowable', 'Month', `$A${row}`), result: pounds(m.allowableExpensesMinor) }
    monthly.getCell(`E${row}`).value = { formula: `B${row}-D${row}`, result: pounds(m.netProfitMinor) }
    row++
  }
  total(monthly, row, 'Total', [
    ['B', 5, row - 1, pl.incomeMinor],
    ['C', 5, row - 1, pl.expensesMinor],
    ['D', 5, row - 1, pl.allowableExpensesMinor],
    ['E', 5, row - 1, pl.netProfitMinor]
  ])
  money(monthly, ['B', 'C', 'D', 'E'])

  // ---------------------------------------------------------------- by merchant
  for (const [sheet, items, sumCol, heading] of [
    [suppliers, pl.expensesBySupplier, 'Expense', 'Business spending by supplier'],
    [sources, pl.incomeBySource, 'Income', 'Business income by source']
  ] as const) {
    sheet.columns = [{ width: 44 }, { width: 10 }, { width: 16 }]
    title(sheet, data, heading)
    header(sheet, 4, ['Merchant', 'Lines', 'Total'])
    row = 5
    for (const m of items) {
      sheet.getCell(`A${row}`).value = m.merchant
      sheet.getCell(`B${row}`).value = m.count
      sheet.getCell(`C${row}`).value = { formula: sumWhere(sumCol, 'Merchant', `$A${row}`), result: pounds(m.totalMinor) }
      if (m.merchant === ADJUSTMENTS_MERCHANT) sheet.getCell(`A${row}`).font = { italic: true }
      row++
    }
    total(sheet, row, 'Total', [['C', 5, row - 1, items.reduce((t, m) => t + m.totalMinor, 0)]])
    money(sheet, ['C'])
  }

  return wb
}

function title(sheet: ExcelJS.Worksheet, data: ExportData, heading: string) {
  sheet.getCell('A1').value = `${data.title}: ${heading}`
  sheet.getCell('A1').font = { bold: true, size: 14 }
  sheet.getCell('A2').value = `${data.businessLabel} · ${data.periodLabel}`
  sheet.getCell('A3').value = `Prepared ${data.generatedAt.toISOString().slice(0, 10)} with R3N Ledger to help prepare Self Assessment figures. Not tax advice.`
  sheet.getCell('A3').font = { italic: true, color: { argb: 'FF666666' } }
}

function header(sheet: ExcelJS.Worksheet, row: number, labels: string[]) {
  const r = sheet.getRow(row)
  labels.forEach((label, i) => (r.getCell(i + 1).value = label))
  styleHeader(r, labels.length)
}

function styleHeader(row: ExcelJS.Row, count = row.cellCount) {
  for (let i = 1; i <= count; i++) {
    const cell = row.getCell(i)
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = HEADER_FILL
    if (i > 1) cell.alignment = { horizontal: 'right' }
  }
}

/** A totals row: SUM formulas over a block, with cached results. */
function total(sheet: ExcelJS.Worksheet, row: number, label: string, sums: [col: string, from: number, to: number, resultMinor: number][]) {
  sheet.getCell(`A${row}`).value = label
  for (const [col, from, to, resultMinor] of sums) {
    const cell = sheet.getCell(`${col}${row}`)
    cell.value = { formula: to >= from ? `SUM(${col}${from}:${col}${to})` : '0', result: pounds(resultMinor) }
    cell.border = { top: { style: 'thin' } }
  }
  sheet.getRow(row).font = { bold: true }
}

function money(sheet: ExcelJS.Worksheet, cols: string[]) {
  for (const c of cols) sheet.getColumn(c).numFmt = MONEY
}

/** ISO date → JS Date at UTC midnight, which ExcelJS writes as that calendar day. */
function isoToExcelDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`)
}
