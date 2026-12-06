import type { Db } from '../db/connection'
import type { Adjustment, AdjustmentKind } from '@shared/accounts'

interface AdjustmentRow {
  id: number
  date: string
  amount_minor: number
  kind: AdjustmentKind
  description: string
  business_id: number | null
  category_id: number | null
  allowable_bp: number | null
  related_transaction_id: number | null
  group_key: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

const toAdjustment = (r: AdjustmentRow): Adjustment => ({
  id: r.id,
  date: r.date,
  amountMinor: r.amount_minor,
  kind: r.kind,
  description: r.description,
  businessId: r.business_id,
  categoryId: r.category_id,
  allowableBp: r.allowable_bp,
  relatedTransactionId: r.related_transaction_id,
  groupKey: r.group_key,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export type AdjustmentWrite = Omit<Adjustment, 'id' | 'createdAt' | 'updatedAt'>

export function createAdjustmentRepository(db: Db) {
  const getStmt = db.prepare<[number], AdjustmentRow>(`SELECT * FROM adjustments WHERE id = ?`)
  const groupStmt = db.prepare<[string], AdjustmentRow>(`SELECT * FROM adjustments WHERE group_key = ? ORDER BY id`)
  const insertStmt = db.prepare(
    `INSERT INTO adjustments (date, amount_minor, kind, description, business_id, category_id, allowable_bp, related_transaction_id, group_key, notes)
     VALUES (@date, @amountMinor, @kind, @description, @businessId, @categoryId, @allowableBp, @relatedTransactionId, @groupKey, @notes)`
  )
  const updateStmt = db.prepare(
    `UPDATE adjustments SET date = @date, amount_minor = @amountMinor, kind = @kind, description = @description,
       business_id = @businessId, category_id = @categoryId, allowable_bp = @allowableBp,
       related_transaction_id = @relatedTransactionId, group_key = @groupKey, notes = @notes,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = @id`
  )
  const deleteStmt = db.prepare<[number]>(`DELETE FROM adjustments WHERE id = ?`)

  return {
    list(range: { start?: string; end?: string }): Adjustment[] {
      return (
        db
          .prepare(`SELECT * FROM adjustments WHERE date >= @start AND date <= @end ORDER BY date DESC, id DESC`)
          .all({ start: range.start ?? '0000-01-01', end: range.end ?? '9999-12-31' }) as AdjustmentRow[]
      ).map(toAdjustment)
    },
    get(id: number): Adjustment | undefined {
      const row = getStmt.get(id)
      return row ? toAdjustment(row) : undefined
    },
    group: (key: string): Adjustment[] => groupStmt.all(key).map(toAdjustment),
    insert: (a: AdjustmentWrite): number => Number(insertStmt.run(a).lastInsertRowid),
    update: (id: number, a: AdjustmentWrite): void => void updateStmt.run({ ...a, id }),
    delete: (id: number): void => void deleteStmt.run(id)
  }
}

export type AdjustmentRepository = ReturnType<typeof createAdjustmentRepository>
