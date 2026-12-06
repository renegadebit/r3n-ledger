import type { Db } from '../db/connection'
import type { ReviewGroup, Treatment } from '@shared/domain'
import { transactionQuerySchema, type reviewApplySchema, type reviewGroupsSchema } from '@shared/schemas'
import type { RuleDraft } from '@shared/rules'
import type { z } from 'zod'
import { AppError } from '../errors'
import { MERCHANT_EXPR } from '../repositories/transactionRepository'
import type { MerchantRepository } from '../repositories/merchantRepository'
import type { TransactionRepository } from '../repositories/transactionRepository'
import type { RuleRepository } from '../repositories/ruleRepository'
import type { RuleService } from './ruleService'
import type { TransactionService } from './transactionService'

const FROM = `FROM transactions t LEFT JOIN merchants m ON m.id = t.merchant_id`

/**
 * The review queue: uncategorised and flagged transactions grouped by merchant, with
 * a suggestion drawn from how the same merchant was categorised before.
 */
export function createReviewService(
  db: Db,
  deps: {
    transactions: TransactionRepository
    transactionService: TransactionService
    merchants: MerchantRepository
    rules: RuleRepository
    ruleService: RuleService
  }
) {
  function groups(input: z.output<typeof reviewGroupsSchema>): ReviewGroup[] {
    const params: Record<string, unknown> = {}
    const where = [`t.status IN ('uncategorised', 'flagged')`]
    if (input.start) (where.push('t.date >= @start'), (params.start = input.start))
    if (input.end) (where.push('t.date <= @end'), (params.end = input.end))
    if (input.accountId) (where.push('t.account_id = @accountId'), (params.accountId = input.accountId))

    const rows = db
      .prepare(
        `SELECT ${MERCHANT_EXPR} AS key, COUNT(*) AS count,
           COALESCE(SUM(CASE WHEN t.amount_minor > 0 THEN t.amount_minor END), 0) AS inMinor,
           COALESCE(SUM(CASE WHEN t.amount_minor < 0 THEN -t.amount_minor END), 0) AS outMinor,
           SUM(t.status = 'flagged') AS flaggedCount,
           MIN(t.date) AS firstDate, MAX(t.date) AS lastDate,
           group_concat(DISTINCT t.transaction_type) AS types
         ${FROM} WHERE ${where.join(' AND ')}
         GROUP BY 1 ORDER BY count DESC, outMinor + inMinor DESC, key`
      )
      .all(params) as (Omit<ReviewGroup, 'types' | 'suggestion'> & { types: string | null })[]

    // Most common decision previously made for each merchant, across all years.
    const history = db
      .prepare(
        `SELECT ${MERCHANT_EXPR} AS key, t.category_id AS categoryId, t.business_id AS businessId, t.treatment AS treatment, COUNT(*) AS n
         ${FROM} WHERE t.status IN ('reviewed', 'auto')
         GROUP BY 1, 2, 3, 4 ORDER BY n DESC`
      )
      .all() as { key: string; categoryId: number | null; businessId: number | null; treatment: Treatment; n: number }[]
    const suggestions = new Map<string, NonNullable<ReviewGroup['suggestion']>>()
    for (const h of history) {
      const k = h.key.toLowerCase()
      if (!suggestions.has(k)) suggestions.set(k, { categoryId: h.categoryId, businessId: h.businessId, treatment: h.treatment, count: h.n })
    }

    return rows.map((r) => ({
      ...r,
      types: r.types ? r.types.split(',') : [],
      suggestion: suggestions.get(r.key.toLowerCase()) ?? null
    }))
  }

  /**
   * Categorise every transaction in a merchant group in one step, normalise the merchant
   * name (recording aliases so future imports are recognised) and optionally create or
   * update a matching rule.
   */
  const applyGroup = db.transaction((input: z.output<typeof reviewApplySchema>) => {
    const q = transactionQuerySchema.parse({ start: input.start, end: input.end, accountId: input.accountId, merchant: input.merchantKey, needsReview: true })
    const ids = deps.transactions.queryIds(q)
    if (ids.length === 0) throw new AppError('NOT_FOUND', 'This group no longer has transactions to review')

    const name = (input.merchantName ?? input.merchantKey).replace(/\s+/g, ' ').trim()
    const merchantId = deps.merchants.ensure(name)
    for (const t of deps.transactions.getMany(ids)) {
      deps.merchants.addAlias(merchantId, t.counterparty || t.originalDescription, 'manual')
    }
    if (name.toLowerCase() !== input.merchantKey.toLowerCase()) deps.merchants.addAlias(merchantId, input.merchantKey, 'manual')

    const patch = {
      merchantId,
      treatment: input.treatment,
      categoryId: input.categoryId,
      businessId: input.businessId,
      ...(input.allowableBp !== null ? { allowableBp: input.allowableBp } : {})
    }
    const { updated } = deps.transactionService.update({ ids, patch, markReviewed: true })

    let ruleId: number | null = null
    if (input.createRule) {
      const actions: RuleDraft['actions'] = []
      if (input.categoryId !== null) actions.push({ action: 'set_category', value: String(input.categoryId) })
      if (input.businessId !== null) actions.push({ action: 'set_business', value: String(input.businessId) })
      if (input.treatment !== 'normal' || input.categoryId === null) actions.push({ action: 'set_treatment', value: input.treatment })
      if (input.allowableBp !== null) actions.push({ action: 'set_allowable', value: String(input.allowableBp) })

      const conditions: RuleDraft['conditions'] = [{ field: 'merchant', operator: 'equals', value: name, value2: null, caseSensitive: false }]
      if (input.ruleDirection) conditions.push({ field: 'direction', operator: 'equals', value: input.ruleDirection, value2: null, caseSensitive: false })

      // Reuse an existing rule with exactly these conditions rather than creating a duplicate.
      const sameConditions = (r: { conditions: RuleDraft['conditions'] }) =>
        r.conditions.length === conditions.length &&
        conditions.every((c) => r.conditions.some((x) => x.field === c.field && x.operator === c.operator && x.value.toLowerCase() === c.value.toLowerCase()))
      const existing = deps.rules.list().find(sameConditions)
      const draft: RuleDraft = {
        id: existing?.id,
        name: existing?.name ?? `${name}${input.ruleDirection ? (input.ruleDirection === 'in' ? ' (in)' : ' (out)') : ''}`,
        description: existing?.description ?? 'Created from the review queue',
        priority: existing?.priority ?? 100,
        matchMode: 'all',
        isEnabled: true,
        stopProcessing: true,
        conditions,
        actions
      }
      ruleId = deps.ruleService.save(draft).id
    }
    return { updated, ruleId, merchantId }
  })

  return {
    groups,
    applyGroup: (input: z.output<typeof reviewApplySchema>): { updated: number; ruleId: number | null; merchantId: number } => applyGroup(input)
  }
}

export type ReviewService = ReturnType<typeof createReviewService>
