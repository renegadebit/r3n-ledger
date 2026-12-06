import { describe, expect, it } from 'vitest'
import { dispatch } from '../src/main/ipc/registry'
import { createHandlers } from '../src/main/ipc/handlers'
import { makeContext } from './helpers'
import type { IpcChannel } from '@shared/ipc/channels'

function setup() {
  const ctx = makeContext()
  const handlers = createHandlers(
    ctx,
    {
      updates: {
        isPreparing: () => false,
        getState: () => ({ status: 'disabled', version: null, percent: 0, message: null }),
        check: async () => ({ status: 'disabled', version: null, percent: 0, message: null }),
        download: () => ({ status: 'disabled', version: null, percent: 0, message: null }),
        install: async () => ({ status: 'disabled', version: null, percent: 0, message: null })
      },
      getAppInfo: () => ({ appName: 'R3N Ledger', version: 'test', electronVersion: '0', platform: 'test', databasePath: ':memory:', userDataPath: '' }),
      openDataFolder: async () => {},
      chooseImportFile: async () => null,
      chooseSavePath: async () => null,
      chooseOpenPath: async () => null,
      showInFolder: () => {},
      openLogFolder: async () => {},
      logRendererError: () => {},
      relaunch: () => {}
    },
    { current: 2, latest: 2 }
  )
  const silent = { error: () => {} }
  return { ctx, call: <C extends IpcChannel>(channel: C, input?: unknown) => dispatch(handlers, channel, input, silent) }
}

describe('IPC dispatch', () => {
  it('validates input before calling handlers', async () => {
    const { call } = setup()
    const res = await call('businesses:save', { name: '   ' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('VALIDATION')
  })

  it('rejects unknown fields (strict schemas)', async () => {
    const { call } = setup()
    const res = await call('settings:update', { theme: 'dark', isAdmin: true })
    expect(res.ok).toBe(false)
  })

  it('rejects unknown channels', async () => {
    const { call } = setup()
    const res = await call('fs:readFile' as never, {})
    expect(res).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
  })

  it('rejects inverted date ranges', async () => {
    const { call } = setup()
    const res = await call('overview:summary', { start: '2026-04-05', end: '2025-04-06' })
    expect(res.ok).toBe(false)
  })

  it('maps unique violations to CONFLICT', async () => {
    const { call } = setup()
    const res = await call('businesses:save', { name: 'main BUSINESS' }) // seeded, case-insensitive
    expect(res).toMatchObject({ ok: false, error: { code: 'CONFLICT' } })
  })

  it('hides internal error details', async () => {
    const { ctx, call } = setup()
    ctx.db.close()
    const res = await call('businesses:list')
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL' } })
  })
})

describe('settings', () => {
  it('returns defaults then persists updates', async () => {
    const { call } = setup()
    const initial = await call('settings:get')
    expect(initial).toMatchObject({ ok: true, data: { theme: 'system', sidebarCollapsed: false, baseCurrency: 'GBP' } })
    const updated = await call('settings:update', { theme: 'dark', selectedTaxYear: 2024 })
    expect(updated).toMatchObject({ ok: true, data: { theme: 'dark', selectedTaxYear: 2024 } })
    expect(await call('settings:get')).toMatchObject({ ok: true, data: { theme: 'dark', selectedTaxYear: 2024 } })
  })
})

describe('accounts and businesses', () => {
  it('creates and updates an account with an audit trail', async () => {
    const { ctx, call } = setup()
    const created = await call('accounts:save', {
      name: 'Starling Business',
      institution: 'Starling Bank',
      accountType: 'current',
      openingBalanceMinor: 12345,
      openingBalanceDate: '2025-04-06',
      defaultBusinessId: 1,
      defaultImportProfileId: 1
    })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.data).toMatchObject({ currency: 'GBP', openingBalanceMinor: 12345, isActive: true, notes: null })

    const updated = await call('accounts:save', { ...stripMeta(created.data), name: 'Starling (business)', notes: 'Main' })
    expect(updated).toMatchObject({ ok: true, data: { name: 'Starling (business)', notes: 'Main' } })

    const audit = ctx.db
      .prepare(`SELECT action, changes FROM audit_log WHERE entity_type = 'account' ORDER BY id`)
      .all() as { action: string; changes: string }[]
    expect(audit.map((a) => a.action)).toEqual(['create', 'update'])
    expect(JSON.parse(audit[1]!.changes)).toEqual({ name: ['Starling Business', 'Starling (business)'], notes: [null, 'Main'] })
  })

  it('rejects fractional pennies and bad dates', async () => {
    const { call } = setup()
    expect((await call('accounts:save', { name: 'X', accountType: 'current', openingBalanceMinor: 1.5 })).ok).toBe(false)
    expect((await call('accounts:save', { name: 'X', accountType: 'current', openingBalanceDate: '2025-02-30' })).ok).toBe(false)
  })

  it('reports NOT_FOUND when updating a missing business', async () => {
    const { call } = setup()
    expect(await call('businesses:save', { id: 999, name: 'Ghost' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } })
  })
})

describe('overview summary', () => {
  it('excludes personal, transfer and excluded transactions from business totals', async () => {
    const { ctx, call } = setup()
    ctx.db.prepare(`INSERT INTO accounts (name) VALUES ('Test')`).run()
    const insert = ctx.db.prepare(
      `INSERT INTO transactions (account_id, date, amount_minor, original_description, treatment, status) VALUES (1, ?, ?, 'x', ?, ?)`
    )
    insert.run('2025-04-06', 10000, 'normal', 'reviewed') // first day of 2025/26
    insert.run('2026-04-05', -2500, 'normal', 'uncategorised') // last day
    insert.run('2025-06-01', -999, 'personal', 'reviewed')
    insert.run('2025-06-01', 50000, 'transfer', 'reviewed')
    insert.run('2025-04-05', 77777, 'normal', 'reviewed') // previous tax year
    const res = await call('overview:summary', { start: '2025-04-06', end: '2026-04-05' })
    expect(res).toMatchObject({
      ok: true,
      data: { transactionCount: 4, businessIncomeMinor: 10000, businessExpenditureMinor: 2500, uncategorisedCount: 1, excludedCount: 2 }
    })
  })
})

function stripMeta<T extends { createdAt: string; updatedAt: string; currency: string }>(a: T) {
  const { createdAt: _c, updatedAt: _u, currency: _cur, ...rest } = a
  return rest
}
