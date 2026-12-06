import type { Db } from '../db/connection'
import type { Allocation, RefundCandidate, allocationsSetSchema, refundLinkSchema } from '@shared/accounts'
import type { Transaction } from '@shared/domain'
import { allocateProportionally, formatMinor } from '@shared/money'
import type { z } from 'zod'
import { AppError, notFound, translateDbError } from '../errors'
import type { AllocationRepository, AllocationWrite } from '../repositories/allocationRepository'
import type { TransactionRepository } from '../repositories/transactionRepository'
import type { AuditService } from './auditService'

type AllocationsSet = z.output<typeof allocationsSetSchema>
type RefundLink = z.output<typeof refundLinkSchema>

const strip = (a: Allocation): AllocationWrite => ({
  amountMinor: a.amountMinor,
  businessId: a.businessId,
  categoryId: a.categoryId,
  allowableBp: a.allowableBp,
  treatment: a.treatment,
  notes: a.notes
})

/**
 * Splits (one bank transaction shared between categories, businesses or business and
 * personal use) and refund links. Both are manual decisions, so both mark the
 * transaction reviewed and detach it from any rule.
 */
export function createSplitService(
  db: Db,
  deps: { transactions: TransactionRepository; allocations: AllocationRepository; audit: AuditService }
) {
  const { transactions, allocations, audit } = deps

  function mustGet(id: number): Transaction {
    const t = transactions.get(id)
    if (!t) throw notFound('Transaction', id)
    return t
  }

  /** Mark reviewed and detach from rules; returns the audit changes made. */
  function markManual(t: Transaction, fields: Record<string, unknown>, changes: Record<string, [unknown, unknown]>) {
    if (t.status !== 'reviewed') {
      fields.status = 'reviewed'
      changes.status = [t.status, 'reviewed']
    }
    if (t.categorisedByRuleId !== null) {
      fields.categorised_by_rule_id = null
      changes.categorisedByRuleId = [t.categorisedByRuleId, null]
    }
  }

  function validateParts(t: Transaction, parts: AllocationWrite[]) {
    if (parts.length === 0) return
    if (parts.length < 2) throw new AppError('VALIDATION', 'A split needs at least two parts')
    const sign = Math.sign(t.amountMinor)
    if (parts.some((p) => Math.sign(p.amountMinor) !== sign)) {
      throw new AppError('VALIDATION', `Every part must be money ${sign > 0 ? 'in' : 'out'}, like the transaction`)
    }
    const total = parts.reduce((s, p) => s + p.amountMinor, 0)
    if (total !== t.amountMinor) {
      const diff = Math.abs(t.amountMinor - total)
      throw new AppError('VALIDATION', `The parts must add up to the transaction amount (${formatMinor(diff)} ${Math.abs(total) < Math.abs(t.amountMinor) ? 'unallocated' : 'over'})`)
    }
  }

  const setAllocations = db.transaction((input: AllocationsSet): Allocation[] => {
    const t = mustGet(input.transactionId)
    const parts: AllocationWrite[] = input.allocations
    validateParts(t, parts)
    const before = allocations.listFor(t.id).map(strip)
    if (JSON.stringify(before) === JSON.stringify(parts)) return allocations.listFor(t.id)

    allocations.replace(t.id, parts)
    const fields: Record<string, unknown> = {}
    const changes: Record<string, [unknown, unknown]> = { split: [before.length ? before : null, parts.length ? parts : null] }
    markManual(t, fields, changes)
    transactions.updateFields(t.id, fields)
    audit.record({ entityType: 'transaction', entityId: t.id, action: parts.length ? 'split' : 'unsplit', changes })
    return allocations.listFor(t.id)
  })

  const linkRefund = db.transaction((input: RefundLink): Transaction => {
    const t = mustGet(input.id)
    const fields: Record<string, unknown> = {}
    const changes: Record<string, [unknown, unknown]> = {}

    if (input.refundOfId === null) {
      if (t.refundOfId === null) return t
      transactions.updateFields(t.id, { refund_of_id: null })
      audit.record({ entityType: 'transaction', entityId: t.id, action: 'update', changes: { refundOfId: [t.refundOfId, null] } })
      return mustGet(t.id)
    }

    const original = mustGet(input.refundOfId)
    if (Math.sign(original.amountMinor) === Math.sign(t.amountMinor)) {
      throw new AppError('VALIDATION', 'A refund goes the opposite way to the original payment')
    }
    if (original.refundOfId !== null) throw new AppError('VALIDATION', 'That transaction is itself a refund')
    fields.refund_of_id = original.id
    changes.refundOfId = [t.refundOfId, original.id]

    if (input.copyCategorisation) {
      const originalParts = allocations.listFor(original.id)
      const currentParts = allocations.listFor(t.id).map(strip)
      let newParts: AllocationWrite[] = []
      if (originalParts.length) {
        // Refund the split in the same proportions; drop parts too small to receive a penny.
        const amounts = allocateProportionally(t.amountMinor, originalParts.map((p) => Math.abs(p.amountMinor)))
        newParts = originalParts.map((p, i) => ({ ...strip(p), amountMinor: amounts[i]! })).filter((p) => p.amountMinor !== 0)
        if (newParts.length < 2) {
          const largest = originalParts.reduce((a, b) => (Math.abs(b.amountMinor) > Math.abs(a.amountMinor) ? b : a))
          newParts = []
          Object.assign(original, { businessId: largest.businessId, categoryId: largest.categoryId, allowableBp: largest.allowableBp, treatment: largest.treatment })
        }
      }
      if (JSON.stringify(currentParts) !== JSON.stringify(newParts)) {
        allocations.replace(t.id, newParts)
        changes.split = [currentParts.length ? currentParts : null, newParts.length ? newParts : null]
      }
      if (!newParts.length) {
        const copy = { business_id: ['businessId', original.businessId], category_id: ['categoryId', original.categoryId], allowable_bp: ['allowableBp', original.allowableBp], treatment: ['treatment', original.treatment] } as const
        for (const [column, [key, value]] of Object.entries(copy)) {
          if (t[key] !== value) {
            fields[column] = value
            changes[key] = [t[key], value]
          }
        }
      }
    }
    markManual(t, fields, changes)
    transactions.updateFields(t.id, fields)
    audit.record({ entityType: 'transaction', entityId: t.id, action: 'refund_link', changes })
    return mustGet(t.id)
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
    setAllocations: wrap((input: AllocationsSet) => setAllocations(input)),
    linkRefund: wrap((input: RefundLink) => linkRefund(input)),
    refundCandidates(id: number): RefundCandidate[] {
      return transactions.refundCandidates(mustGet(id))
    }
  }
}

export type SplitService = ReturnType<typeof createSplitService>
