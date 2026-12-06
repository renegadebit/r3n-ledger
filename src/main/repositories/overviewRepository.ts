import type { Db } from '../db/connection'
import type { OverviewSummary } from '@shared/domain'
import type { DateRange } from '@shared/taxYear'

/**
 * Headline figures for the overview screen. Business income/expenditure only counts
 * transactions with treatment 'normal'; allocations are taken into account by the
 * full reporting engine (Phase 4), this is a quick cash-basis summary.
 */
export function createOverviewRepository(db: Db) {
  const counts = db.prepare<{ start: string; end: string }, {
    transactionCount: number
    uncategorisedCount: number
    flaggedCount: number
    excludedCount: number
    incomeMinor: number
    expenditureMinor: number
  }>(`
    SELECT
      COUNT(*) AS transactionCount,
      COALESCE(SUM(status = 'uncategorised'), 0) AS uncategorisedCount,
      COALESCE(SUM(status = 'flagged'), 0) AS flaggedCount,
      COALESCE(SUM(treatment <> 'normal'), 0) AS excludedCount,
      COALESCE(SUM(CASE WHEN treatment = 'normal' AND amount_minor > 0 THEN amount_minor END), 0) AS incomeMinor,
      COALESCE(SUM(CASE WHEN treatment = 'normal' AND amount_minor < 0 THEN -amount_minor END), 0) AS expenditureMinor
    FROM transactions WHERE date BETWEEN @start AND @end`)
  const accountCount = db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM accounts WHERE is_active = 1`)
  const ruleCount = db.prepare<[], { n: number }>(`SELECT COUNT(*) AS n FROM rules WHERE is_enabled = 1`)
  const lastImport = db.prepare<[], { at: string | null }>(
    `SELECT MAX(created_at) AS at FROM imports WHERE status = 'completed'`
  )

  return {
    summary(range: DateRange): OverviewSummary {
      const c = counts.get(range)!
      return {
        range,
        transactionCount: c.transactionCount,
        uncategorisedCount: c.uncategorisedCount,
        flaggedCount: c.flaggedCount,
        excludedCount: c.excludedCount,
        businessIncomeMinor: c.incomeMinor,
        businessExpenditureMinor: c.expenditureMinor,
        accountCount: accountCount.get()!.n,
        ruleCount: ruleCount.get()!.n,
        lastImportAt: lastImport.get()!.at
      }
    }
  }
}
