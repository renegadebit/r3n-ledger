import { randomUUID } from 'node:crypto'
import type { Db } from '../db/connection'
import type { Adjustment, adjustmentSaveSchema, feeGrossUpSchema } from '@shared/accounts'
import type { z } from 'zod'
import { AppError, notFound, translateDbError } from '../errors'
import type { AdjustmentRepository } from '../repositories/adjustmentRepository'
import type { CategoryRepository } from '../repositories/categoryRepository'
import type { AuditService } from './auditService'
import { diffFields } from './auditService'

type AdjustmentSave = z.output<typeof adjustmentSaveSchema>
type FeeGrossUp = z.output<typeof feeGrossUpSchema>

/**
 * Amounts that are not on a bank statement: cash takings and spending, fees a payment
 * processor deducted before paying out, year-end corrections. Adjustments count in the
 * accounts exactly like categorised transactions.
 */
export function createAdjustmentService(
  db: Db,
  deps: { adjustments: AdjustmentRepository; categories: CategoryRepository; audit: AuditService }
) {
  const { adjustments, categories, audit } = deps

  function checkCategory(id: number, expected?: 'income' | 'expense') {
    const c = categories.get(id)
    if (!c) throw notFound('Category', id)
    if (expected && c.kind !== expected) throw new AppError('VALIDATION', `“${c.name}” is not an ${expected} category`)
  }

  const save = db.transaction((input: AdjustmentSave): Adjustment => {
    const { id, ...fields } = input
    checkCategory(fields.categoryId)
    if (id === undefined) {
      const newId = adjustments.insert({ ...fields, groupKey: null })
      audit.record({ entityType: 'adjustment', entityId: newId, action: 'create', changes: diffFields(undefined, fields) })
      return adjustments.get(newId)!
    }
    const before = adjustments.get(id)
    if (!before) throw notFound('Adjustment', id)
    if (before.groupKey) {
      throw new AppError('VALIDATION', 'This adjustment is half of a fee gross-up. Delete the gross-up and create it again to change it.')
    }
    adjustments.update(id, { ...fields, groupKey: null })
    const after = adjustments.get(id)!
    audit.record({ entityType: 'adjustment', entityId: id, action: 'update', changes: diffFields(before, after, ['updatedAt']) })
    return after
  })

  const grossUpFees = db.transaction((input: FeeGrossUp): Adjustment[] => {
    checkCategory(input.incomeCategoryId, 'income')
    checkCategory(input.feeCategoryId, 'expense')
    const groupKey = randomUUID()
    const common = { date: input.date, businessId: input.businessId, allowableBp: null, relatedTransactionId: input.relatedTransactionId, groupKey, notes: null }
    const ids = [
      adjustments.insert({ ...common, amountMinor: input.feeMinor, kind: 'gross_sales', description: `${input.description} (sales before fees)`, categoryId: input.incomeCategoryId }),
      adjustments.insert({ ...common, amountMinor: -input.feeMinor, kind: 'processing_fee', description: `${input.description} (fees)`, categoryId: input.feeCategoryId })
    ]
    for (const id of ids) audit.record({ entityType: 'adjustment', entityId: id, action: 'create', changes: { ...input }, batchId: groupKey })
    return adjustments.group(groupKey)
  })

  /** Deletes an adjustment; both halves of a gross-up go together. */
  const remove = db.transaction((id: number): { deleted: number } => {
    const a = adjustments.get(id)
    if (!a) throw notFound('Adjustment', id)
    const all = a.groupKey ? adjustments.group(a.groupKey) : [a]
    for (const x of all) {
      adjustments.delete(x.id)
      audit.record({ entityType: 'adjustment', entityId: x.id, action: 'delete', changes: { ...x }, batchId: a.groupKey })
    }
    return { deleted: all.length }
  })

  const wrap =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      try {
        return fn(...args)
      } catch (err) {
        throw translateDbError(err)
      }
    }

  return {
    list: (range: { start?: string; end?: string }) => adjustments.list(range),
    save: wrap((input: AdjustmentSave) => save(input)),
    grossUpFees: wrap((input: FeeGrossUp) => grossUpFees(input)),
    delete: wrap((id: number) => remove(id))
  }
}

export type AdjustmentService = ReturnType<typeof createAdjustmentService>
