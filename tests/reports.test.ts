import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import Papa from 'papaparse'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { allocationsSetSchema, feeGrossUpSchema, type ReportLineFilter } from '@shared/accounts'
import { openDatabase } from '../src/main/db/connection'
import { createAppContext } from '../src/main/context'
import { periodLabel } from '../src/main/services/exportService'
import { safeText } from '../src/main/exports/csv'
import { makeContext } from './helpers'
import { LATEST_SCHEMA_VERSION } from '../src/main/db/migrate'

let ctx: ReturnType<typeof makeContext>
const YEAR = { start: '2025-04-06', end: '2026-04-05', businessId: null }
const cat = (name: string) => ctx.repos.categories.list().find((c) => c.name === name)!.id

function tx(amountMinor: number, date: string, counterparty: string, category: string | null, extra: { treatment?: string; businessId?: number; bp?: number; desc?: string } = {}) {
  return Number(
    ctx.db
      .prepare(
        `INSERT INTO transactions (account_id, date, amount_minor, original_description, counterparty, category_id, business_id, allowable_bp, treatment, status)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 'reviewed')`
      )
      .run(date, amountMinor, extra.desc ?? `${counterparty} ${date}`, counterparty, category ? cat(category) : null, extra.businessId ?? 1, extra.bp ?? null, extra.treatment ?? 'normal')
      .lastInsertRowid
  )
}

/** A small but varied year: income, refunds, partial allowable, split, gross-up, exclusions. */
function seedYear() {
  ctx.db.prepare(`INSERT INTO accounts (name) VALUES ('Starling')`).run()
  ctx.db.prepare(`INSERT INTO businesses (name) VALUES ('Prints')`).run()
  tx(12_550, '2025-04-10', 'Etsy', 'Sales income')
  tx(30_000, '2025-05-02', 'Client Ltd', 'Services income', { businessId: 2 })
  tx(-2_499, '2025-04-20', 'Inkthreadable', 'Production costs')
  tx(1_000, '2025-04-25', 'Inkthreadable', 'Production costs') // refund
  tx(-785, '2025-05-05', 'Royal Mail', 'Postage')
  tx(-4_000, '2025-06-01', 'Restaurant', 'Entertainment')
  tx(-999, '2025-06-03', 'Software Co', 'Software subscriptions', { bp: 3_333 })
  tx(-10_000, '2025-06-10', 'Savings', null, { treatment: 'transfer' })
  tx(-650, '2025-07-01', 'Mystery', null)
  tx(-2_000, '2025-07-02', 'Owner', 'Drawings')
  const phone = tx(-3_000, '2025-08-01', 'Phone Co', null)
  ctx.services.splits.setAllocations(allocationsSetSchema.parse({ transactionId: phone, allocations: [
    { amountMinor: -1_800, categoryId: cat('Office expenses'), businessId: 1 },
    { amountMinor: -1_200, treatment: 'personal' }
  ] }))
  ctx.services.adjustments.grossUpFees(feeGrossUpSchema.parse({
    date: '2025-09-30', feeMinor: 1_234, description: 'Etsy fees', businessId: 1,
    incomeCategoryId: cat('Sales income'), feeCategoryId: cat('Bank and payment processing fees')
  }))
  tx(5_000, '2026-04-06', 'Etsy', 'Sales income') // next tax year
}

beforeEach(() => {
  ctx = makeContext()
  seedYear()
})

describe('report drill-down', () => {
  const lines = (filter: ReportLineFilter, scope = YEAR) => ctx.services.exports.reportLines(scope, filter)

  it('every total in the profit report is exactly the sum of its lines', () => {
    const pl = ctx.services.profit.profit(YEAR)
    expect(pl.netProfitMinor).toBe(12_550 + 30_000 + 1_234 - (2_499 - 1_000) - 785 - 0 - 333 - 1_800 - 1_234)

    for (const c of pl.incomeByCategory) expect(lines({ categoryId: c.categoryId }).totals.incomeMinor).toBe(c.totalMinor)
    for (const c of pl.expensesByCategory) {
      const t = lines({ categoryId: c.categoryId }).totals
      expect([t.expenseMinor, t.allowableMinor, t.disallowableMinor]).toEqual([c.totalMinor, c.allowableMinor, c.disallowableMinor])
    }
    for (const s of pl.bySaLine) {
      const t = lines({ saCode: s.code, bucket: s.section }).totals
      expect(s.section === 'income' ? t.incomeMinor : t.expenseMinor).toBe(s.totalMinor)
    }
    for (const m of pl.byMonth) {
      const t = lines({ month: m.month }).totals
      expect(t.incomeMinor - t.allowableMinor).toBe(m.netProfitMinor)
    }
    for (const m of pl.expensesBySupplier) expect(lines({ merchant: m.merchant }).totals.expenseMinor).toBe(m.totalMinor)
    for (const m of pl.incomeBySource) expect(lines({ merchant: m.merchant }).totals.incomeMinor).toBe(m.totalMinor)
    for (const b of pl.byBusiness) {
      const t = lines({ business: b.businessId }).totals
      expect(t.incomeMinor - t.allowableMinor).toBe(b.netProfitMinor)
    }
    expect(lines({ bucket: 'uncategorised' }).totals).toMatchObject({ count: 1, amountMinor: -650 })
    expect(lines({ bucket: 'personal' }).lines.map((l) => [l.source, l.amountMinor])).toEqual([['allocation', -1_200]])
  })

  it('only counts lines in profit when drilling into a profit total', () => {
    // Inkthreadable appears as a supplier; its lines are the purchase and the refund.
    const ink = lines({ merchant: 'Inkthreadable' })
    expect(ink.lines.map((l) => l.amountMinor)).toEqual([-2_499, 1_000])
    // Savings is a transfer: not a supplier in profit terms.
    expect(lines({ merchant: 'Savings' }).totals.count).toBe(0)
    expect(lines({ merchant: '(adjustments)' }).totals.count).toBe(2)
  })

  it('reports income sources and suppliers', () => {
    const pl = ctx.services.profit.profit(YEAR)
    expect(pl.incomeBySource.map((m) => [m.merchant, m.totalMinor])).toEqual([['Client Ltd', 30_000], ['Etsy', 12_550], ['(adjustments)', 1_234]])
    expect(pl.expensesBySupplier[0]).toMatchObject({ merchant: 'Restaurant', totalMinor: 4_000, allowableMinor: 0 })
  })
})

describe('Excel workbook', () => {
  async function load() {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load((await ctx.services.exports.workbookBuffer(YEAR)) as unknown as ArrayBuffer)
    return wb
  }
  const num = (v: ExcelJS.CellValue): number => (typeof v === 'object' && v !== null && 'result' in v ? Number(v.result) : Number(v))

  it('contains the expected sheets, with every line on the Lines sheet', async () => {
    const wb = await load()
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Self Assessment', 'Monthly', 'Suppliers', 'Income sources', 'Lines'])
    const lines = wb.getWorksheet('Lines')!
    expect(lines.rowCount - 1).toBe(ctx.services.exports.gather(YEAR).lines.length)
    expect(lines.getCell('A2').value).toBeInstanceOf(Date)
  })

  it('computes Summary figures with formulas whose cached results match the Lines sheet', async () => {
    const wb = await load()
    const summary = wb.getWorksheet('Summary')!
    const lines = wb.getWorksheet('Lines')!
    const header = (lines.getRow(1).values as string[]).slice(1)
    const col = (name: string) => header.indexOf(name) + 1
    const sumLines = (matchCol: string, value: string, sumCol: string) => {
      let s = 0
      lines.eachRow((row, n) => {
        if (n > 1 && row.getCell(col(matchCol)).value === value) s += Number(row.getCell(col(sumCol)).value)
      })
      return Math.round(s * 100)
    }

    let checked = 0
    summary.eachRow((row) => {
      const b = row.getCell(2).value
      const formula = typeof b === 'object' && b !== null && 'formula' in b ? String(b.formula) : ''
      if (formula.startsWith('SUMPRODUCT')) {
        const name = String(row.getCell(1).value)
        const sumCol = formula.includes(`$${String.fromCharCode(64 + col('Income'))}$2`) ? 'Income' : 'Expense'
        expect(Math.round(num(b) * 100)).toBe(sumLines('Category', name, sumCol))
        checked++
      }
    })
    expect(checked).toBe(ctx.services.profit.profit(YEAR).incomeByCategory.length + ctx.services.profit.profit(YEAR).expensesByCategory.length)

    let net: ExcelJS.CellValue = null
    summary.eachRow((row) => {
      if (String(row.getCell(1).value).startsWith('Net profit')) net = row.getCell(4).value
    })
    expect(net).toMatchObject({ formula: expect.stringMatching(/^B\d+-D\d+$/) })
    expect(Math.round(num(net) * 100)).toBe(ctx.services.profit.profit(YEAR).netProfitMinor)
  })
})

describe('CSV exports', () => {
  it('neutralises spreadsheet formulas in text', () => {
    expect(safeText('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(safeText('+44 call')).toBe(`'+44 call`)
    expect(safeText('@SUM(1)')).toBe(`'@SUM(1)`)
    expect(safeText('Royal Mail')).toBe('Royal Mail')
  })

  it('writes the ledger with exact decimal amounts and safe text', () => {
    tx(-100, '2025-10-01', 'Evil', 'Postage', { desc: '=cmd|calc' })
    const csv = ctx.services.exports.csv(YEAR, 'ledger')
    expect(csv.startsWith('﻿')).toBe(true)
    const parsed = Papa.parse<Record<string, string>>(csv.slice(1), { header: true, skipEmptyLines: true })
    expect(parsed.data).toHaveLength(ctx.services.exports.gather(YEAR).lines.length)
    const evil = parsed.data.find((r) => r.Merchant === 'Evil')!
    expect(evil.Description).toBe(`'=cmd|calc`)
    expect(evil.Amount).toBe('-1.00')
    expect(evil.Expense).toBe('1.00')
    const total = parsed.data.reduce((s, r) => s + Math.round(Number(r.Allowable) * 100), 0)
    expect(total).toBe(ctx.services.profit.profit(YEAR).allowableExpensesMinor)
  })

  it('writes profit and loss with totals', () => {
    const parsed = Papa.parse<string[]>(ctx.services.exports.csv(YEAR, 'profitAndLoss').slice(1), { skipEmptyLines: true }).data
    const netRow = parsed.find((r) => r[0] === 'Profit')!
    expect(netRow[4]).toBe((ctx.services.profit.profit(YEAR).netProfitMinor / 100).toFixed(2))
  })

  it('names periods and files helpfully', () => {
    expect(periodLabel('2025-04-06', '2026-04-05')).toBe('Tax year 2025/26 (6 April 2025 to 5 April 2026)')
    expect(periodLabel('2025-01-01', '2025-03-31')).toBe('1 January 2025 to 31 March 2025')
    expect(ctx.services.exports.defaultFileName(YEAR, 'accounts', 'xlsx')).toBe('R3N Ledger accounts 2025-26.xlsx')
    expect(ctx.services.exports.defaultFileName({ ...YEAR, businessId: 2 }, 'accounts', 'xlsx')).toBe('R3N Ledger accounts Prints 2025-26.xlsx')
  })
})

describe('backup and restore', () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'r3n-backup-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function fileContext() {
    const dbPath = join(dir, 'live.sqlite')
    const db = openDatabase(dbPath)
    return { dbPath, db, ctx: createAppContext(db, { dbPath, dataDir: dir }) }
  }

  it('backs up to a single self-contained file and records the time', async () => {
    const live = fileContext()
    live.db.prepare(`INSERT INTO accounts (name) VALUES ('Bank')`).run()
    live.db.prepare(`INSERT INTO transactions (account_id, date, amount_minor, original_description) VALUES (1, '2025-05-01', -100, 'x')`).run()
    const target = join(dir, 'copy.r3nbackup')
    await live.ctx.services.backups.backup(target)
    expect(live.ctx.repos.settings.getAll().lastBackupAt).toMatch(/^\d{4}-/)
    const summary = live.ctx.services.backups.inspect(target)
    expect(summary).toMatchObject({ fileName: 'copy.r3nbackup', transactionCount: 1, accountCount: 1, firstDate: '2025-05-01', schemaVersion: LATEST_SCHEMA_VERSION })
    live.db.close()
  })

  it('restores a backup over the live database, keeping a safety copy', async () => {
    const live = fileContext()
    live.db.prepare(`INSERT INTO accounts (name) VALUES ('Before')`).run()
    const target = join(dir, 'good.r3nbackup')
    await live.ctx.services.backups.backup(target)
    live.db.prepare(`INSERT INTO accounts (name) VALUES ('After')`).run()

    const { token } = live.ctx.services.backups.inspect(target)
    const result = await live.ctx.services.backups.restore(token)
    expect(live.db.open).toBe(false)
    expect(result.safetyFile).toMatch(/^before-restore-.*\.sqlite$/)

    const reopened = openDatabase(live.dbPath)
    expect((reopened.prepare(`SELECT name FROM accounts ORDER BY id`).all() as { name: string }[]).map((r) => r.name)).toEqual(['Before'])
    reopened.close()
    const safety = openDatabase(join(dir, 'backups', result.safetyFile))
    expect((safety.prepare(`SELECT COUNT(*) AS n FROM accounts`).get() as { n: number }).n).toBe(2)
    safety.close()
  })

  it('refuses files that are not backups, or are from a newer version', async () => {
    const live = fileContext()
    const junk = join(dir, 'junk.r3nbackup')
    writeFileSync(junk, 'not a database at all, just some text that is long enough to be a file')
    expect(() => live.ctx.services.backups.inspect(junk)).toThrow(/not an R3N Ledger backup/)

    const newer = join(dir, 'newer.r3nbackup')
    await live.ctx.services.backups.backup(newer)
    const raw = new (await import('better-sqlite3')).default(newer)
    raw.prepare(`INSERT INTO schema_migrations (version, name) VALUES (99, 'future')`).run()
    raw.close()
    expect(() => live.ctx.services.backups.inspect(newer)).toThrow(/newer version/)
    await expect(live.ctx.services.backups.restore('no-such-token')).rejects.toThrow(/Choose the backup file again/)
    live.db.close()
  })
})
