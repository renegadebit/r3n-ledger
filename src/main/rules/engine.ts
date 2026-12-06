/**
 * The categorisation rule engine. Pure functions only: no database access, so it
 * can be tested exhaustively and reused for previews.
 *
 * Semantics:
 * - Rules are evaluated in ascending priority (then id).
 * - For each field, the first matching rule that sets it wins. A later matching rule
 *   that would set a different value is recorded as a conflict and ignored.
 * - A matching rule with stopProcessing ends evaluation for that transaction.
 * - set_merchant takes effect immediately for later rules in the same pass, so a rule
 *   can normalise a merchant name and a lower-priority rule can categorise by it.
 */
import type { Treatment } from '@shared/domain'
import type { ProposedChanges, RuleConflict, RuleCondition, RuleAction } from '@shared/rules'

/** The facts a rule can test. */
export interface TransactionFacts {
  accountId: number
  amountMinor: number
  description: string
  reference: string | null
  counterparty: string | null
  merchantName: string | null
  transactionType: string | null
  bankCategory: string | null
}

export interface EngineRule {
  id: number
  priority: number
  matchMode: 'all' | 'any'
  isEnabled: boolean
  stopProcessing: boolean
  conditions: RuleCondition[]
  actions: RuleAction[]
}

type Predicate = (facts: TransactionFacts, merchant: string) => boolean

export interface CompiledRule {
  rule: EngineRule
  test: (facts: TransactionFacts, merchant: string) => boolean
}

/** What the "merchant" field means: normalised name, else counterparty, else description. */
export function merchantOf(f: Pick<TransactionFacts, 'merchantName' | 'counterparty' | 'description'>): string {
  return f.merchantName || f.counterparty || f.description
}

function textOf(field: RuleCondition['field'], f: TransactionFacts, merchant: string): string {
  switch (field) {
    case 'merchant':
      return merchant
    case 'description':
      return f.description
    case 'reference':
      return f.reference ?? ''
    case 'counterparty':
      return f.counterparty ?? ''
    case 'type':
      return f.transactionType ?? ''
    case 'bank_category':
      return f.bankCategory ?? ''
    default:
      return ''
  }
}

/** Collapse runs of whitespace so "ROYAL  MAIL" matches "Royal Mail". */
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

function compileCondition(c: RuleCondition): Predicate {
  switch (c.field) {
    case 'amount':
    case 'abs_amount': {
      const a = Number(c.value)
      const b = c.value2 === null ? NaN : Number(c.value2)
      const pick = c.field === 'amount' ? (f: TransactionFacts) => f.amountMinor : (f: TransactionFacts) => Math.abs(f.amountMinor)
      switch (c.operator) {
        case 'equals': return (f) => pick(f) === a
        case 'not_equals': return (f) => pick(f) !== a
        case 'gt': return (f) => pick(f) > a
        case 'gte': return (f) => pick(f) >= a
        case 'lt': return (f) => pick(f) < a
        case 'lte': return (f) => pick(f) <= a
        case 'between': return (f) => pick(f) >= a && pick(f) <= b
        default: return () => false
      }
    }
    case 'direction':
      return c.value === 'in' ? (f) => f.amountMinor > 0 : (f) => f.amountMinor < 0
    case 'account': {
      const id = Number(c.value)
      return c.operator === 'not_equals' ? (f) => f.accountId !== id : (f) => f.accountId === id
    }
    default: {
      const norm = (s: string) => (c.caseSensitive ? squash(s) : squash(s).toLowerCase())
      const v = norm(c.value)
      const get = (f: TransactionFacts, m: string) => norm(textOf(c.field, f, m))
      switch (c.operator) {
        case 'equals': return (f, m) => get(f, m) === v
        case 'not_equals': return (f, m) => get(f, m) !== v
        case 'contains': return (f, m) => get(f, m).includes(v)
        case 'not_contains': return (f, m) => !get(f, m).includes(v)
        case 'starts_with': return (f, m) => get(f, m).startsWith(v)
        case 'ends_with': return (f, m) => get(f, m).endsWith(v)
        case 'regex': {
          let re: RegExp
          try {
            re = new RegExp(c.value, c.caseSensitive ? '' : 'i')
          } catch {
            return () => false
          }
          return (f, m) => re.test(textOf(c.field, f, m))
        }
        default: return () => false
      }
    }
  }
}

export function compileRule(rule: EngineRule): CompiledRule {
  const predicates = rule.conditions.map(compileCondition)
  const test =
    predicates.length === 0
      ? () => false
      : rule.matchMode === 'all'
        ? (f: TransactionFacts, m: string) => predicates.every((p) => p(f, m))
        : (f: TransactionFacts, m: string) => predicates.some((p) => p(f, m))
  return { rule, test }
}

/** Compile enabled rules in evaluation order. */
export function compileRules(rules: EngineRule[]): CompiledRule[] {
  return rules
    .filter((r) => r.isEnabled)
    .sort((a, b) => a.priority - b.priority || a.id - b.id)
    .map(compileRule)
}

export interface Evaluation {
  matchedRuleIds: number[]
  changes: ProposedChanges
  /** Which rule set each field. */
  setBy: Partial<Record<keyof ProposedChanges, number>>
  conflicts: RuleConflict[]
}

function actionToChange(a: RuleAction): [keyof ProposedChanges, ProposedChanges[keyof ProposedChanges]] | null {
  switch (a.action) {
    case 'set_category': return ['categoryId', Number(a.value)]
    case 'set_business': return ['businessId', Number(a.value)]
    case 'set_merchant': return ['merchantName', (a.value ?? '').trim()]
    case 'set_allowable': return ['allowableBp', Number(a.value)]
    case 'set_treatment': return ['treatment', a.value as Treatment]
    case 'flag_review': return ['flag', true]
    default: return null
  }
}

export function evaluate(compiled: CompiledRule[], facts: TransactionFacts): Evaluation {
  const result: Evaluation = { matchedRuleIds: [], changes: {}, setBy: {}, conflicts: [] }
  let merchant = merchantOf(facts)
  for (const { rule, test } of compiled) {
    if (!test(facts, merchant)) continue
    result.matchedRuleIds.push(rule.id)
    for (const action of rule.actions) {
      const change = actionToChange(action)
      if (!change) continue
      const [field, value] = change
      const existing = result.setBy[field]
      if (existing !== undefined) {
        if (result.changes[field] !== value) result.conflicts.push({ field, winnerRuleId: existing, loserRuleId: rule.id })
        continue
      }
      ;(result.changes as Record<string, unknown>)[field] = value
      result.setBy[field] = rule.id
      if (field === 'merchantName') merchant = value as string
    }
    if (rule.stopProcessing) break
  }
  return result
}
