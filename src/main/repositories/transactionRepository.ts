import type { Db } from '../db/connection'
import type {
  CategorisationStatus,
  GroupBy,
  Transaction,
  TransactionGroup,
  TransactionPage,
  TransactionSource,
  TransactionTotals,
  Treatment
} from '@shared/domain'
import type { transactionQuerySchema } from '@shared/schemas'
import type { z } from 'zod'
import { parseMoneyToMinor } from '@shared/money'
import type { RefundCandidate, TransactionRef } from '@shared/accounts'

export type ParsedTransactionQuery = z.output<typeof transactionQuerySchema>

interface TransactionRow {
  id: number
  account_id: number
  import_id: number | null
  source: TransactionSource
  date: string
  amount_minor: number
  currency: string
  balance_minor: number | null
  original_description: string
  reference: string | null
  counterparty: string | null
  transaction_type: string | null
  bank_category: string | null
  merchant_id: number | null
  merchant_name: string | null
  business_id: number | null
  category_id: number | null
  allowable_bp: number | null
  effective_bp: number
  treatment: Treatment
  status: CategorisationStatus
  categorised_by_rule_id: number | null
  refund_of_id: number | null
  allocation_count: number
  notes: string | null
  created_at: string
  updated_at: string
}

export const toTransaction = (r: TransactionRow): Transaction => ({
  id: r.id,
  accountId: r.account_id,
  importId: r.import_id,
  source: r.source,
  date: r.date,
  amountMinor: r.amount_minor,
  currency: r.currency,
  balanceMinor: r.balance_minor,
  originalDescription: r.original_description,
  reference: r.reference,
  counterparty: r.counterparty,
  transactionType: r.transaction_type,
  bankCategory: r.bank_category,
  merchantId: r.merchant_id,
  merchantName: r.merchant_name,
  businessId: r.business_id,
  categoryId: r.category_id,
  allowableBp: r.allowable_bp,
  effectiveAllowableBp: r.effective_bp,
  treatment: r.treatment,
  status: r.status,
  categorisedByRuleId: r.categorised_by_rule_id,
  refundOfId: r.refund_of_id,
  allocationCount: r.allocation_count,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const FROM = `
  FROM transactions t
  LEFT JOIN categories c ON c.id = t.category_id
  LEFT JOIN merchants m ON m.id = t.merchant_id
  LEFT JOIN accounts a ON a.id = t.account_id
  LEFT JOIN businesses b ON b.id = t.business_id`

const SELECT = `SELECT t.*, m.name AS merchant_name, COALESCE(t.allowable_bp, c.default_allowable_bp, 10000) AS effective_bp,
  (SELECT COUNT(*) FROM transaction_allocations ta WHERE ta.transaction_id = t.id) AS allocation_count ${FROM}`

/** Split transactions match category/business filters through any of their parts. */
const IN_ALLOCATION = (condition: string) =>
  `EXISTS (SELECT 1 FROM transaction_allocations ta WHERE ta.transaction_id = t.id AND ${condition})`
const NOT_SPLIT = `NOT EXISTS (SELECT 1 FROM transaction_allocations ta WHERE ta.transaction_id = t.id)`

/** Display name used for merchant grouping until merchant normalisation assigns one. */
export const MERCHANT_EXPR = `COALESCE(m.name, NULLIF(t.counterparty, ''), t.original_description)`

const SORT_COLUMNS: Record<ParsedTransactionQuery['sortBy'], string> = {
  date: 't.date',
  amount: 't.amount_minor',
  description: 't.original_description COLLATE NOCASE',
  counterparty: `${MERCHANT_EXPR} COLLATE NOCASE`,
  account: 'a.name COLLATE NOCASE',
  category: 'c.name COLLATE NOCASE',
  business: 'b.name COLLATE NOCASE',
  status: 't.status'
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`)

/** Build a parameterised WHERE clause from a query. Never interpolates user values. */
export function buildWhere(q: ParsedTransactionQuery): { sql: string; params: Record<string, unknown> } {
  const clauses: string[] = []
  const params: Record<string, unknown> = {}
  if (q.start) (clauses.push('t.date >= @start'), (params.start = q.start))
  if (q.end) (clauses.push('t.date <= @end'), (params.end = q.end))
  if (q.accountId) (clauses.push('t.account_id = @accountId'), (params.accountId = q.accountId))
  if (q.businessId) {
    params.businessId = q.businessId
    clauses.push(`((t.business_id = @businessId AND ${NOT_SPLIT}) OR ${IN_ALLOCATION('ta.business_id = @businessId')})`)
  }
  if (q.noBusiness) clauses.push(`((t.business_id IS NULL AND ${NOT_SPLIT}) OR ${IN_ALLOCATION('ta.business_id IS NULL')})`)
  if (q.categoryId) {
    params.categoryId = q.categoryId
    const set = q.includeSubcategories
      ? `(WITH RECURSIVE sub(id) AS (SELECT @categoryId UNION ALL SELECT cc.id FROM categories cc JOIN sub ON cc.parent_id = sub.id) SELECT id FROM sub)`
      : '(@categoryId)'
    clauses.push(`((t.category_id IN ${set} AND ${NOT_SPLIT}) OR ${IN_ALLOCATION(`ta.category_id IN ${set}`)})`)
  }
  if (q.noCategory) clauses.push(`((t.category_id IS NULL AND ${NOT_SPLIT}) OR ${IN_ALLOCATION("ta.category_id IS NULL AND ta.treatment = 'normal'")})`)
  if (q.split === true) clauses.push(`NOT ${NOT_SPLIT}`)
  if (q.merchant !== undefined) (clauses.push(`${MERCHANT_EXPR} = @merchant`), (params.merchant = q.merchant))
  if (q.month) (clauses.push('substr(t.date, 1, 7) = @month'), (params.month = q.month))
  if (q.status) (clauses.push('t.status = @status'), (params.status = q.status))
  if (q.treatment) (clauses.push('t.treatment = @treatment'), (params.treatment = q.treatment))
  if (q.direction === 'in') clauses.push('t.amount_minor > 0')
  if (q.direction === 'out') clauses.push('t.amount_minor < 0')
  if (q.importId) (clauses.push('t.import_id = @importId'), (params.importId = q.importId))
  if (q.needsReview) clauses.push(`t.status IN ('uncategorised', 'flagged')`)
  if (q.search) {
    params.search = `%${escapeLike(q.search)}%`
    const parts = ['original_description', 'reference', 'counterparty', 'notes', 'transaction_type', 'bank_category']
      .map((col) => `t.${col} LIKE @search ESCAPE '\\'`)
    parts.push(`m.name LIKE @search ESCAPE '\\'`, `c.name LIKE @search ESCAPE '\\'`)
    // A search that looks like an amount also matches that amount in either direction.
    let amount: number | null = null
    try {
      amount = /^[£\d.,\s-]+$/.test(q.search) ? parseMoneyToMinor(q.search) : null
    } catch {
      amount = null
    }
    if (amount !== null && amount !== 0) {
      params.searchAmount = Math.abs(amount)
      parts.push('ABS(t.amount_minor) = @searchAmount')
    }
    clauses.push(`(${parts.join(' OR ')})`)
  }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params }
}

const TOTALS = `COUNT(*) AS count,
  COALESCE(SUM(CASE WHEN t.amount_minor > 0 THEN t.amount_minor END), 0) AS inMinor,
  COALESCE(SUM(CASE WHEN t.amount_minor < 0 THEN -t.amount_minor END), 0) AS outMinor`

const GROUPS: Record<GroupBy, { key: string; label: string; order: string }> = {
  merchant: { key: MERCHANT_EXPR, label: MERCHANT_EXPR, order: 'outMinor + inMinor DESC, label' },
  category: { key: 't.category_id', label: `COALESCE(c.name, 'Uncategorised')`, order: 'outMinor + inMinor DESC, label' },
  month: { key: 'substr(t.date, 1, 7)', label: 'substr(t.date, 1, 7)', order: 'key' },
  business: { key: 't.business_id', label: `COALESCE(b.name, 'No business')`, order: 'outMinor + inMinor DESC, label' },
  account: { key: 't.account_id', label: 'a.name', order: 'label' }
}

export interface TransactionInsert {
  accountId: number
  importId: number | null
  importRow: number | null
  source: TransactionSource
  date: string
  amountMinor: number
  currency: string
  balanceMinor: number | null
  originalDescription: string
  reference: string | null
  counterparty: string | null
  transactionType: string | null
  bankCategory: string | null
  businessId: number | null
  categoryId: number | null
  merchantId: number | null
  treatment: Treatment
  status: CategorisationStatus
  notes: string | null
  rawData: string | null
  dedupeKey: string | null
  dedupeSeq: number
}

export function createTransactionRepository(db: Db) {
  const insertStmt = db.prepare(`
    INSERT INTO transactions (account_id, import_id, import_row, source, date, amount_minor, currency, balance_minor,
      original_description, reference, counterparty, transaction_type, bank_category, business_id, category_id,
      merchant_id, treatment, status, notes, raw_data, dedupe_key, dedupe_seq)
    VALUES (@accountId, @importId, @importRow, @source, @date, @amountMinor, @currency, @balanceMinor,
      @originalDescription, @reference, @counterparty, @transactionType, @bankCategory, @businessId, @categoryId,
      @merchantId, @treatment, @status, @notes, @rawData, @dedupeKey, @dedupeSeq)
    ON CONFLICT (account_id, dedupe_key, dedupe_seq) WHERE dedupe_key IS NOT NULL DO NOTHING`)
  const existsStmt = db.prepare<[number, string, number], { one: number }>(
    `SELECT 1 AS one FROM transactions WHERE account_id = ? AND dedupe_key = ? AND dedupe_seq = ?`
  )
  const getStmt = db.prepare<[number], TransactionRow>(`${SELECT} WHERE t.id = ?`)

  return {
    /** Returns the new id, or null if the row was a duplicate. */
    insert(row: TransactionInsert): number | null {
      const result = insertStmt.run(row)
      return result.changes > 0 ? Number(result.lastInsertRowid) : null
    },
    exists: (accountId: number, key: string, seq: number) => !!existsStmt.get(accountId, key, seq),
    get(id: number): Transaction | undefined {
      const row = getStmt.get(id)
      return row ? toTransaction(row) : undefined
    },
    getMany(ids: number[]): Transaction[] {
      const out: Transaction[] = []
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500)
        const rows = db.prepare<number[], TransactionRow>(`${SELECT} WHERE t.id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)
        out.push(...rows.map(toTransaction))
      }
      return out
    },
    query(q: ParsedTransactionQuery): TransactionPage {
      const where = buildWhere(q)
      const totals = db.prepare(`SELECT ${TOTALS} ${FROM} ${where.sql}`).get(where.params) as TransactionTotals
      const dir = q.sortDir === 'asc' ? 'ASC' : 'DESC'
      const order = `${SORT_COLUMNS[q.sortBy]} ${dir}, t.date ${dir}, t.id ${dir}`
      const rows = db
        .prepare(`${SELECT} ${where.sql} ORDER BY ${order} LIMIT @limit OFFSET @offset`)
        .all({ ...where.params, limit: q.pageSize, offset: (q.page - 1) * q.pageSize }) as TransactionRow[]
      return { rows: rows.map(toTransaction), total: totals.count, page: q.page, pageSize: q.pageSize, totals }
    },
    /** All ids matching a query (for "select all matching" bulk edits). */
    queryIds(q: ParsedTransactionQuery): number[] {
      const where = buildWhere(q)
      return (db.prepare(`SELECT t.id ${FROM} ${where.sql}`).all(where.params) as { id: number }[]).map((r) => r.id)
    },
    groups(q: ParsedTransactionQuery, groupBy: GroupBy): TransactionGroup[] {
      const where = buildWhere(q)
      const g = GROUPS[groupBy]
      return db
        .prepare(`SELECT ${g.key} AS key, ${g.label} AS label, ${TOTALS} ${FROM} ${where.sql} GROUP BY 1 ORDER BY ${g.order}`)
        .all(where.params) as TransactionGroup[]
    },
    updateFields(id: number, fields: Record<string, unknown>): void {
      const columns = Object.keys(fields)
      if (columns.length === 0) return
      db.prepare(
        `UPDATE transactions SET ${columns.map((c) => `${c} = @${c}`).join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = @id`
      ).run({ ...fields, id })
    },
    detail(id: number): { raw: string | null; fileName: string | null } | undefined {
      return db
        .prepare(`SELECT t.raw_data AS raw, i.file_name AS fileName FROM transactions t LEFT JOIN imports i ON i.id = t.import_id WHERE t.id = ?`)
        .get(id) as { raw: string | null; fileName: string | null } | undefined
    },
    history(id: number) {
      return (
        db
          .prepare(`SELECT id, created_at, action, source, rule_id, changes FROM audit_log WHERE entity_type = 'transaction' AND entity_id = ? ORDER BY id DESC`)
          .all(id) as { id: number; created_at: string; action: string; source: 'user' | 'rule' | 'import' | 'system'; rule_id: number | null; changes: string | null }[]
      ).map((r) => ({ id: r.id, createdAt: r.created_at, action: r.action, source: r.source, ruleId: r.rule_id, changes: r.changes ? (JSON.parse(r.changes) as Record<string, unknown>) : null }))
    },
    /** Transactions this one could be a refund of: opposite sign, earlier, same merchant or same amount. */
    refundCandidates(t: Transaction): RefundCandidate[] {
      return (
        db
          .prepare(
            `SELECT t.id, t.date, t.amount_minor AS amountMinor, t.original_description AS description, ${MERCHANT_EXPR} AS merchant,
                    t.category_id AS categoryId, (t.amount_minor = -@amount) AS exactAmount
               ${FROM}
              WHERE t.id <> @id AND t.refund_of_id IS NULL AND t.amount_minor * @amount < 0
                AND t.date <= @date AND t.date >= date(@date, '-400 days')
                AND (${MERCHANT_EXPR} = @merchant OR t.amount_minor = -@amount)
              ORDER BY exactAmount DESC, t.date DESC LIMIT 25`
          )
          .all({ id: t.id, amount: t.amountMinor, date: t.date, merchant: t.merchantName ?? (t.counterparty || t.originalDescription) }) as (Omit<RefundCandidate, 'exactAmount'> & { exactAmount: number })[]
      ).map((r) => ({ ...r, exactAmount: r.exactAmount === 1 }))
    },
    /** Brief references to the transactions that refund this one. */
    refundsOf(id: number): TransactionRef[] {
      return db
        .prepare(`SELECT id, date, amount_minor AS amountMinor, original_description AS description FROM transactions WHERE refund_of_id = ? ORDER BY date, id`)
        .all(id) as TransactionRef[]
    },
    deleteMany(ids: number[]): number {
      const stmt = db.prepare(`DELETE FROM transactions WHERE id = ?`)
      let n = 0
      for (const id of ids) n += stmt.run(id).changes
      return n
    }
  }
}

export type TransactionRepository = ReturnType<typeof createTransactionRepository>
