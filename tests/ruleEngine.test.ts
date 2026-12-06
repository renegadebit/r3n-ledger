import { describe, expect, it } from 'vitest'
import { ruleConditionSchema, ruleSaveSchema, describeConditions, type RuleCondition } from '@shared/rules'
import { compileRules, evaluate, type EngineRule, type TransactionFacts } from '../src/main/rules/engine'

const facts = (over: Partial<TransactionFacts> = {}): TransactionFacts => ({
  accountId: 1,
  amountMinor: -785,
  description: 'ROYAL MAIL  ONLINE',
  reference: 'RM12345GB',
  counterparty: 'Royal Mail',
  merchantName: null,
  transactionType: 'ONLINE PAYMENT',
  bankCategory: 'SHOPPING',
  ...over
})
const cond = (field: RuleCondition['field'], operator: RuleCondition['operator'], value: string, value2: string | null = null, caseSensitive = false): RuleCondition => ({
  field, operator, value, value2, caseSensitive
})
let nextId = 1
const rule = (over: Partial<EngineRule> & Pick<EngineRule, 'conditions' | 'actions'>): EngineRule => ({
  id: nextId++, priority: 100, matchMode: 'all', isEnabled: true, stopProcessing: false, ...over
})
const matches = (c: RuleCondition, f: TransactionFacts = facts()) =>
  evaluate(compileRules([rule({ conditions: [c], actions: [{ action: 'flag_review', value: null }] })]), f).matchedRuleIds.length === 1

describe('condition operators', () => {
  it.each([
    [cond('merchant', 'equals', 'royal mail'), true],
    [cond('merchant', 'equals', 'Royal Mail', null, true), true],
    [cond('merchant', 'equals', 'royal mail', null, true), false],
    [cond('merchant', 'not_equals', 'Etsy'), true],
    [cond('description', 'contains', 'mail online'), true], // whitespace collapsed
    [cond('description', 'not_contains', 'etsy'), true],
    [cond('description', 'starts_with', 'royal'), true],
    [cond('description', 'ends_with', 'online'), true],
    [cond('reference', 'regex', '^RM\\d+GB$'), true],
    [cond('reference', 'regex', '^rm\\d+gb$', null, true), false],
    [cond('counterparty', 'contains', 'mail'), true],
    [cond('type', 'equals', 'online payment'), true],
    [cond('bank_category', 'equals', 'shopping'), true],
    [cond('account', 'equals', '1'), true],
    [cond('account', 'not_equals', '1'), false],
    [cond('direction', 'equals', 'out'), true],
    [cond('direction', 'equals', 'in'), false],
    [cond('amount', 'equals', '-785'), true],
    [cond('amount', 'lt', '0'), true],
    [cond('abs_amount', 'gt', '700'), true],
    [cond('abs_amount', 'gte', '785'), true],
    [cond('abs_amount', 'lte', '784'), false],
    [cond('abs_amount', 'between', '500', '1000'), true],
    [cond('abs_amount', 'between', '786', '1000'), false]
  ])('%o → %s', (c, expected) => {
    expect(matches(c)).toBe(expected)
  })

  it('merchant falls back to counterparty, then description', () => {
    expect(matches(cond('merchant', 'equals', 'Royal Mail'), facts({ merchantName: null }))).toBe(true)
    expect(matches(cond('merchant', 'equals', 'Post Office'), facts({ merchantName: 'Post Office' }))).toBe(true)
    expect(matches(cond('merchant', 'starts_with', 'royal mail'), facts({ counterparty: null }))).toBe(true)
  })

  it('treats missing optional fields as empty text', () => {
    expect(matches(cond('reference', 'equals', 'x'), facts({ reference: null }))).toBe(false)
    expect(matches(cond('reference', 'not_contains', 'x'), facts({ reference: null }))).toBe(true)
  })
})

describe('rule evaluation', () => {
  it('combines conditions with AND / OR', () => {
    const conditions = [cond('merchant', 'equals', 'Royal Mail'), cond('direction', 'equals', 'in')]
    const all = rule({ conditions, actions: [{ action: 'set_category', value: '1' }] })
    const any = rule({ conditions, matchMode: 'any', actions: [{ action: 'set_category', value: '1' }] })
    expect(evaluate(compileRules([all]), facts()).matchedRuleIds).toEqual([])
    expect(evaluate(compileRules([any]), facts()).matchedRuleIds).toEqual([any.id])
  })

  it('applies rules in priority order; the first rule to set a field wins and conflicts are reported', () => {
    const generic = rule({ priority: 200, conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_category', value: '99' }, { action: 'set_business', value: '1' }] })
    const specific = rule({ priority: 10, conditions: [cond('merchant', 'equals', 'Royal Mail')], actions: [{ action: 'set_category', value: '7' }] })
    const e = evaluate(compileRules([generic, specific]), facts())
    expect(e.matchedRuleIds).toEqual([specific.id, generic.id])
    expect(e.changes).toEqual({ categoryId: 7, businessId: 1 })
    expect(e.setBy).toEqual({ categoryId: specific.id, businessId: generic.id })
    expect(e.conflicts).toEqual([{ field: 'categoryId', winnerRuleId: specific.id, loserRuleId: generic.id }])
  })

  it('breaks priority ties by rule id', () => {
    const a = rule({ conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_category', value: '1' }] })
    const b = rule({ conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_category', value: '2' }] })
    expect(evaluate(compileRules([b, a]), facts()).changes.categoryId).toBe(1)
  })

  it('agreeing rules are not conflicts', () => {
    const a = rule({ priority: 1, conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_category', value: '5' }] })
    const b = rule({ priority: 2, conditions: [cond('merchant', 'contains', 'mail')], actions: [{ action: 'set_category', value: '5' }] })
    expect(evaluate(compileRules([a, b]), facts()).conflicts).toEqual([])
  })

  it('stop processing ends evaluation', () => {
    const first = rule({ priority: 1, stopProcessing: true, conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_treatment', value: 'personal' }] })
    const second = rule({ priority: 2, conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_category', value: '5' }] })
    const e = evaluate(compileRules([first, second]), facts())
    expect(e.matchedRuleIds).toEqual([first.id])
    expect(e.changes).toEqual({ treatment: 'personal' })
  })

  it('ignores disabled rules', () => {
    const off = rule({ isEnabled: false, conditions: [cond('direction', 'equals', 'out')], actions: [{ action: 'set_category', value: '1' }] })
    expect(evaluate(compileRules([off]), facts()).matchedRuleIds).toEqual([])
  })

  it('later rules see a merchant name normalised by an earlier rule', () => {
    const normalise = rule({ priority: 1, conditions: [cond('description', 'starts_with', 'royal mail')], actions: [{ action: 'set_merchant', value: 'Royal Mail Group' }] })
    const categorise = rule({ priority: 2, conditions: [cond('merchant', 'equals', 'Royal Mail Group')], actions: [{ action: 'set_category', value: '3' }] })
    expect(evaluate(compileRules([normalise, categorise]), facts()).changes).toEqual({ merchantName: 'Royal Mail Group', categoryId: 3 })
  })

  it('maps every action type', () => {
    const r = rule({
      conditions: [cond('direction', 'equals', 'out')],
      actions: [
        { action: 'set_category', value: '4' },
        { action: 'set_business', value: '2' },
        { action: 'set_merchant', value: ' Post ' },
        { action: 'set_allowable', value: '5000' },
        { action: 'set_treatment', value: 'excluded' },
        { action: 'flag_review', value: null }
      ]
    })
    expect(evaluate(compileRules([r]), facts()).changes).toEqual({ categoryId: 4, businessId: 2, merchantName: 'Post', allowableBp: 5000, treatment: 'excluded', flag: true })
  })
})

describe('rule validation', () => {
  it('rejects operators that do not suit the field', () => {
    expect(ruleConditionSchema.safeParse(cond('amount', 'contains', '5')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('merchant', 'gt', '5')).success).toBe(false)
  })
  it('validates amounts, ranges, regex, direction and account values', () => {
    expect(ruleConditionSchema.safeParse(cond('amount', 'equals', '12.50')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('abs_amount', 'between', '100')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('abs_amount', 'between', '500', '100')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('description', 'regex', '([')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('direction', 'equals', 'sideways')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('account', 'equals', 'abc')).success).toBe(false)
    expect(ruleConditionSchema.safeParse(cond('description', 'contains', '  ')).success).toBe(false)
  })
  it('requires conditions and actions and forbids duplicate actions', () => {
    const base = { name: 'R', conditions: [cond('merchant', 'equals', 'x')], actions: [{ action: 'set_category' as const, value: '1' }] }
    expect(ruleSaveSchema.safeParse(base).success).toBe(true)
    expect(ruleSaveSchema.safeParse({ ...base, conditions: [] }).success).toBe(false)
    expect(ruleSaveSchema.safeParse({ ...base, actions: [] }).success).toBe(false)
    expect(ruleSaveSchema.safeParse({ ...base, actions: [...base.actions, { action: 'set_category', value: '2' }] }).success).toBe(false)
    expect(ruleSaveSchema.safeParse({ ...base, actions: [{ action: 'set_allowable', value: '10001' }] }).success).toBe(false)
    expect(ruleSaveSchema.safeParse({ ...base, actions: [{ action: 'set_treatment', value: 'bogus' }] }).success).toBe(false)
  })
  it('describes rules in plain English', () => {
    expect(
      describeConditions(
        { matchMode: 'all', conditions: [cond('merchant', 'equals', 'Royal Mail'), cond('abs_amount', 'lte', '1000')] },
        { money: (m) => `£${(m / 100).toFixed(2)}` }
      )
    ).toBe('Merchant equals "Royal Mail" and Amount (size) at most £10.00')
  })
})
