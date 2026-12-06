import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { STARLING_PROFILE } from '@shared/importProfile'
import { AppError } from '../src/main/errors'
import { makeContext } from './helpers'
import { STARLING_CSV, STARLING_CSV_OVERLAP } from './fixtures'

const dir = mkdtempSync(join(tmpdir(), 'r3n-import-test-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function writeFile(name: string, content: string) {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}

let ctx: ReturnType<typeof makeContext>
let accountId: number
beforeEach(() => {
  ctx = makeContext()
  accountId = ctx.services.accounts.save({
    name: 'Test Starling', institution: 'Starling Bank', accountType: 'current', currency: 'GBP', accountIdentifier: null,
    defaultBusinessId: 1, defaultImportProfileId: null, openingBalanceMinor: 0, openingBalanceDate: null, isActive: true, notes: null
  }).id
})

async function importText(name: string, text: string) {
  const file = ctx.services.imports.registerFile(writeFile(name, text))
  return ctx.services.imports.commit({ token: file.token, accountId, config: STARLING_PROFILE, profileId: 1, saveProfileAs: null })
}

const count = () => (ctx.db.prepare('SELECT COUNT(*) AS n FROM transactions').get() as { n: number }).n

describe('importing', () => {
  it('imports all rows, preserving original data and assigning the default business', async () => {
    const res = await importText('a.csv', STARLING_CSV)
    expect(res).toMatchObject({ rowCount: 6, importedCount: 6, duplicateCount: 0, skippedCount: 0, dateFrom: '2025-04-06', dateTo: '2025-04-15' })
    const row = ctx.db.prepare(`SELECT * FROM transactions WHERE reference = 'ETSY PAYOUT 123'`).get() as Record<string, unknown>
    expect(row).toMatchObject({ amount_minor: 12550, business_id: 1, status: 'uncategorised', treatment: 'normal', source: 'import', import_row: 2 })
    expect(JSON.parse(row.raw_data as string)).toMatchObject({ 'Counter Party': 'Etsy Payments', 'Balance (GBP)': '1125.50' })
    // Account remembers the profile used
    expect(ctx.repos.accounts.get(accountId)?.defaultImportProfileId).toBe(1)
  })

  it('keeps genuinely identical transactions within one statement', async () => {
    await importText('a.csv', STARLING_CSV)
    expect((ctx.db.prepare(`SELECT COUNT(*) AS n FROM transactions WHERE counterparty = 'Corner Cafe'`).get() as { n: number }).n).toBe(2)
  })

  it('skips the overlap when importing an overlapping export, but keeps the extra identical coffee', async () => {
    await importText('a.csv', STARLING_CSV)
    const res = await importText('b.csv', STARLING_CSV_OVERLAP)
    expect(res).toMatchObject({ importedCount: 2, duplicateCount: 5 })
    expect(count()).toBe(8)
    expect((ctx.db.prepare(`SELECT COUNT(*) AS n FROM transactions WHERE counterparty = 'Corner Cafe'`).get() as { n: number }).n).toBe(3)
  })

  it('re-importing the same file imports nothing', async () => {
    await importText('a.csv', STARLING_CSV)
    const res = await importText('a-again.csv', STARLING_CSV)
    expect(res).toMatchObject({ importedCount: 0, duplicateCount: 6 })
    expect(count()).toBe(6)
  })

  it('treats the same rows in a different account as new', async () => {
    await importText('a.csv', STARLING_CSV)
    accountId = ctx.services.accounts.save({ ...ctx.repos.accounts.get(accountId)!, id: undefined, name: 'Second account', currency: 'GBP' }).id
    expect((await importText('a2.csv', STARLING_CSV)).importedCount).toBe(6)
  })

  it('preview reports duplicates for the chosen account without writing anything', async () => {
    await importText('a.csv', STARLING_CSV)
    const file = ctx.services.imports.registerFile(writeFile('b.csv', STARLING_CSV_OVERLAP))
    const preview = await ctx.services.imports.preview({ token: file.token, accountId })
    expect(preview.detectedProfileId).toBe(1)
    expect(preview).toMatchObject({ validCount: 7, duplicateCount: 5, errorCount: 0, dateFrom: '2025-04-06', dateTo: '2025-04-20' })
    expect(preview.rows.filter((r) => r.duplicate)).toHaveLength(5)
    expect(count()).toBe(6)
  })

  it('rejects unsupported files and unknown tokens', async () => {
    expect(() => ctx.services.imports.registerFile(writeFile('x.pdf', '%PDF'))).toThrow(AppError)
    await expect(ctx.services.imports.preview({ token: 'not-a-real-token' })).rejects.toThrow(/choose it again/)
  })

  it('refuses to import a file with no valid rows', async () => {
    const file = ctx.services.imports.registerFile(writeFile('bad.csv', 'Foo,Bar\n1,2\n'))
    await expect(ctx.services.imports.commit({ token: file.token, accountId, config: STARLING_PROFILE, profileId: null, saveProfileAs: null })).rejects.toThrow(/Missing columns/)
    expect(ctx.repos.imports.list()).toHaveLength(0)
  })

  it('can save the mapping as a new profile', async () => {
    const file = ctx.services.imports.registerFile(writeFile('c.csv', STARLING_CSV))
    await ctx.services.imports.commit({ token: file.token, accountId, config: STARLING_PROFILE, profileId: null, saveProfileAs: 'My Starling' })
    expect(ctx.repos.importProfiles.list().some((p) => p.name === 'My Starling' && !p.isBuiltin)).toBe(true)
  })
})

describe('import rollback', () => {
  it('removes exactly the transactions from that import', async () => {
    const a = await importText('a.csv', STARLING_CSV)
    const b = await importText('b.csv', STARLING_CSV_OVERLAP)
    expect(count()).toBe(8)
    expect(ctx.services.imports.rollback(b.importId, false)).toEqual({ deletedCount: 2 })
    expect(count()).toBe(6)
    expect(ctx.repos.imports.get(b.importId)?.status).toBe('rolled_back')
    expect(ctx.repos.imports.get(a.importId)?.status).toBe('completed')
  })

  it('allows the rolled-back rows to be imported again', async () => {
    const a = await importText('a.csv', STARLING_CSV)
    ctx.services.imports.rollback(a.importId, false)
    expect((await importText('a.csv', STARLING_CSV)).importedCount).toBe(6)
  })

  it('refuses to discard manually reviewed work unless forced', async () => {
    const a = await importText('a.csv', STARLING_CSV)
    const id = (ctx.db.prepare(`SELECT id FROM transactions LIMIT 1`).get() as { id: number }).id
    ctx.services.transactions.update({ ids: [id], patch: { categoryId: 5 }, markReviewed: true })
    expect(() => ctx.services.imports.rollback(a.importId, false)).toThrow(/manually reviewed/)
    expect(count()).toBe(6)
    expect(ctx.services.imports.rollback(a.importId, true).deletedCount).toBe(6)
  })

  it('cannot roll back twice and records an audit entry', async () => {
    const a = await importText('a.csv', STARLING_CSV)
    ctx.services.imports.rollback(a.importId, false)
    expect(() => ctx.services.imports.rollback(a.importId, false)).toThrow(/already been rolled back/)
    const actions = (ctx.db.prepare(`SELECT action FROM audit_log WHERE entity_type = 'import' ORDER BY id`).all() as { action: string }[]).map((r) => r.action)
    expect(actions).toEqual(['import', 'rollback'])
  })
})
