/**
 * Categorisation rule definitions shared by the main process (engine, validation)
 * and the renderer (editor). Values are stored as text: amounts as integer minor
 * units, ids as decimal strings, percentages as basis points.
 */
import { z } from 'zod'
import { TREATMENTS, type Treatment } from './domain'

export const RULE_FIELDS = [
  'merchant',
  'description',
  'reference',
  'counterparty',
  'type',
  'bank_category',
  'account',
  'direction',
  'amount',
  'abs_amount'
] as const
export type RuleField = (typeof RULE_FIELDS)[number]

export const RULE_FIELD_LABELS: Record<RuleField, string> = {
  merchant: 'Merchant',
  description: 'Description',
  reference: 'Reference',
  counterparty: 'Counterparty',
  type: 'Transaction type',
  bank_category: 'Bank category',
  account: 'Bank account',
  direction: 'Direction',
  amount: 'Amount (signed)',
  abs_amount: 'Amount (size)'
}

export type FieldKind = 'text' | 'number' | 'account' | 'direction'
export const FIELD_KIND: Record<RuleField, FieldKind> = {
  merchant: 'text',
  description: 'text',
  reference: 'text',
  counterparty: 'text',
  type: 'text',
  bank_category: 'text',
  account: 'account',
  direction: 'direction',
  amount: 'number',
  abs_amount: 'number'
}

export const RULE_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'regex',
  'gt',
  'gte',
  'lt',
  'lte',
  'between'
] as const
export type RuleOperator = (typeof RULE_OPERATORS)[number]

export const OPERATOR_LABELS: Record<RuleOperator, string> = {
  equals: 'equals',
  not_equals: 'does not equal',
  contains: 'contains',
  not_contains: 'does not contain',
  starts_with: 'starts with',
  ends_with: 'ends with',
  regex: 'matches regex',
  gt: 'greater than',
  gte: 'at least',
  lt: 'less than',
  lte: 'at most',
  between: 'between'
}

export const OPERATORS_FOR_KIND: Record<FieldKind, readonly RuleOperator[]> = {
  text: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with', 'regex'],
  number: ['equals', 'not_equals', 'gt', 'gte', 'lt', 'lte', 'between'],
  account: ['equals', 'not_equals'],
  direction: ['equals']
}

export const RULE_ACTIONS = ['set_category', 'set_business', 'set_merchant', 'set_allowable', 'set_treatment', 'flag_review'] as const
export type RuleActionType = (typeof RULE_ACTIONS)[number]

export const ACTION_LABELS: Record<RuleActionType, string> = {
  set_category: 'Set category',
  set_business: 'Set business',
  set_merchant: 'Set merchant name',
  set_allowable: 'Set allowable %',
  set_treatment: 'Set treatment',
  flag_review: 'Flag for manual review'
}

export interface RuleCondition {
  field: RuleField
  operator: RuleOperator
  value: string
  value2: string | null
  caseSensitive: boolean
}

export interface RuleAction {
  action: RuleActionType
  value: string | null
}

export interface Rule {
  id: number
  name: string
  description: string | null
  priority: number
  matchMode: 'all' | 'any'
  isEnabled: boolean
  stopProcessing: boolean
  matchCount: number
  lastMatchedAt: string | null
  conditions: RuleCondition[]
  actions: RuleAction[]
  createdAt: string
  updatedAt: string
}

const intString = z.string().trim().regex(/^-?\d+$/, 'Expected a whole number of pennies')

export const ruleConditionSchema = z
  .object({
    field: z.enum(RULE_FIELDS),
    operator: z.enum(RULE_OPERATORS),
    value: z.string().max(500),
    value2: z.string().max(500).nullish().transform((v) => v ?? null),
    caseSensitive: z.boolean().default(false)
  })
  .strict()
  .superRefine((c, ctx) => {
    const kind = FIELD_KIND[c.field]
    if (!OPERATORS_FOR_KIND[kind].includes(c.operator)) {
      ctx.addIssue({ code: 'custom', message: `"${OPERATOR_LABELS[c.operator]}" cannot be used with ${RULE_FIELD_LABELS[c.field]}` })
      return
    }
    if (kind === 'number') {
      if (!intString.safeParse(c.value).success) ctx.addIssue({ code: 'custom', message: 'Amount must be a number' })
      if (c.operator === 'between') {
        if (!c.value2 || !intString.safeParse(c.value2).success) ctx.addIssue({ code: 'custom', message: '"Between" needs two amounts' })
        else if (Number(c.value2) < Number(c.value)) ctx.addIssue({ code: 'custom', message: '"Between" upper amount is below the lower amount' })
      }
    } else if (kind === 'direction') {
      if (c.value !== 'in' && c.value !== 'out') ctx.addIssue({ code: 'custom', message: 'Direction must be money in or money out' })
    } else if (kind === 'account') {
      if (!/^\d+$/.test(c.value)) ctx.addIssue({ code: 'custom', message: 'Choose an account' })
    } else {
      if (c.value.trim() === '') ctx.addIssue({ code: 'custom', message: `${RULE_FIELD_LABELS[c.field]} condition needs a value` })
      if (c.operator === 'regex') {
        try {
          new RegExp(c.value)
        } catch (err) {
          ctx.addIssue({ code: 'custom', message: `Invalid regular expression: ${(err as Error).message}` })
        }
      }
    }
  })

export const ruleActionSchema = z
  .object({ action: z.enum(RULE_ACTIONS), value: z.string().max(200).nullish().transform((v) => v ?? null) })
  .strict()
  .superRefine((a, ctx) => {
    const v = a.value ?? ''
    switch (a.action) {
      case 'set_category':
      case 'set_business':
        if (!/^\d+$/.test(v)) ctx.addIssue({ code: 'custom', message: `${ACTION_LABELS[a.action]}: choose a value` })
        break
      case 'set_merchant':
        if (!v.trim()) ctx.addIssue({ code: 'custom', message: 'Merchant name is required' })
        break
      case 'set_allowable':
        if (!/^\d+$/.test(v) || Number(v) > 10_000) ctx.addIssue({ code: 'custom', message: 'Allowable % must be between 0 and 100' })
        break
      case 'set_treatment':
        if (!(TREATMENTS as readonly string[]).includes(v)) ctx.addIssue({ code: 'custom', message: 'Choose a treatment' })
        break
      case 'flag_review':
        break
    }
  })

export const ruleSaveSchema = z
  .object({
    id: z.number().int().positive().optional(),
    name: z.string().trim().min(1, 'Name is required').max(200),
    description: z.string().trim().max(1000).nullish().transform((v) => v || null),
    priority: z.number().int().min(0).max(1_000_000).default(100),
    matchMode: z.enum(['all', 'any']).default('all'),
    isEnabled: z.boolean().default(true),
    stopProcessing: z.boolean().default(true),
    conditions: z.array(ruleConditionSchema).min(1, 'Add at least one condition').max(20),
    actions: z.array(ruleActionSchema).min(1, 'Add at least one action').max(10)
  })
  .strict()
  .superRefine((r, ctx) => {
    const seen = new Set<string>()
    for (const a of r.actions) {
      if (seen.has(a.action)) ctx.addIssue({ code: 'custom', message: `"${ACTION_LABELS[a.action]}" appears twice` })
      seen.add(a.action)
    }
  })

export type RuleSaveInput = z.input<typeof ruleSaveSchema>
export type RuleDraft = z.output<typeof ruleSaveSchema>

/** Scope for applying or previewing rules. Empty scope = every transaction. */
export const ruleScopeSchema = z
  .object({
    ids: z.array(z.number().int().positive()).max(100_000).optional(),
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    accountId: z.number().int().positive().optional()
  })
  .strict()
export type RuleScope = z.infer<typeof ruleScopeSchema>

export const ruleApplySchema = z
  .object({
    scope: ruleScopeSchema.default({}),
    /** Limit to these rules (default: all enabled rules). */
    ruleIds: z.array(z.number().int().positive()).optional(),
    /** Re-evaluate transactions previously categorised by rules (status 'auto'). */
    includeAuto: z.boolean().default(true),
    /** Explicit opt-in to change manually reviewed transactions. */
    overwriteReviewed: z.boolean().default(false),
    dryRun: z.boolean().default(true)
  })
  .strict()

export const rulePreviewSchema = z.object({ rule: ruleSaveSchema, scope: ruleScopeSchema.default({}) }).strict()

/** Field-level outcome of rule evaluation for one transaction. */
export interface ProposedChanges {
  categoryId?: number
  businessId?: number
  merchantName?: string
  allowableBp?: number
  treatment?: Treatment
  flag?: true
}

export interface RuleConflict {
  field: keyof ProposedChanges
  winnerRuleId: number
  loserRuleId: number
}

export interface RuleApplyRow {
  transactionId: number
  date: string
  description: string
  amountMinor: number
  ruleIds: number[]
  changes: Record<string, [unknown, unknown]>
}

export interface RuleApplyResult {
  dryRun: boolean
  examined: number
  matched: number
  changed: number
  skippedReviewed: number
  conflicts: { field: string; winnerRuleId: number; loserRuleId: number; count: number }[]
  perRule: { ruleId: number; matched: number }[]
  sample: RuleApplyRow[]
}

export interface RulePreviewResult {
  matched: number
  matchedReviewed: number
  sample: { transactionId: number; date: string; description: string; merchant: string; amountMinor: number; status: string }[]
}

/** Plain-English summary, e.g. 'Merchant equals "Royal Mail" and Amount at most £10.00'. */
export function describeConditions(
  rule: Pick<Rule, 'conditions' | 'matchMode'>,
  lookups: { account?: (id: number) => string; money?: (minor: number) => string } = {}
): string {
  const money = lookups.money ?? ((m: number) => (m / 100).toFixed(2))
  return rule.conditions
    .map((c) => {
      const label = RULE_FIELD_LABELS[c.field]
      const kind = FIELD_KIND[c.field]
      let value: string
      if (kind === 'number') value = c.operator === 'between' ? `${money(Number(c.value))} and ${money(Number(c.value2))}` : money(Number(c.value))
      else if (kind === 'direction') value = c.value === 'in' ? 'money in' : 'money out'
      else if (kind === 'account') value = lookups.account?.(Number(c.value)) ?? `#${c.value}`
      else value = `"${c.value}"`
      return `${label} ${OPERATOR_LABELS[c.operator]} ${value}`
    })
    .join(rule.matchMode === 'all' ? ' and ' : ' or ')
}
