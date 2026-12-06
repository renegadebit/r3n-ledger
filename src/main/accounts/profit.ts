import type {
  BusinessProfit,
  CategoryTotal,
  FlowTotal,
  LedgerLine,
  MerchantTotal,
  MonthProfit,
  ProfitAndLoss,
  ReportLine,
  ReportLineFilter,
  ReportLinesResult,
  SaTotal
} from '@shared/accounts'
import type { Category } from '@shared/domain'
import { applyBasisPoints } from '@shared/money'
import { SA_CATEGORIES, SA_CATEGORY_BY_CODE, effectiveSaCategory } from '@shared/selfAssessment'

export { effectiveSaCategory }

/** Name used for adjustments in merchant-based reports. */
export const ADJUSTMENTS_MERCHANT = '(adjustments)'

export interface Scope {
  start: string
  end: string
  businessId: number | null
}

const inScope = (line: LedgerLine, scope: Scope) =>
  line.date >= scope.start && line.date <= scope.end && (scope.businessId === null || line.businessId === scope.businessId)

/**
 * Decide where one ledger line ends up and what it contributes. This is the single place
 * the accounting rules live; reports, drill-downs and exports all use it.
 *
 * - Only lines with treatment `normal` and an income or expense category count towards profit.
 * - Income categories: the signed amount (a refund to a customer reduces income).
 *   Allowable % does not apply to income.
 * - Expense categories: money out is a positive expense; a refund (money in) reduces it.
 *   The allowable part is rounded per line (half away from zero), so every total is the
 *   exact sum of figures that can be traced to individual lines.
 */
export function createClassifier(categories: readonly Category[]) {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const saCache = new Map<number, string | null>()
  const saOf = (id: number) => {
    if (!saCache.has(id)) saCache.set(id, effectiveSaCategory(id, byId))
    return saCache.get(id)!
  }
  const blank = { saCode: null, effectiveBp: null, incomeMinor: 0, expenseMinor: 0, allowableMinor: 0, disallowableMinor: 0 }

  return {
    byId,
    classify(line: LedgerLine): ReportLine {
      if (line.treatment !== 'normal') return { ...line, ...blank, bucket: line.treatment }
      const category = line.categoryId === null ? undefined : byId.get(line.categoryId)
      if (!category) return { ...line, ...blank, bucket: 'uncategorised' }
      if (category.kind === 'non_business') return { ...line, ...blank, bucket: 'nonBusiness' }
      if (category.kind === 'income') {
        return { ...line, ...blank, bucket: 'income', saCode: saOf(category.id), incomeMinor: line.amountMinor, allowableMinor: 0 }
      }
      const spent = -line.amountMinor
      const bp = line.allowableBp ?? category.defaultAllowableBp
      const allowable = applyBasisPoints(spent, bp)
      return { ...line, bucket: 'expense', saCode: saOf(category.id), effectiveBp: bp, incomeMinor: 0, expenseMinor: spent, allowableMinor: allowable, disallowableMinor: spent - allowable }
    }
  }
}

const flow = (): FlowTotal => ({ count: 0, inMinor: 0, outMinor: 0 })
const addFlow = (f: FlowTotal, amount: number) => {
  f.count++
  if (amount > 0) f.inMinor += amount
  else f.outMinor -= amount
}

/** Cash-basis profit and loss from ledger lines. Pure: no database access. */
export function calculateProfit(lines: readonly LedgerLine[], categories: readonly Category[], scope: Scope): ProfitAndLoss {
  const { byId, classify } = createClassifier(categories)
  const income = new Map<number, CategoryTotal>()
  const expenses = new Map<number, CategoryTotal>()
  const businesses = new Map<number | null, BusinessProfit>()
  const months = new Map<string, MonthProfit>()
  const sources = new Map<string, MerchantTotal>()
  const suppliers = new Map<string, MerchantTotal>()
  const excluded = { personal: flow(), transfer: flow(), excluded: flow() }
  const nonBusiness = flow()
  const uncategorised = flow()
  const lineCounts = { transaction: 0, allocation: 0, adjustment: 0 }

  const get = <K, V>(map: Map<K, V>, key: K, make: () => V): V => {
    let v = map.get(key)
    if (v === undefined) map.set(key, (v = make()))
    return v
  }

  for (const line of lines) {
    if (!inScope(line, scope)) continue
    lineCounts[line.source]++
    const r = classify(line)
    switch (r.bucket) {
      case 'personal':
      case 'transfer':
      case 'excluded':
        addFlow(excluded[r.bucket], r.amountMinor)
        continue
      case 'uncategorised':
        addFlow(uncategorised, r.amountMinor)
        continue
      case 'nonBusiness':
        addFlow(nonBusiness, r.amountMinor)
        continue
    }
    const category = byId.get(r.categoryId!)!
    const isIncome = r.bucket === 'income'
    const amount = isIncome ? r.incomeMinor : r.expenseMinor
    const t = get(isIncome ? income : expenses, category.id, () => ({
      categoryId: category.id, name: category.name, saCategory: r.saCode, count: 0, totalMinor: 0, allowableMinor: 0, disallowableMinor: 0
    }))
    t.count++
    t.totalMinor += amount
    t.allowableMinor += r.allowableMinor
    t.disallowableMinor += r.disallowableMinor

    const merchant = r.merchant ?? ADJUSTMENTS_MERCHANT
    const m = get(isIncome ? sources : suppliers, merchant, () => ({ merchant, count: 0, totalMinor: 0, allowableMinor: 0 }))
    m.count++
    m.totalMinor += amount
    m.allowableMinor += r.allowableMinor

    const b = get(businesses, r.businessId, () => ({ businessId: r.businessId, incomeMinor: 0, expensesMinor: 0, allowableExpensesMinor: 0, netProfitMinor: 0 }))
    const month = r.date.slice(0, 7)
    const mo = get(months, month, () => ({ month, incomeMinor: 0, expensesMinor: 0, allowableExpensesMinor: 0, netProfitMinor: 0 }))
    for (const target of [b, mo]) {
      target.incomeMinor += r.incomeMinor
      target.expensesMinor += r.expenseMinor
      target.allowableExpensesMinor += r.allowableMinor
    }
  }

  for (const b of businesses.values()) b.netProfitMinor = b.incomeMinor - b.allowableExpensesMinor
  for (const m of months.values()) m.netProfitMinor = m.incomeMinor - m.allowableExpensesMinor

  const sum = (rows: Iterable<CategoryTotal>, key: 'totalMinor' | 'allowableMinor' | 'disallowableMinor') => {
    let s = 0
    for (const r of rows) s += r[key]
    return s
  }
  const incomeMinor = sum(income.values(), 'totalMinor')
  const expensesMinor = sum(expenses.values(), 'totalMinor')
  const allowableExpensesMinor = sum(expenses.values(), 'allowableMinor')

  // Self Assessment lines, in form order, then anything unmapped.
  const sa = new Map<string, SaTotal>()
  const addSa = (t: CategoryTotal, section: 'income' | 'expense') => {
    const s = get(sa, `${section}|${t.saCategory ?? ''}`, () => ({
      code: t.saCategory,
      label: t.saCategory ? (SA_CATEGORY_BY_CODE.get(t.saCategory)?.label ?? t.saCategory) : `Not mapped to a Self Assessment line (${section})`,
      section,
      totalMinor: 0,
      allowableMinor: 0,
      disallowableMinor: 0
    }))
    s.totalMinor += t.totalMinor
    s.allowableMinor += t.allowableMinor
    s.disallowableMinor += t.disallowableMinor
  }
  for (const t of income.values()) addSa(t, 'income')
  for (const t of expenses.values()) addSa(t, 'expense')
  const order = new Map(SA_CATEGORIES.map((c, i) => [c.code, i]))
  const bySaLine = [...sa.values()].sort(
    (a, b) =>
      (a.section === b.section ? 0 : a.section === 'income' ? -1 : 1) ||
      (a.code === null ? 1 : 0) - (b.code === null ? 1 : 0) ||
      (order.get(a.code ?? '') ?? 99) - (order.get(b.code ?? '') ?? 99)
  )

  const bySize = (a: CategoryTotal, b: CategoryTotal) => Math.abs(b.totalMinor) - Math.abs(a.totalMinor) || a.name.localeCompare(b.name)
  const byTotal = (a: MerchantTotal, b: MerchantTotal) => b.totalMinor - a.totalMinor || a.merchant.localeCompare(b.merchant)
  return {
    range: { start: scope.start, end: scope.end },
    businessId: scope.businessId,
    incomeMinor,
    expensesMinor,
    allowableExpensesMinor,
    disallowableExpensesMinor: expensesMinor - allowableExpensesMinor,
    netProfitMinor: incomeMinor - allowableExpensesMinor,
    accountingProfitMinor: incomeMinor - expensesMinor,
    incomeByCategory: [...income.values()].sort(bySize),
    expensesByCategory: [...expenses.values()].sort(bySize),
    bySaLine,
    byBusiness: [...businesses.values()].sort((a, b) => (a.businessId ?? Infinity) - (b.businessId ?? Infinity)),
    byMonth: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    incomeBySource: [...sources.values()].sort(byTotal),
    expensesBySupplier: [...suppliers.values()].sort(byTotal),
    nonBusiness,
    excluded,
    uncategorised,
    lineCounts
  }
}

/** Every line in scope, classified, in date order. */
export function classifyLines(lines: readonly LedgerLine[], categories: readonly Category[], scope: Scope): ReportLine[] {
  const { classify } = createClassifier(categories)
  return lines.filter((l) => inScope(l, scope)).map(classify)
}

/**
 * The lines behind one report total. Filters that describe a total in a profit report
 * (category, SA line, merchant, month, business) only match lines that count in profit,
 * so the lines always sum to the figure that was clicked.
 */
export function selectReportLines(lines: readonly LedgerLine[], categories: readonly Category[], scope: Scope, filter: ReportLineFilter): ReportLinesResult {
  const counted = filter.bucket === undefined && (filter.categoryId !== undefined || filter.saCode !== undefined || filter.merchant !== undefined || filter.month !== undefined || filter.business !== undefined)
  const selected = classifyLines(lines, categories, scope).filter(
    (r) =>
      (filter.bucket === undefined || r.bucket === filter.bucket) &&
      (!counted || r.bucket === 'income' || r.bucket === 'expense') &&
      (filter.categoryId === undefined || r.categoryId === filter.categoryId) &&
      (filter.saCode === undefined || r.saCode === filter.saCode) &&
      (filter.merchant === undefined || (r.merchant ?? ADJUSTMENTS_MERCHANT) === filter.merchant) &&
      (filter.month === undefined || r.date.startsWith(filter.month)) &&
      (filter.business === undefined || r.businessId === filter.business)
  )
  const totals = { count: selected.length, amountMinor: 0, incomeMinor: 0, expenseMinor: 0, allowableMinor: 0, disallowableMinor: 0 }
  for (const r of selected) {
    totals.amountMinor += r.amountMinor
    totals.incomeMinor += r.incomeMinor
    totals.expenseMinor += r.expenseMinor
    totals.allowableMinor += r.allowableMinor
    totals.disallowableMinor += r.disallowableMinor
  }
  return { lines: selected, totals }
}
