import type { Db } from '../db/connection'
import type { Allocation } from '@shared/accounts'
import type { Treatment } from '@shared/domain'

interface AllocationRow {
  id: number
  transaction_id: number
  amount_minor: number
  business_id: number | null
  category_id: number | null
  allowable_bp: number | null
  treatment: Treatment
  notes: string | null
}

const toAllocation = (r: AllocationRow): Allocation => ({
  id: r.id,
  transactionId: r.transaction_id,
  amountMinor: r.amount_minor,
  businessId: r.business_id,
  categoryId: r.category_id,
  allowableBp: r.allowable_bp,
  treatment: r.treatment,
  notes: r.notes
})

export type AllocationWrite = Omit<Allocation, 'id' | 'transactionId'>

export function createAllocationRepository(db: Db) {
  const listStmt = db.prepare<[number], AllocationRow>(`SELECT * FROM transaction_allocations WHERE transaction_id = ? ORDER BY sort_order, id`)
  const deleteStmt = db.prepare<[number]>(`DELETE FROM transaction_allocations WHERE transaction_id = ?`)
  const insertStmt = db.prepare(
    `INSERT INTO transaction_allocations (transaction_id, amount_minor, business_id, category_id, allowable_bp, treatment, notes, sort_order)
     VALUES (@transactionId, @amountMinor, @businessId, @categoryId, @allowableBp, @treatment, @notes, @sortOrder)`
  )
  return {
    listFor: (transactionId: number): Allocation[] => listStmt.all(transactionId).map(toAllocation),
    /** Replace a transaction's allocations (an empty list removes the split). */
    replace(transactionId: number, parts: AllocationWrite[]): void {
      deleteStmt.run(transactionId)
      parts.forEach((p, sortOrder) => insertStmt.run({ ...p, transactionId, sortOrder }))
    }
  }
}

export type AllocationRepository = ReturnType<typeof createAllocationRepository>
