import { beforeEach, describe, expect, it } from 'vitest'
import { transactionQuerySchema } from '@shared/schemas'
import { makeContext } from './helpers'

let ctx: ReturnType<typeof makeContext>
const q = (input: Record<string, unknown> = {}) => transactionQuerySchema.parse(input)

function catId(name: string) {
  return ctx.repos.categories.list().find((c) => c.name === name)!.id
}

beforeEach(() => {
  ctx = makeContext()
  ctx.db.prepare(`INSERT INTO accounts (name) VALUES ('Bank'), ('Card')`).run()
  const insert = ctx.db.prepare(
    `INSERT INTO transactions (account_id, date, amount_minor, original_description, counterparty, reference, treatment, status)
     VALUES (@a, @d, @amt, @desc, @cp, @ref, @tr, @st)`
  )
  const rows = [
    { a: 1, d: '2025-04-05', amt: 999, desc: 'Old year sale', cp: 'Etsy', ref: 'E0', tr: 'normal', st: 'uncategorised' },
    { a: 1, d: '2025-04-06', amt: 12550, desc: 'Etsy payout', cp: 'Etsy', ref: 'E1', tr: 'normal', st: 'uncategorised' },
    { a: 1, d: '2025-05-01', amt: -785, desc: 'Royal Mail', cp: 'Royal Mail', ref: '100% stamps', tr: 'normal', st: 'uncategorised' },
    { a: 2, d: '2025-05-02', amt: -1200, desc: 'Web host', cp: 'Host Ltd', ref: 'H1', tr: 'normal', st: 'uncategorised' },
    { a: 1, d: '2025-06-01', amt: -10000, desc: 'To savings', cp: 'Savings', ref: 'T', tr: 'transfer', st: 'reviewed' },
    { a: 1, d: '2026-04-05', amt: -450, desc: 'Coffee', cp: null, ref: null, tr: 'personal', st: 'reviewed' }
  ]
  for (const r of rows) insert.run(r)
})

describe('transaction queries', () => {
  it('filters to a tax year inclusively and totals money in and out', () => {
    const page = ctx.repos.transactions.query(q({ start: '2025-04-06', end: '2026-04-05' }))
    expect(page.total).toBe(5)
    expect(page.totals).toEqual({ count: 5, inMinor: 12550, outMinor: 785 + 1200 + 10000 + 450 })
    expect(page.rows[0]!.date).toBe('2026-04-05') // default sort: newest first
  })

  it('searches text and amounts, escaping LIKE wildcards', () => {
    expect(ctx.repos.transactions.query(q({ search: 'etsy' })).total).toBe(2)
    expect(ctx.repos.transactions.query(q({ search: '7.85' })).rows.map((r) => r.originalDescription)).toEqual(['Royal Mail'])
    expect(ctx.repos.transactions.query(q({ search: '100%' })).total).toBe(1)
    expect(ctx.repos.transactions.query(q({ search: '%' })).total).toBe(1)
  })

  it('filters by account, direction, treatment and status', () => {
    expect(ctx.repos.transactions.query(q({ accountId: 2 })).total).toBe(1)
    expect(ctx.repos.transactions.query(q({ direction: 'in' })).total).toBe(2)
    expect(ctx.repos.transactions.query(q({ treatment: 'transfer' })).total).toBe(1)
    expect(ctx.repos.transactions.query(q({ status: 'uncategorised' })).total).toBe(4)
  })

  it('paginates and sorts', () => {
    const p1 = ctx.repos.transactions.query(q({ pageSize: 10, sortBy: 'amount', sortDir: 'asc' }))
    expect(p1.rows.map((r) => r.amountMinor)).toEqual([-10000, -1200, -785, -450, 999, 12550])
    const p2 = ctx.repos.transactions.query(q({ pageSize: 10, page: 2 }))
    expect(p2.rows).toHaveLength(0)
    expect(p2.total).toBe(6)
  })

  it('groups with subtotals and drills back down', () => {
    const groups = ctx.repos.transactions.groups(q(), 'merchant')
    const etsy = groups.find((g) => g.label === 'Etsy')!
    expect(etsy).toMatchObject({ count: 2, inMinor: 13549, outMinor: 0 })
    // null counterparty falls back to the description
    expect(groups.some((g) => g.label === 'Coffee')).toBe(true)
    expect(ctx.repos.transactions.query(q({ merchant: 'Etsy' })).total).toBe(2)

    const months = ctx.repos.transactions.groups(q(), 'month')
    expect(months.map((m) => m.key)).toEqual(['2025-04', '2025-05', '2025-06', '2026-04'])
    expect(months.reduce((s, m) => s + m.count, 0)).toBe(6)
  })

  it('filters categories including subcategories', () => {
    const [a, b] = ctx.repos.transactions.query(q({ accountId: 1, direction: 'in' })).rows
    ctx.services.transactions.update({ ids: [a!.id], patch: { categoryId: catId('Sales income') }, markReviewed: true })
    ctx.services.transactions.update({ ids: [b!.id], patch: { categoryId: catId('Services income') }, markReviewed: true })
    expect(ctx.repos.transactions.query(q({ categoryId: catId('Income') })).total).toBe(2)
    expect(ctx.repos.transactions.query(q({ categoryId: catId('Income'), includeSubcategories: false })).total).toBe(0)
    expect(ctx.repos.transactions.query(q({ noCategory: true })).total).toBe(4)
  })
})

describe('manual edits', () => {
  it('bulk categorisation marks rows reviewed and audits each change in one batch', () => {
    const ids = ctx.repos.transactions.queryIds(q({ status: 'uncategorised', direction: 'out' }))
    const res = ctx.services.transactions.update({ ids, patch: { categoryId: catId('Postage'), allowableBp: 5000 }, markReviewed: true })
    expect(res.updated).toBe(2)
    const rows = ctx.repos.transactions.getMany(ids)
    expect(rows.every((r) => r.status === 'reviewed' && r.allowableBp === 5000 && r.effectiveAllowableBp === 5000)).toBe(true)
    const audit = ctx.db.prepare(`SELECT DISTINCT batch_id FROM audit_log WHERE entity_type = 'transaction'`).all() as { batch_id: string }[]
    expect(audit).toHaveLength(1)
    expect(audit[0]!.batch_id).toBeTruthy()
  })

  it('uses the category default allowable % when none is set', () => {
    const id = ctx.repos.transactions.queryIds(q({ search: 'Web host' }))[0]!
    ctx.services.transactions.update({ ids: [id], patch: { categoryId: catId('Entertainment') }, markReviewed: true })
    expect(ctx.repos.transactions.get(id)).toMatchObject({ allowableBp: null, effectiveAllowableBp: 0 })
  })

  it('editing notes alone does not change the categorisation status', () => {
    const id = ctx.repos.transactions.queryIds(q({ search: 'Web host' }))[0]!
    ctx.services.transactions.update({ ids: [id], patch: { notes: 'annual plan' }, markReviewed: true })
    expect(ctx.repos.transactions.get(id)).toMatchObject({ notes: 'annual plan', status: 'uncategorised' })
  })

  it('skips unchanged rows and records before/after values', () => {
    const id = ctx.repos.transactions.queryIds(q({ search: 'To savings' }))[0]!
    expect(ctx.services.transactions.update({ ids: [id], patch: { treatment: 'transfer' }, markReviewed: true }).updated).toBe(0)
    ctx.services.transactions.update({ ids: [id], patch: { treatment: 'excluded' }, markReviewed: true })
    const entry = ctx.db.prepare(`SELECT changes FROM audit_log WHERE entity_id = ? AND entity_type = 'transaction'`).get(id) as { changes: string }
    expect(JSON.parse(entry.changes)).toEqual({ treatment: ['transfer', 'excluded'] })
  })

  it('rejects updates to missing transactions atomically', () => {
    const id = ctx.repos.transactions.queryIds(q({ search: 'Web host' }))[0]!
    expect(() => ctx.services.transactions.update({ ids: [id, 99999], patch: { treatment: 'excluded' }, markReviewed: true })).toThrow()
    expect(ctx.repos.transactions.get(id)!.treatment).toBe('normal')
  })

  it('creates and deletes manual transactions but never deletes imported ones', () => {
    const t = ctx.services.transactions.createManual({
      accountId: 1, date: '2025-07-01', amountMinor: 2000, description: 'Cash sale at fair', reference: null,
      businessId: 1, categoryId: catId('Sales income'), treatment: 'normal', notes: null
    })
    expect(t).toMatchObject({ source: 'manual', status: 'reviewed', amountMinor: 2000 })
    const imported = ctx.repos.transactions.queryIds(q({ search: 'Web host' }))[0]!
    expect(() => ctx.services.transactions.deleteManual([imported])).toThrow(/cannot be deleted/)
    expect(ctx.services.transactions.deleteManual([t.id])).toEqual({ deleted: 1 })
  })
})
