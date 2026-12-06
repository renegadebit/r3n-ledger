import { randomUUID } from 'node:crypto'
import type { Db } from '../db/connection'
import type { Transaction } from '@shared/domain'
import { transactionQuerySchema } from '@shared/schemas'
import type { Rule, RuleApplyResult, RuleApplyRow, RuleDraft, RulePreviewResult, RuleScope, ruleApplySchema } from '@shared/rules'
import type { z } from 'zod'
import { AppError, notFound } from '../errors'
import { compileRule, compileRules, evaluate, merchantOf, type TransactionFacts } from '../rules/engine'
import type { MerchantRepository } from '../repositories/merchantRepository'
import type { RuleRepository } from '../repositories/ruleRepository'
import type { TransactionRepository } from '../repositories/transactionRepository'
import type { AuditService } from './auditService'

type ApplyInput = z.output<typeof ruleApplySchema>

const SAMPLE_LIMIT = 200

export function factsOf(t: Transaction): TransactionFacts {
  return {
    accountId: t.accountId,
    amountMinor: t.amountMinor,
    description: t.originalDescription,
    reference: t.reference,
    counterparty: t.counterparty,
    merchantName: t.merchantName,
    transactionType: t.transactionType,
    bankCategory: t.bankCategory
  }
}

export function createRuleService(
  db: Db,
  deps: { rules: RuleRepository; transactions: TransactionRepository; merchants: MerchantRepository; audit: AuditService }
) {
  const { rules, transactions, merchants, audit } = deps

  function transactionsInScope(scope: RuleScope): Transaction[] {
    if (scope.ids) return transactions.getMany(scope.ids)
    const q = transactionQuerySchema.parse({ start: scope.start, end: scope.end, accountId: scope.accountId })
    return transactions.getMany(transactions.queryIds(q))
  }

  const save = db.transaction((draft: RuleDraft): Rule => {
    const { id } = draft
    if (id === undefined) {
      const newId = rules.insert(draft)
      audit.record({ entityType: 'rule', entityId: newId, action: 'create', changes: { ...draft } })
      return rules.get(newId)!
    }
    const before = rules.get(id)
    if (!before) throw notFound('Rule', id)
    rules.update(id, draft)
    audit.record({ entityType: 'rule', entityId: id, action: 'update', changes: { before, after: draft } })
    return rules.get(id)!
  })

  const remove = db.transaction((id: number) => {
    const before = rules.get(id)
    if (!before) throw notFound('Rule', id)
    rules.delete(id)
    audit.record({ entityType: 'rule', entityId: id, action: 'delete', changes: { ...before } })
  })

  /** Set priorities to 10, 20, 30… in the given order. */
  const reorder = db.transaction((ids: number[]) => {
    const known = new Set(rules.list().map((r) => r.id))
    if (ids.some((id) => !known.has(id))) throw new AppError('NOT_FOUND', 'Unknown rule in new order')
    ids.forEach((id, i) => rules.setPriority(id, (i + 1) * 10))
  })

  /** Which transactions this rule (saved or not) would match, ignoring other rules. */
  function preview(draft: RuleDraft, scope: RuleScope): RulePreviewResult {
    const compiled = compileRule({ id: draft.id ?? 0, priority: 0, matchMode: draft.matchMode, isEnabled: true, stopProcessing: true, conditions: draft.conditions, actions: draft.actions })
    const result: RulePreviewResult = { matched: 0, matchedReviewed: 0, sample: [] }
    for (const t of transactionsInScope(scope)) {
      const facts = factsOf(t)
      if (!compiled.test(facts, merchantOf(facts))) continue
      result.matched++
      if (t.status === 'reviewed') result.matchedReviewed++
      if (result.sample.length < 50) {
        result.sample.push({ transactionId: t.id, date: t.date, description: t.originalDescription, merchant: merchantOf(facts), amountMinor: t.amountMinor, status: t.status })
      }
    }
    return result
  }

  /**
   * Evaluate rules against transactions and (unless dryRun) write the results.
   *
   * Eligibility: uncategorised rows always; 'auto' rows when includeAuto; rows flagged by a
   * rule; 'reviewed' rows only with overwriteReviewed. Rows flagged manually are left alone.
   */
  function apply(input: ApplyInput): RuleApplyResult {
    const all = rules.list()
    const selected = input.ruleIds ? all.filter((r) => input.ruleIds!.includes(r.id)) : all
    const compiled = compileRules(selected)
    const scoped = transactionsInScope(input.scope)

    const result: RuleApplyResult = {
      dryRun: input.dryRun,
      examined: scoped.length,
      matched: 0,
      changed: 0,
      skippedReviewed: 0,
      conflicts: [],
      perRule: [],
      sample: []
    }
    const conflictCounts = new Map<string, { field: string; winnerRuleId: number; loserRuleId: number; count: number }>()
    const perRule = new Map<number, number>()
    const batchId = randomUUID()

    const run = () => {
      for (const t of scoped) {
        const evaluation = evaluate(compiled, factsOf(t))
        if (evaluation.matchedRuleIds.length === 0) continue

        // Split transactions are categorised by their parts, which rules never touch.
        const eligible =
          t.allocationCount === 0 &&
          (t.status === 'uncategorised' ||
          (t.status === 'auto' && input.includeAuto) ||
          (t.status === 'flagged' && t.categorisedByRuleId !== null) ||
            (t.status === 'reviewed' && input.overwriteReviewed))
        if (!eligible) {
          if (t.status === 'reviewed' || t.allocationCount > 0) result.skippedReviewed++
          continue
        }

        result.matched++
        for (const id of evaluation.matchedRuleIds) perRule.set(id, (perRule.get(id) ?? 0) + 1)
        for (const c of evaluation.conflicts) {
          const key = `${c.field}|${c.winnerRuleId}|${c.loserRuleId}`
          const entry = conflictCounts.get(key) ?? { ...c, count: 0 }
          entry.count++
          conflictCounts.set(key, entry)
        }

        const ch = evaluation.changes
        const fields: Record<string, unknown> = {}
        const changes: Record<string, [unknown, unknown]> = {}
        const set = (column: string, key: string, before: unknown, after: unknown) => {
          if (before !== after) {
            fields[column] = after
            changes[key] = [before, after]
          }
        }
        if (ch.categoryId !== undefined) set('category_id', 'categoryId', t.categoryId, ch.categoryId)
        if (ch.businessId !== undefined) set('business_id', 'businessId', t.businessId, ch.businessId)
        if (ch.allowableBp !== undefined) set('allowable_bp', 'allowableBp', t.allowableBp, ch.allowableBp)
        if (ch.treatment !== undefined) set('treatment', 'treatment', t.treatment, ch.treatment)
        if (ch.merchantName !== undefined && (t.merchantName ?? '').toLowerCase() !== ch.merchantName.toLowerCase()) {
          changes.merchant = [t.merchantName, ch.merchantName]
          if (!input.dryRun) {
            const merchantId = merchants.ensure(ch.merchantName)
            fields.merchant_id = merchantId
            merchants.addAlias(merchantId, t.counterparty || t.originalDescription, 'rule')
          }
        }

        const categorised = ch.categoryId !== undefined || (ch.treatment !== undefined && ch.treatment !== 'normal')
        const status = ch.flag ? 'flagged' : categorised ? 'auto' : t.status
        set('status', 'status', t.status, status)
        const attributed = evaluation.setBy.flag ?? evaluation.setBy.categoryId ?? evaluation.setBy.treatment
        if (attributed !== undefined) set('categorised_by_rule_id', 'categorisedByRuleId', t.categorisedByRuleId, attributed)

        if (Object.keys(changes).length === 0) continue
        result.changed++
        if (result.sample.length < SAMPLE_LIMIT) {
          const row: RuleApplyRow = { transactionId: t.id, date: t.date, description: t.originalDescription, amountMinor: t.amountMinor, ruleIds: evaluation.matchedRuleIds, changes }
          result.sample.push(row)
        }
        if (!input.dryRun) {
          transactions.updateFields(t.id, fields)
          audit.record({ entityType: 'transaction', entityId: t.id, action: 'rule_apply', source: 'rule', ruleId: attributed ?? evaluation.matchedRuleIds[0]!, changes, batchId })
        }
      }
      if (!input.dryRun) rules.recordMatches(perRule)
    }

    if (input.dryRun) run()
    else db.transaction(run)()

    result.conflicts = [...conflictCounts.values()].sort((a, b) => b.count - a.count)
    result.perRule = [...perRule].map(([ruleId, matched]) => ({ ruleId, matched })).sort((a, b) => b.matched - a.matched)
    return result
  }

  return {
    list: (): Rule[] => rules.list(),
    save: (draft: RuleDraft): Rule => save(draft),
    delete: (id: number): void => remove(id),
    reorder: (ids: number[]): void => reorder(ids),
    setEnabled(id: number, enabled: boolean): Rule {
      if (!rules.setEnabled(id, enabled)) throw notFound('Rule', id)
      audit.record({ entityType: 'rule', entityId: id, action: enabled ? 'enable' : 'disable' })
      return rules.get(id)!
    },
    preview,
    apply,
    /** Run all enabled rules on freshly imported transactions. Returns how many were categorised. */
    applyToNewTransactions(ids: number[]): number {
      if (ids.length === 0) return 0
      return apply({ scope: { ids }, includeAuto: true, overwriteReviewed: false, dryRun: false }).changed
    }
  }
}

export type RuleService = ReturnType<typeof createRuleService>
