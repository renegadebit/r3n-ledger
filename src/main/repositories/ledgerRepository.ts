import type { Db } from '../db/connection'
import type { LedgerLine } from '@shared/accounts'
import type { DateRange } from '@shared/taxYear'
import { MERCHANT_EXPR } from './transactionRepository'

/**
 * The ledger: every amount that counts in the accounts. A split transaction is
 * represented by its allocations instead of itself, so nothing is counted twice.
 */
export function createLedgerRepository(db: Db) {
  const linesStmt = db.prepare<DateRange, LedgerLine>(`
    SELECT 'transaction' AS source, t.id AS sourceId, t.id AS transactionId, t.date, t.amount_minor AS amountMinor,
           t.category_id AS categoryId, t.business_id AS businessId, t.allowable_bp AS allowableBp, t.treatment,
           t.account_id AS accountId, t.original_description AS description, ${MERCHANT_EXPR} AS merchant, t.notes
      FROM transactions t LEFT JOIN merchants m ON m.id = t.merchant_id
     WHERE t.date BETWEEN @start AND @end
       AND NOT EXISTS (SELECT 1 FROM transaction_allocations x WHERE x.transaction_id = t.id)
    UNION ALL
    SELECT 'allocation', a.id, t.id, t.date, a.amount_minor, a.category_id, a.business_id, a.allowable_bp, a.treatment,
           t.account_id, t.original_description, ${MERCHANT_EXPR}, COALESCE(a.notes, t.notes)
      FROM transaction_allocations a JOIN transactions t ON t.id = a.transaction_id LEFT JOIN merchants m ON m.id = t.merchant_id
     WHERE t.date BETWEEN @start AND @end
    UNION ALL
    SELECT 'adjustment', d.id, NULL, d.date, d.amount_minor, d.category_id, d.business_id, d.allowable_bp, 'normal',
           NULL, d.description, NULL, d.notes
      FROM adjustments d
     WHERE d.date BETWEEN @start AND @end
    ORDER BY 4, 1, 2`)
  return {
    lines: (range: DateRange): LedgerLine[] => linesStmt.all({ start: range.start, end: range.end })
  }
}

export type LedgerRepository = ReturnType<typeof createLedgerRepository>
