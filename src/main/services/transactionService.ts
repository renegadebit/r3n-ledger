import { randomUUID } from 'node:crypto'
import type { Db } from '../db/connection'
import type { Transaction } from '@shared/domain'
import type { manualTransactionSchema, transactionUpdateSchema } from '@shared/schemas'
import type { z } from 'zod'
import { AppError, notFound, translateDbError } from '../errors'
import type { TransactionRepository } from '../repositories/transactionRepository'
import type { AuditService } from './auditService'

/** Patch fields → database columns. */
const COLUMN: Record<string, string> = {
  businessId: 'business_id',
  categoryId: 'category_id',
  merchantId: 'merchant_id',
  allowableBp: 'allowable_bp',
  treatment: 'treatment',
  status: 'status',
  notes: 'notes'
}
const CATEGORISATION_FIELDS = ['businessId', 'categoryId', 'allowableBp', 'treatment']

export function createTransactionService(db: Db, repo: TransactionRepository, audit: AuditService) {
  /**
   * Apply a manual edit to one or many transactions in a single database transaction.
   * Categorisation changes mark rows 'reviewed' (so rules never overwrite them) and
   * clear the rule attribution. Every changed field is written to the audit log.
   */
  const update = db.transaction((input: z.output<typeof transactionUpdateSchema>): { updated: number; skippedSplit: number } => {
    const batchId = input.ids.length > 1 ? randomUUID() : null
    const before = new Map(repo.getMany(input.ids).map((t) => [t.id, t]))
    if (before.size !== new Set(input.ids).size) throw new AppError('NOT_FOUND', 'Some transactions no longer exist')

    const patch: Record<string, unknown> = { ...input.patch }
    const touchesCategorisation = CATEGORISATION_FIELDS.some((f) => f in patch)
    if (patch.status === undefined && input.markReviewed && touchesCategorisation) patch.status = 'reviewed'

    let updated = 0
    let skippedSplit = 0
    for (const id of new Set(input.ids)) {
      const t = before.get(id)!
      const fields: Record<string, unknown> = {}
      const changes: Record<string, [unknown, unknown]> = {}
      // A split transaction is categorised by its parts; its own categorisation is ignored, so leave it.
      let rowPatch = patch
      if (t.allocationCount > 0 && touchesCategorisation) {
        skippedSplit++
        rowPatch = Object.fromEntries(Object.entries(patch).filter(([k]) => !CATEGORISATION_FIELDS.includes(k) && !(k === 'status' && input.patch.status === undefined)))
      }
      for (const [key, value] of Object.entries(rowPatch)) {
        const current = t[key as keyof Transaction]
        if (current !== value) {
          fields[COLUMN[key]!] = value
          changes[key] = [current, value]
        }
      }
      // A manual category change or manual flag means the rule no longer explains this row.
      if (t.categorisedByRuleId !== null && ('categoryId' in changes || (patch.status === 'flagged' && input.patch.status === 'flagged'))) {
        fields.categorised_by_rule_id = null
        changes.categorisedByRuleId = [t.categorisedByRuleId, null]
      }
      if (Object.keys(fields).length === 0) continue
      repo.updateFields(id, fields)
      audit.record({ entityType: 'transaction', entityId: id, action: 'update', changes, batchId })
      updated++
    }
    return { updated, skippedSplit }
  })

  const createManual = db.transaction((input: z.output<typeof manualTransactionSchema>): Transaction => {
    const id = repo.insert({
      accountId: input.accountId,
      importId: null,
      importRow: null,
      source: 'manual',
      date: input.date,
      amountMinor: input.amountMinor,
      currency: 'GBP',
      balanceMinor: null,
      originalDescription: input.description,
      reference: input.reference,
      counterparty: null,
      transactionType: 'MANUAL',
      bankCategory: null,
      businessId: input.businessId,
      categoryId: input.categoryId,
      merchantId: null,
      treatment: input.treatment,
      status: input.categoryId ? 'reviewed' : 'uncategorised',
      notes: input.notes,
      rawData: null,
      dedupeKey: null,
      dedupeSeq: 0
    })!
    audit.record({ entityType: 'transaction', entityId: id, action: 'create', changes: { ...input } })
    return repo.get(id)!
  })

  /** Only manual transactions can be deleted; imported ones are excluded or rolled back instead. */
  const deleteManual = db.transaction((ids: number[]): { deleted: number } => {
    const rows = repo.getMany(ids)
    if (rows.length !== new Set(ids).size) throw notFound('Transaction', ids.join(', '))
    if (rows.some((t) => t.source !== 'manual')) {
      throw new AppError('VALIDATION', 'Imported transactions cannot be deleted. Mark them as excluded, or roll back the import.')
    }
    for (const t of rows) audit.record({ entityType: 'transaction', entityId: t.id, action: 'delete', changes: { ...t } })
    return { deleted: repo.deleteMany(ids) }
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

  return { update: wrap(update), createManual: wrap(createManual), deleteManual: wrap(deleteManual) }
}

export type TransactionService = ReturnType<typeof createTransactionService>
