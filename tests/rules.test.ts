import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { STARLING_PROFILE } from '@shared/importProfile'
import { ruleApplySchema, ruleSaveSchema, type RuleSaveInput } from '@shared/rules'
import { reviewApplySchema, reviewGroupsSchema, transactionQuerySchema } from '@shared/schemas'
import { makeContext } from './helpers'
import { STARLING_CSV, STARLING_CSV_OVERLAP } from './fixtures'

const dir = mkdtempSync(join(tmpdir(), 'r3n-rules-test-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

let ctx: ReturnType<typeof makeContext>
let accountId: number
const cat = (name: string) => ctx.repos.categories.list().find((c) => c.name === name)!.id
const q = (input: Record<string, unknown> = {}) => transactionQuerySchema.parse(input)
const tx = (search: string) => ctx.repos.transactions.query(q({ search })).rows
const saveRule = (input: RuleSaveInput) => ctx.services.rules.save(ruleSaveSchema.parse(input))
const apply = (input: Record<string, unknown> = {}) => ctx.services.rules.apply(ruleApplySchema.parse(input))

async function importText(name: string, text: string) {
  const path = join(dir, name)
  writeFileSync(path, text)
  const file = ctx.services.imports.registerFile(path)
  return ctx.services.imports.commit({ token: file.token, accountId, config: STARLING_PROFILE, profileId: 1, saveProfileAs: null })
}

beforeEach(async () => {
  ctx = makeContext()
  accountId = ctx.services.accounts.save({
    name: 'Bank', institution: null, accountType: 'current', currency: 'GBP', accountIdentifier: null,
    defaultBusinessId: 1, defaultImportProfileId: null, openingBalanceMinor: 0, openingBalanceDate: null, isActive: true, notes: null
  }).id
})

describe('applying rules', () => {
  beforeEach(async () => {
    await importText('a.csv', STARLING_CSV)
  })

  it('dry run reports changes without writing anything', () => {
    const r = saveRule({ name: 'Postage', conditions: [{ field: 'merchant', operator: 'equals', value: 'Royal Mail' }], actions: [{ action: 'set_category', value: String(cat('Postage')) }] })
    const res = apply({ dryRun: true })
    expect(res).toMatchObject({ examined: 6, matched: 1, changed: 1, dryRun: true })
    expect(res.sample[0]!.changes).toMatchObject({ categoryId: [null, cat('Postage')], status: ['uncategorised', 'auto'], categorisedByRuleId: [null, r.id] })
    expect(tx('Royal Mail')[0]!.status).toBe('uncategorised')
  })

  it('writes category, status and rule attribution, audits with the rule id and counts matches', () => {
    const r = saveRule({ name: 'Postage', conditions: [{ field: 'merchant', operator: 'equals', value: 'Royal Mail' }], actions: [{ action: 'set_category', value: String(cat('Postage')) }] })
    apply({ dryRun: false })
    expect(tx('Royal Mail')[0]).toMatchObject({ categoryId: cat('Postage'), status: 'auto', categorisedByRuleId: r.id })
    const audit = ctx.db.prepare(`SELECT source, rule_id FROM audit_log WHERE action = 'rule_apply'`).all()
    expect(audit).toEqual([{ source: 'rule', rule_id: r.id }])
    expect(ctx.repos.rules.get(r.id)).toMatchObject({ matchCount: 1 })
    expect(ctx.repos.rules.get(r.id)!.lastMatchedAt).toBeTruthy()
  })

  it('never silently overwrites manually reviewed transactions', () => {
    const t = tx('Royal Mail')[0]!
    ctx.services.transactions.update({ ids: [t.id], patch: { categoryId: cat('Office expenses') }, markReviewed: true })
    saveRule({ name: 'Postage', conditions: [{ field: 'merchant', operator: 'equals', value: 'Royal Mail' }], actions: [{ action: 'set_category', value: String(cat('Postage')) }] })

    const res = apply({ dryRun: false })
    expect(res).toMatchObject({ changed: 0, skippedReviewed: 1 })
    expect(ctx.repos.transactions.get(t.id)).toMatchObject({ categoryId: cat('Office expenses'), status: 'reviewed' })

    // Only with the explicit override
    apply({ dryRun: false, overwriteReviewed: true })
    expect(ctx.repos.transactions.get(t.id)).toMatchObject({ categoryId: cat('Postage'), status: 'auto' })
  })

  it('leaves manually flagged transactions alone but re-evaluates rule-flagged ones', () => {
    const [cafe1, cafe2] = tx('Corner Cafe')
    ctx.services.transactions.update({ ids: [cafe1!.id], patch: { status: 'flagged' }, markReviewed: true })
    const flagRule = saveRule({ name: 'Check cafes', priority: 1, conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner Cafe' }], actions: [{ action: 'flag_review', value: null }] })
    apply({ dryRun: false })
    expect(ctx.repos.transactions.get(cafe2!.id)).toMatchObject({ status: 'flagged', categorisedByRuleId: flagRule.id })

    ctx.services.rules.delete(flagRule.id)
    saveRule({ name: 'Cafes are personal', conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner Cafe' }], actions: [{ action: 'set_treatment', value: 'personal' }] })
    // Deleting a rule nulls its attribution, so rule-flagged rows become "manually flagged"; re-flag via rule ownership:
    ctx.db.prepare(`UPDATE transactions SET categorised_by_rule_id = (SELECT MAX(id) FROM rules) WHERE id = ?`).run(cafe2!.id)
    apply({ dryRun: false })
    expect(ctx.repos.transactions.get(cafe2!.id)).toMatchObject({ treatment: 'personal', status: 'auto' })
    expect(ctx.repos.transactions.get(cafe1!.id)).toMatchObject({ treatment: 'normal', status: 'flagged' })
  })

  it('can skip re-evaluating auto-categorised rows', () => {
    saveRule({ name: 'A', conditions: [{ field: 'merchant', operator: 'equals', value: 'Royal Mail' }], actions: [{ action: 'set_category', value: String(cat('Postage')) }] })
    apply({ dryRun: false })
    saveRule({ name: 'B', priority: 1, conditions: [{ field: 'merchant', operator: 'equals', value: 'Royal Mail' }], actions: [{ action: 'set_category', value: String(cat('Packaging')) }] })
    expect(apply({ dryRun: true, includeAuto: false }).changed).toBe(0)
    expect(apply({ dryRun: true, includeAuto: true }).changed).toBe(1)
  })

  it('reports conflicts between rules', () => {
    const specific = saveRule({ name: 'Specific', priority: 1, stopProcessing: false, conditions: [{ field: 'merchant', operator: 'equals', value: 'Royal Mail' }], actions: [{ action: 'set_category', value: String(cat('Postage')) }] })
    const generic = saveRule({ name: 'Generic', priority: 50, conditions: [{ field: 'direction', operator: 'equals', value: 'out' }], actions: [{ action: 'set_category', value: String(cat('Other expenses')) }] })
    const res = apply({ dryRun: true })
    expect(res.conflicts).toEqual([{ field: 'categoryId', winnerRuleId: specific.id, loserRuleId: generic.id, count: 1 }])
    expect(res.changed).toBe(5) // every money-out row
  })

  it('applies retrospectively to a scope only', () => {
    saveRule({ name: 'Out', conditions: [{ field: 'direction', operator: 'equals', value: 'out' }], actions: [{ action: 'set_category', value: String(cat('Other expenses')) }] })
    const res = apply({ dryRun: false, scope: { start: '2025-04-10', end: '2025-04-12' } })
    expect(res).toMatchObject({ examined: 2, changed: 2 })
    expect(tx('Savings Pot')[0]!.status).toBe('uncategorised')
  })

  it('normalises merchants and records aliases', () => {
    saveRule({ name: 'Host', conditions: [{ field: 'counterparty', operator: 'contains', value: 'web host' }], actions: [{ action: 'set_merchant', value: 'WebHost' }] })
    apply({ dryRun: false })
    expect(tx('HOSTING APR')[0]).toMatchObject({ merchantName: 'WebHost', status: 'uncategorised' }) // merchant only: not categorised
    expect(ctx.repos.merchants.resolveAlias('Web Host Ltd')).toBe(ctx.repos.merchants.ensure('webhost'))
  })

  it('previews an unsaved rule', () => {
    const preview = ctx.services.rules.preview(
      ruleSaveSchema.parse({ name: 'x', conditions: [{ field: 'abs_amount', operator: 'lt', value: '1000' }], actions: [{ action: 'flag_review' }] }),
      {}
    )
    expect(preview.matched).toBe(3) // 2 coffees + postage
    expect(preview.sample.map((s) => s.merchant).sort()).toEqual(['Corner Cafe', 'Corner Cafe', 'Royal Mail'])
  })
})

describe('rules on import', () => {
  it('categorises automatically after import and recognises known merchants by alias', async () => {
    saveRule({ name: 'Etsy', conditions: [{ field: 'merchant', operator: 'equals', value: 'Etsy' }, { field: 'direction', operator: 'equals', value: 'in' }], actions: [{ action: 'set_category', value: String(cat('Sales income')) }] })
    // "Etsy Payments" maps to merchant "Etsy" through an alias created earlier
    ctx.repos.merchants.addAlias(ctx.repos.merchants.ensure('Etsy'), 'Etsy Payments', 'manual')
    const res = await importText('a.csv', STARLING_CSV)
    expect(res.autoCategorisedCount).toBe(1)
    expect(tx('ETSY PAYOUT')[0]).toMatchObject({ merchantName: 'Etsy', categoryId: cat('Sales income'), status: 'auto' })
  })

  it('needs progressively less review: decisions from one import categorise the next', async () => {
    await importText('a.csv', STARLING_CSV)
    const groups = ctx.services.review.groups(reviewGroupsSchema.parse({}))
    expect(groups.map((g) => g.key)).toContain('Royal Mail')
    ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Royal Mail', categoryId: cat('Postage'), businessId: 1 }))
    ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Corner Cafe', categoryId: null, businessId: null, treatment: 'personal' }))
    ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Savings Pot', categoryId: null, businessId: null, treatment: 'transfer' }))

    const res = await importText('b.csv', STARLING_CSV_OVERLAP)
    expect(res.importedCount).toBe(2) // third coffee + paper supplies
    expect(res.autoCategorisedCount).toBe(1) // the coffee, as personal
    const remaining = ctx.services.review.groups(reviewGroupsSchema.parse({})).map((g) => g.key).sort()
    expect(remaining).toEqual(['Etsy Payments', 'Paper Supplies Co', 'Web Host Ltd'])
  })
})

describe('review queue', () => {
  beforeEach(async () => {
    await importText('a.csv', STARLING_CSV)
  })

  it('groups uncategorised transactions by merchant with totals', () => {
    const cafe = ctx.services.review.groups(reviewGroupsSchema.parse({})).find((g) => g.key === 'Corner Cafe')!
    expect(cafe).toMatchObject({ count: 2, outMinor: 900, inMinor: 0, firstDate: '2025-04-06', lastDate: '2025-04-06', suggestion: null })
  })

  it('applies a decision to the whole group, normalises the merchant and creates a rule', () => {
    const res = ctx.services.review.applyGroup(
      reviewApplySchema.parse({ merchantKey: 'Corner Cafe', merchantName: 'Corner Café', categoryId: null, businessId: null, treatment: 'personal', ruleDirection: 'out' })
    )
    expect(res.updated).toBe(2)
    expect(tx('CORNER CAFE').every((t) => t.status === 'reviewed' && t.treatment === 'personal' && t.merchantName === 'Corner Café')).toBe(true)
    const rule = ctx.repos.rules.get(res.ruleId!)!
    expect(rule.conditions.map((c) => [c.field, c.value])).toEqual([['merchant', 'Corner Café'], ['direction', 'out']])
    expect(rule.actions).toEqual([{ action: 'set_treatment', value: 'personal' }])
    expect(ctx.repos.merchants.resolveAlias('CORNER CAFE')).toBe(res.merchantId)
  })

  it('updates the existing rule instead of duplicating it', () => {
    const a = ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Royal Mail', categoryId: cat('Postage'), businessId: 1 }))
    ctx.services.transactions.update({ ids: tx('Royal Mail').map((t) => t.id), patch: { status: 'uncategorised' }, markReviewed: false })
    const b = ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Royal Mail', categoryId: cat('Packaging'), businessId: 1 }))
    expect(b.ruleId).toBe(a.ruleId)
    expect(ctx.repos.rules.list()).toHaveLength(1)
    expect(ctx.repos.rules.get(a.ruleId!)!.actions[0]).toEqual({ action: 'set_category', value: String(cat('Packaging')) })
  })

  it('suggests the previous decision for the same merchant', async () => {
    ctx.services.review.applyGroup(reviewApplySchema.parse({ merchantKey: 'Royal Mail', categoryId: cat('Postage'), businessId: 1, createRule: false }))
    await importText('b.csv', STARLING_CSV.replace('10/04/2025,Royal Mail,ROYAL MAIL', '11/04/2025,Royal Mail,ROYAL MAIL 2'))
    const g = ctx.services.review.groups(reviewGroupsSchema.parse({})).find((x) => x.key === 'Royal Mail')!
    expect(g.suggestion).toMatchObject({ categoryId: cat('Postage'), businessId: 1, treatment: 'normal', count: 1 })
  })

  it('requires a category or a non-business treatment', () => {
    expect(reviewApplySchema.safeParse({ merchantKey: 'X', categoryId: null, businessId: null }).success).toBe(false)
  })
})
