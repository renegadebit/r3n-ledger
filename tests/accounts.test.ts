import { beforeEach, describe, expect, it } from 'vitest'
import {
  adjustmentSaveSchema,
  allocationsSetSchema,
  categorySaveSchema,
  feeGrossUpSchema,
  profitQuerySchema,
  refundLinkSchema,
  type LedgerLine
} from '@shared/accounts'
import { transactionQuerySchema } from '@shared/schemas'
import { ruleApplySchema, ruleSaveSchema } from '@shared/rules'
import { calculateProfit, effectiveSaCategory } from '../src/main/accounts/profit'
import { makeContext } from './helpers'

let ctx: ReturnType<typeof makeContext>
const YEAR = { start: '2025-04-06', end: '2026-04-05' }
const profit = (businessId: number | null = null) => ctx.services.profit.profit(profitQuerySchema.parse({ ...YEAR, businessId }))
const cat = (name: string) => ctx.repos.categories.list().find((c) => c.name === name)!.id

let nextRef = 0
function tx(amountMinor: number, fields: Partial<{ date: string; category: string; treatment: string; allowableBp: number; businessId: number; desc: string; counterparty: string }> = {}) {
  const r = ctx.db
    .prepare(
      `INSERT INTO transactions (account_id, date, amount_minor, original_description, counterparty, reference, category_id, business_id, allowable_bp, treatment, status)
       VALUES (1, @date, @amount, @desc, @cp, @ref, @category, @business, @bp, @treatment, @status)`
    )
    .run({
      date: fields.date ?? '2025-06-01',
      amount: amountMinor,
      desc: fields.desc ?? `Transaction ${nextRef}`,
      cp: fields.counterparty ?? null,
      ref: `R${nextRef++}`,
      category: fields.category ? cat(fields.category) : null,
      business: fields.businessId ?? 1,
      bp: fields.allowableBp ?? null,
      treatment: fields.treatment ?? 'normal',
      status: fields.category ? 'reviewed' : 'uncategorised'
    })
  return Number(r.lastInsertRowid)
}

beforeEach(() => {
  ctx = makeContext()
  ctx.db.prepare(`INSERT INTO accounts (name) VALUES ('Bank')`).run()
})

// ---------------------------------------------------------------- calculation

describe('cash-basis profit', () => {
  it('totals income, expenses and net profit; refunds reduce the category they refund', () => {
    tx(50_000, { category: 'Sales income' })
    tx(-12_000, { category: 'Stock purchases' })
    tx(2_000, { category: 'Stock purchases' }) // supplier refund
    tx(-1_000, { category: 'Sales income' }) // refund to a customer
    const p = profit()
    expect(p.incomeMinor).toBe(49_000)
    expect(p.expensesMinor).toBe(10_000)
    expect(p.allowableExpensesMinor).toBe(10_000)
    expect(p.netProfitMinor).toBe(39_000)
    expect(p.expensesByCategory[0]).toMatchObject({ name: 'Stock purchases', totalMinor: 10_000, count: 2 })
  })

  it('applies allowable percentages: category default, per-transaction override, per-line rounding', () => {
    tx(-10_000, { category: 'Entertainment' }) // 0% default
    tx(-333, { category: 'Software subscriptions', allowableBp: 5_000 }) // 166.5 → 167 (half away from zero)
    tx(-333, { category: 'Software subscriptions', allowableBp: 5_000 })
    const p = profit()
    expect(p.expensesMinor).toBe(10_666)
    expect(p.allowableExpensesMinor).toBe(334)
    expect(p.disallowableExpensesMinor).toBe(10_332)
    expect(p.netProfitMinor).toBe(-334)
    expect(p.accountingProfitMinor).toBe(-10_666)
    const ent = p.expensesByCategory.find((c) => c.name === 'Entertainment')!
    expect(ent).toMatchObject({ allowableMinor: 0, disallowableMinor: 10_000 })
  })

  it('keeps personal, transfers, excluded, non-business and uncategorised out of profit', () => {
    tx(10_000, { category: 'Sales income' })
    tx(-2_000, { category: 'Stock purchases', treatment: 'personal' })
    tx(-50_000, { treatment: 'transfer' })
    tx(-300, { treatment: 'excluded' })
    tx(-4_000, { category: 'Drawings' })
    tx(-700) // uncategorised
    const p = profit()
    expect(p.netProfitMinor).toBe(10_000)
    expect(p.excluded.personal).toEqual({ count: 1, inMinor: 0, outMinor: 2_000 })
    expect(p.excluded.transfer.outMinor).toBe(50_000)
    expect(p.excluded.excluded.outMinor).toBe(300)
    expect(p.nonBusiness).toEqual({ count: 1, inMinor: 0, outMinor: 4_000 })
    expect(p.uncategorised).toEqual({ count: 1, inMinor: 0, outMinor: 700 })
  })

  it('uses only the selected date range (tax years are inclusive)', () => {
    tx(100, { category: 'Sales income', date: '2025-04-05' })
    tx(200, { category: 'Sales income', date: '2025-04-06' })
    tx(400, { category: 'Sales income', date: '2026-04-05' })
    tx(800, { category: 'Sales income', date: '2026-04-06' })
    expect(profit().incomeMinor).toBe(600)
    const custom = ctx.services.profit.profit(profitQuerySchema.parse({ start: '2025-04-01', end: '2025-04-30', businessId: null }))
    expect(custom.incomeMinor).toBe(300)
  })

  it('reports by Self Assessment line, inheriting a parent mapping and flagging unmapped categories', () => {
    tx(1_000, { category: 'Sales income' })
    tx(-500, { category: 'Postage' })
    tx(-200, { category: 'Hosting' })
    tx(-50, { category: 'Operating expenses' }) // parent with no mapping
    const p = profit()
    const office = p.bySaLine.find((s) => s.code === 'office_costs')!
    expect(office.totalMinor).toBe(700)
    expect(p.bySaLine[0]!.code).toBe('turnover')
    expect(p.bySaLine.at(-1)).toMatchObject({ code: null, section: 'expense', totalMinor: 50 })

    const categories = ctx.repos.categories.list()
    const byId = new Map(categories.map((c) => [c.id, c]))
    const child = ctx.services.categories.save(categorySaveSchema.parse({ parentId: cat('Postage'), name: 'Courier', kind: 'expense' }))
    expect(effectiveSaCategory(child.id, new Map([...byId, [child.id, child]]))).toBe('office_costs')
  })

  it('splits profit by business and by month', () => {
    ctx.db.prepare(`INSERT INTO businesses (name) VALUES ('Prints')`).run()
    tx(1_000, { category: 'Sales income', businessId: 1, date: '2025-05-10' })
    tx(3_000, { category: 'Sales income', businessId: 2, date: '2025-06-10' })
    tx(-500, { category: 'Stock purchases', businessId: 2, date: '2025-06-11' })
    const all = profit()
    expect(all.byBusiness.map((b) => [b.businessId, b.netProfitMinor])).toEqual([[1, 1_000], [2, 2_500]])
    expect(all.byMonth.map((m) => [m.month, m.netProfitMinor])).toEqual([['2025-05', 1_000], ['2025-06', 2_500]])
    expect(profit(2).netProfitMinor).toBe(2_500)
  })

  it('is a pure function of its lines', () => {
    const categories = ctx.repos.categories.list()
    const line = (amountMinor: number, categoryId: number | null, extra: Partial<LedgerLine> = {}): LedgerLine => ({
      source: 'adjustment', sourceId: 1, transactionId: null, date: '2025-07-01', amountMinor, categoryId, businessId: null, allowableBp: null, treatment: 'normal',
      accountId: null, description: 'Line', merchant: null, notes: null, ...extra
    })
    const p = calculateProfit([line(500, cat('Sales income')), line(-100, cat('Postage')), line(-100, 99_999)], categories, { ...YEAR, businessId: null })
    expect(p.netProfitMinor).toBe(400)
    expect(p.uncategorised.count).toBe(1) // unknown category id
    expect(p.lineCounts.adjustment).toBe(3)
  })
})

// ---------------------------------------------------------------- splits

describe('splits', () => {
  const split = (transactionId: number, allocations: unknown[]) =>
    ctx.services.splits.setAllocations(allocationsSetSchema.parse({ transactionId, allocations }))

  it('replaces the transaction in the accounts with its parts', () => {
    const id = tx(-10_000, { category: 'Stock purchases' })
    split(id, [
      { amountMinor: -6_000, categoryId: cat('Software subscriptions'), businessId: 1 },
      { amountMinor: -4_000, treatment: 'personal' }
    ])
    const p = profit()
    expect(p.expensesMinor).toBe(6_000)
    expect(p.expensesByCategory.map((c) => c.name)).toEqual(['Software subscriptions'])
    expect(p.excluded.personal.outMinor).toBe(4_000)
    expect(p.lineCounts).toMatchObject({ transaction: 0, allocation: 2 })
    const t = ctx.repos.transactions.get(id)!
    expect(t.allocationCount).toBe(2)
    expect(t.status).toBe('reviewed')
  })

  it('requires parts that add up, share the sign and have categories for business use', () => {
    const id = tx(-10_000)
    expect(() => split(id, [{ amountMinor: -6_000, categoryId: cat('Postage') }, { amountMinor: -3_000, treatment: 'personal' }])).toThrow(/add up.*£10\.00 unallocated/)
    expect(() => split(id, [{ amountMinor: -11_000, categoryId: cat('Postage') }, { amountMinor: 1_000, treatment: 'personal' }])).toThrow(/money out/)
    expect(() => split(id, [{ amountMinor: -10_000, categoryId: cat('Postage') }])).toThrow(/at least two/)
    expect(() => split(id, [{ amountMinor: -5_000 }, { amountMinor: -5_000, treatment: 'personal' }])).toThrow(/need a category/)
  })

  it('can be removed, restoring the transaction’s own categorisation', () => {
    const id = tx(-1_000, { category: 'Postage' })
    split(id, [{ amountMinor: -600, categoryId: cat('Postage') }, { amountMinor: -400, treatment: 'personal' }])
    expect(profit().expensesMinor).toBe(600)
    split(id, [])
    expect(profit().expensesMinor).toBe(1_000)
    const history = ctx.repos.transactions.history(id).map((h) => h.action)
    expect(history).toEqual(['unsplit', 'split'])
  })

  it('is protected from bulk edits and rules', () => {
    const id = tx(-1_000, { desc: 'PHONE BILL' })
    const other = tx(-500, { desc: 'PHONE BILL' })
    split(id, [{ amountMinor: -600, categoryId: cat('Office expenses') }, { amountMinor: -400, treatment: 'personal' }])
    ctx.db.prepare(`UPDATE transactions SET status = 'uncategorised' WHERE id = ?`).run(id) // even if status were reset

    const res = ctx.services.transactions.update({ ids: [id, other], patch: { categoryId: cat('Postage'), notes: 'bulk' }, markReviewed: true })
    expect(res).toEqual({ updated: 2, skippedSplit: 1 })
    expect(ctx.repos.transactions.get(id)!.categoryId).toBeNull()
    expect(ctx.repos.transactions.get(id)!.notes).toBe('bulk')

    ctx.services.rules.save(ruleSaveSchema.parse({ name: 'Phone', conditions: [{ field: 'description', operator: 'contains', value: 'phone' }], actions: [{ action: 'set_category', value: String(cat('Hosting')) }] }))
    const applied = ctx.services.rules.apply(ruleApplySchema.parse({ scope: {}, includeAuto: true, overwriteReviewed: true, dryRun: false }))
    expect(applied.changed).toBe(1)
    expect(ctx.repos.allocations.listFor(id)).toHaveLength(2)
    expect(ctx.repos.transactions.get(id)!.categoryId).toBeNull()
  })

  it('makes split transactions match category and business filters through their parts', () => {
    ctx.db.prepare(`INSERT INTO businesses (name) VALUES ('Prints')`).run()
    const id = tx(-1_000, { category: 'Stock purchases' })
    split(id, [{ amountMinor: -600, categoryId: cat('Postage'), businessId: 2 }, { amountMinor: -400, treatment: 'personal', businessId: 1 }])
    const ids = (input: Record<string, unknown>) => ctx.repos.transactions.queryIds(transactionQuerySchema.parse(input))
    expect(ids({ categoryId: cat('Postage') })).toEqual([id])
    expect(ids({ categoryId: cat('Operating expenses') })).toEqual([id]) // via subcategories
    expect(ids({ categoryId: cat('Stock purchases') })).toEqual([]) // own (ignored) category no longer matches
    expect(ids({ businessId: 2 })).toEqual([id])
    expect(ids({ split: true })).toEqual([id])
  })
})

// ---------------------------------------------------------------- refunds

describe('refunds', () => {
  const link = (id: number, refundOfId: number | null, copyCategorisation = true) =>
    ctx.services.splits.linkRefund(refundLinkSchema.parse({ id, refundOfId, copyCategorisation }))

  it('suggests earlier opposite-sign payments from the same merchant or for the same amount', () => {
    const purchase = tx(-2_500, { counterparty: 'Inkthreadable', date: '2025-05-01', category: 'Production costs' })
    tx(-900, { counterparty: 'Inkthreadable', date: '2025-05-02' })
    tx(-2_500, { counterparty: 'Someone else', date: '2025-05-03' })
    tx(-2_500, { counterparty: 'Inkthreadable', date: '2025-08-01' }) // after the refund
    tx(2_500, { counterparty: 'Inkthreadable', date: '2025-05-04' }) // same sign
    const refund = tx(2_500, { counterparty: 'Inkthreadable', date: '2025-06-01' })
    const candidates = ctx.services.splits.refundCandidates(refund)
    expect(candidates.map((c) => c.amountMinor)).toEqual([-2_500, -2_500, -900])
    expect(candidates[0]!.exactAmount).toBe(true)
    expect(candidates.some((c) => c.id === purchase)).toBe(true)
  })

  it('copies the original categorisation so the refund reduces that expense', () => {
    const purchase = tx(-2_500, { category: 'Production costs', allowableBp: 8_000 })
    const refund = tx(1_000)
    const t = link(refund, purchase)
    expect(t).toMatchObject({ refundOfId: purchase, categoryId: cat('Production costs'), allowableBp: 8_000, status: 'reviewed' })
    const p = profit()
    expect(p.expensesMinor).toBe(1_500)
    expect(p.allowableExpensesMinor).toBe(2_000 - 800)

    link(refund, null)
    expect(ctx.repos.transactions.get(refund)).toMatchObject({ refundOfId: null, categoryId: cat('Production costs') })
  })

  it('refunds a split purchase in the same proportions', () => {
    const purchase = tx(-10_000)
    ctx.services.splits.setAllocations(allocationsSetSchema.parse({ transactionId: purchase, allocations: [
      { amountMinor: -7_000, categoryId: cat('Equipment') },
      { amountMinor: -3_000, treatment: 'personal' }
    ] }))
    const refund = tx(1_001)
    link(refund, purchase)
    expect(ctx.repos.allocations.listFor(refund).map((a) => [a.amountMinor, a.treatment])).toEqual([[701, 'normal'], [300, 'personal']])
    expect(profit().expensesMinor).toBe(7_000 - 701)
  })

  it('rejects links in the same direction or to another refund', () => {
    const a = tx(-1_000)
    const b = tx(-500)
    expect(() => link(b, a)).toThrow(/opposite/)
    const refund = tx(500)
    link(refund, a)
    expect(() => link(tx(-200), refund)).toThrow(/itself a refund/)
    expect(() => refundLinkSchema.parse({ id: a, refundOfId: a })).toThrow()
  })
})

// ---------------------------------------------------------------- adjustments

describe('adjustments', () => {
  it('count in the accounts like transactions', () => {
    ctx.services.adjustments.save(adjustmentSaveSchema.parse({ date: '2025-09-01', amountMinor: 4_000, kind: 'cash_income', description: 'Craft fair takings', categoryId: cat('Sales income'), businessId: 1 }))
    ctx.services.adjustments.save(adjustmentSaveSchema.parse({ date: '2025-09-01', amountMinor: -1_500, kind: 'cash_expense', description: 'Stall fee', categoryId: cat('Other expenses'), businessId: 1 }))
    const p = profit()
    expect(p.netProfitMinor).toBe(2_500)
    expect(p.lineCounts.adjustment).toBe(2)
  })

  it('enforce the direction of fixed-direction kinds', () => {
    expect(() => adjustmentSaveSchema.parse({ date: '2025-09-01', amountMinor: -100, kind: 'gross_sales', description: 'x', categoryId: 1 })).toThrow(/money in/)
    expect(() => adjustmentSaveSchema.parse({ date: '2025-09-01', amountMinor: 100, kind: 'processing_fee', description: 'x', categoryId: 1 })).toThrow(/money out/)
    expect(adjustmentSaveSchema.parse({ date: '2025-09-01', amountMinor: -100, kind: 'correction', description: 'x', categoryId: 1 }).amountMinor).toBe(-100)
  })

  it('gross up processor fees without double counting the payout', () => {
    // Etsy paid out £85 after deducting £15 of fees from £100 of sales.
    tx(8_500, { category: 'Sales income', counterparty: 'Etsy' })
    const before = profit()
    const pair = ctx.services.adjustments.grossUpFees(feeGrossUpSchema.parse({
      date: '2025-06-30', feeMinor: 1_500, description: 'Etsy June', businessId: 1,
      incomeCategoryId: cat('Sales income'), feeCategoryId: cat('Bank and payment processing fees')
    }))
    expect(pair.map((a) => [a.kind, a.amountMinor])).toEqual([['gross_sales', 1_500], ['processing_fee', -1_500]])
    const after = profit()
    expect(after.incomeMinor).toBe(10_000)
    expect(after.expensesMinor).toBe(1_500)
    expect(after.netProfitMinor).toBe(before.netProfitMinor)

    expect(() => ctx.services.adjustments.save(adjustmentSaveSchema.parse({ id: pair[0]!.id, date: '2025-06-30', amountMinor: 100, kind: 'gross_sales', description: 'x', categoryId: cat('Sales income') }))).toThrow(/gross-up/)
    expect(ctx.services.adjustments.delete(pair[1]!.id)).toEqual({ deleted: 2 })
    expect(profit().incomeMinor).toBe(8_500)
  })

  it('checks gross-up categories are income and expense', () => {
    expect(() => ctx.services.adjustments.grossUpFees(feeGrossUpSchema.parse({
      date: '2025-06-30', feeMinor: 100, description: 'x', incomeCategoryId: cat('Postage'), feeCategoryId: cat('Postage')
    }))).toThrow(/not an income category/)
  })
})

// ---------------------------------------------------------------- categories

describe('category editing', () => {
  const save = (input: Record<string, unknown>) => ctx.services.categories.save(categorySaveSchema.parse(input))

  it('creates subcategories at the end of their parent and records an audit entry', () => {
    const c = save({ parentId: cat('Cost of sales'), name: 'Print on demand', kind: 'expense', saCategory: 'cost_of_goods' })
    const siblings = ctx.repos.categories.list().filter((x) => x.parentId === cat('Cost of sales'))
    expect(Math.max(...siblings.map((s) => s.sortOrder))).toBe(c.sortOrder)
    expect(ctx.db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_type = 'category'`).get()).toEqual({ n: 1 })
  })

  it('validates Self Assessment lines against the kind', () => {
    expect(() => categorySaveSchema.parse({ name: 'X', kind: 'income', saCategory: 'office_costs' })).toThrow(/expense line/)
    expect(() => categorySaveSchema.parse({ name: 'X', kind: 'non_business', saCategory: 'turnover' })).toThrow(/Non-business/)
    expect(() => categorySaveSchema.parse({ name: 'X', kind: 'expense', saCategory: 'nope' })).toThrow(/Unknown/)
  })

  it('keeps kinds consistent and prevents cycles', () => {
    expect(() => save({ parentId: cat('Income'), name: 'Oops', kind: 'expense' })).toThrow(/must be income/)
    const opex = ctx.repos.categories.get(cat('Operating expenses'))!
    expect(() => save({ id: opex.id, parentId: cat('Postage'), name: opex.name, kind: 'expense' })).toThrow(/inside itself/)

    const root = save({ name: 'Side project', kind: 'expense' })
    const child = save({ parentId: root.id, name: 'Materials', kind: 'expense', saCategory: 'cost_of_goods' })
    save({ id: root.id, name: 'Side project', kind: 'income' })
    expect(ctx.repos.categories.get(child.id)).toMatchObject({ kind: 'income', saCategory: null })
  })

  it('refuses to delete categories that are used or have children', () => {
    tx(-100, { category: 'Postage' })
    expect(() => ctx.services.categories.delete(cat('Postage'))).toThrow(/used by 1 transaction/)
    expect(() => ctx.services.categories.delete(cat('Income'))).toThrow(/subcategories/)
    const unused = save({ parentId: cat('Income'), name: 'Grants', kind: 'income' })
    ctx.services.categories.delete(unused.id)
    expect(ctx.repos.categories.get(unused.id)).toBeUndefined()
  })

  it('rejects duplicate names among siblings', () => {
    expect(() => save({ parentId: cat('Income'), name: 'sales INCOME', kind: 'income' })).toThrow(/already/)
  })
})
