import Papa from 'papaparse'
import { minorToDecimalString } from '@shared/money'
import { SA_CATEGORY_BY_CODE } from '@shared/selfAssessment'
import { LINE_COLUMNS, lineRows, type ExportData } from './exportData'

/**
 * Text that a spreadsheet would treat as a formula (= + - @, tab, CR) is prefixed with an
 * apostrophe, so opening an export can never run a formula hidden in a bank description.
 * Numbers we write ourselves are left alone.
 */
export function safeText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

const amount = (minor: number) => minorToDecimalString(minor)

/** UTF-8 with a byte-order mark so Excel opens £ signs correctly. */
const toCsv = (fields: readonly string[], data: (string | number | null)[][]) =>
  `﻿${Papa.unparse({ fields: [...fields], data }, { newline: '\r\n' })}\r\n`

/** Every line in the period, in the same layout as the workbook's Lines sheet. */
export function ledgerCsv(data: ExportData): string {
  return toCsv(
    LINE_COLUMNS,
    lineRows(data).map((r) => [
      r.date, r.type, safeText(r.account), safeText(r.description), safeText(r.merchant), safeText(r.business), safeText(r.category),
      r.countedAs, safeText(r.saLine), amount(r.amountMinor), amount(r.incomeMinor), amount(r.expenseMinor),
      r.allowablePercent === null ? '' : String(r.allowablePercent), amount(r.allowableMinor), amount(r.disallowableMinor),
      safeText(r.notes), r.transactionId === null ? '' : String(r.transactionId), r.month
    ])
  )
}

/** Profit and loss by category, with totals, as flat rows. */
export function profitAndLossCsv(data: ExportData): string {
  const pl = data.pl
  const rows: (string | number | null)[][] = []
  for (const c of pl.incomeByCategory) rows.push(['Income', safeText(data.categoryPath(c.categoryId)), safeText(saLabel(c.saCategory)), c.count, amount(c.totalMinor), '', ''])
  rows.push(['Income', 'Total income', '', '', amount(pl.incomeMinor), '', ''])
  for (const c of pl.expensesByCategory) {
    rows.push(['Expense', safeText(data.categoryPath(c.categoryId)), safeText(saLabel(c.saCategory)), c.count, amount(c.totalMinor), amount(c.allowableMinor), amount(c.disallowableMinor)])
  }
  rows.push(['Expense', 'Total expenses', '', '', amount(pl.expensesMinor), amount(pl.allowableExpensesMinor), amount(pl.disallowableExpensesMinor)])
  rows.push(['Profit', 'Net profit (income less allowable expenses)', '', '', amount(pl.netProfitMinor), '', ''])
  rows.push(['Not in profit', 'Uncategorised', '', pl.uncategorised.count, amount(pl.uncategorised.inMinor - pl.uncategorised.outMinor), '', ''])
  return toCsv(['Section', 'Category', 'Self Assessment line', 'Lines', 'Total', 'Allowable', 'Not allowable'], rows)
}

function saLabel(code: string | null): string {
  return code === null ? 'Not mapped' : (SA_CATEGORY_BY_CODE.get(code)?.label ?? code)
}
