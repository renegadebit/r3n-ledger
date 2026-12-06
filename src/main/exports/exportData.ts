import { LINE_BUCKET_LABELS, type ProfitAndLoss, type ReportLine } from '@shared/accounts'
import type { Category } from '@shared/domain'
import { TREATMENT_LABELS } from '@shared/domain'
import { SA_CATEGORY_BY_CODE } from '@shared/selfAssessment'
import { ADJUSTMENTS_MERCHANT } from '../accounts/profit'

/** Everything an export needs, gathered once so the workbook and CSVs agree. */
export interface ExportData {
  title: string
  periodLabel: string
  businessLabel: string
  generatedAt: Date
  pl: ProfitAndLoss
  lines: ReportLine[]
  categoryPath: (id: number | null) => string
  businessName: (id: number | null) => string
  accountName: (id: number | null) => string
}

export const LINE_TYPE_LABELS = { transaction: 'Transaction', allocation: 'Split part', adjustment: 'Adjustment' } as const

/** Full category paths ("Operating expenses › Postage") are unique, unlike bare names. */
export function categoryPaths(categories: readonly Category[]): Map<number, string> {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const paths = new Map<number, string>()
  const pathOf = (id: number, seen = new Set<number>()): string => {
    const cached = paths.get(id)
    if (cached) return cached
    const c = byId.get(id)
    if (!c) return `#${id}`
    const path = c.parentId !== null && !seen.has(c.parentId) ? `${pathOf(c.parentId, seen.add(id))} › ${c.name}` : c.name
    paths.set(id, path)
    return path
  }
  for (const c of categories) pathOf(c.id)
  return paths
}

/** The Self Assessment label a line is reported under, matching ProfitAndLoss.bySaLine labels. */
export function saLabelFor(line: ReportLine): string {
  if (line.bucket !== 'income' && line.bucket !== 'expense') return ''
  if (line.saCode === null) return `Not mapped to a Self Assessment line (${line.bucket})`
  return SA_CATEGORY_BY_CODE.get(line.saCode)?.label ?? line.saCode
}

/** One row per line: the column layout shared by the workbook's Lines sheet and the ledger CSV. */
export const LINE_COLUMNS = [
  'Date', 'Line type', 'Account', 'Description', 'Merchant', 'Business', 'Category', 'Counted as', 'Self Assessment line',
  'Amount', 'Income', 'Expense', 'Allowable %', 'Allowable', 'Not allowable', 'Notes', 'Transaction id', 'Month'
] as const

export interface LineRow {
  date: string
  type: string
  account: string
  description: string
  merchant: string
  business: string
  category: string
  countedAs: string
  saLine: string
  amountMinor: number
  incomeMinor: number
  expenseMinor: number
  allowablePercent: number | null
  allowableMinor: number
  disallowableMinor: number
  notes: string
  transactionId: number | null
  month: string
}

export function lineRows(data: ExportData): LineRow[] {
  return data.lines.map((l) => ({
    date: l.date,
    type: LINE_TYPE_LABELS[l.source],
    account: data.accountName(l.accountId),
    description: l.description,
    merchant: l.merchant ?? ADJUSTMENTS_MERCHANT,
    business: data.businessName(l.businessId),
    category: data.categoryPath(l.categoryId),
    countedAs: l.bucket === 'income' || l.bucket === 'expense' || l.bucket === 'uncategorised' || l.bucket === 'nonBusiness'
      ? LINE_BUCKET_LABELS[l.bucket]
      : TREATMENT_LABELS[l.bucket],
    saLine: saLabelFor(l),
    amountMinor: l.amountMinor,
    incomeMinor: l.incomeMinor,
    expenseMinor: l.expenseMinor,
    allowablePercent: l.effectiveBp === null ? null : l.effectiveBp / 100,
    allowableMinor: l.allowableMinor,
    disallowableMinor: l.disallowableMinor,
    notes: l.notes ?? '',
    transactionId: l.transactionId,
    month: l.date.slice(0, 7)
  }))
}
