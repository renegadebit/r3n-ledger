import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { createAppContext } from '../src/main/context'
import { createLogger, describeError } from '../src/main/log'

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'r3n-maint-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('log file', () => {
  it('writes timestamped lines with error stacks', () => {
    const log = createLogger(join(dir, 'logs'))
    log.info('Starting')
    log.error('Something failed', new Error('boom'))
    const text = readFileSync(log.file, 'utf8')
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z INFO  Starting\n/)
    expect(text).toMatch(/ERROR Something failed\n {4}Error: boom\n\s+at /)
  })

  it('rotates at 1 MB and keeps three old files', () => {
    const logs = join(dir, 'logs')
    const log = createLogger(logs)
    const big = 'x'.repeat(300_000)
    for (let i = 0; i < 20; i++) log.info(big)
    const files = readdirSync(logs).sort()
    expect(files).toEqual(['r3n-ledger.1.log', 'r3n-ledger.2.log', 'r3n-ledger.3.log', 'r3n-ledger.log'])
  })

  it('never throws, even if the log cannot be written', () => {
    const blocked = join(dir, 'blocked')
    writeFileSync(blocked, 'a file where the log folder should be')
    const log = createLogger(blocked)
    expect(() => log.error('still fine', new Error('x'))).not.toThrow()
  })

  it('describes non-Error values', () => {
    expect(describeError('text')).toBe('text')
    expect(describeError({ code: 1 })).toBe('{"code":1}')
  })
})

describe('automatic backups', () => {
  it('makes one safety copy per day and keeps the newest seven', async () => {
    const dbPath = join(dir, 'live.sqlite')
    const db = openDatabase(dbPath)
    const ctx = createAppContext(db, { dbPath, dataDir: dir })
    const backups = join(dir, 'backups')

    expect(await ctx.services.backups.autoBackup(new Date('2026-01-01T09:00:00Z'))).toBe('auto-2026-01-01.sqlite')
    expect(await ctx.services.backups.autoBackup(new Date('2026-01-01T18:00:00Z'))).toBeNull()
    for (let d = 2; d <= 10; d++) await ctx.services.backups.autoBackup(new Date(`2026-01-${String(d).padStart(2, '0')}T09:00:00Z`))

    const files = readdirSync(backups).sort()
    expect(files).toHaveLength(7)
    expect(files[0]).toBe('auto-2026-01-04.sqlite')
    expect(files.at(-1)).toBe('auto-2026-01-10.sqlite')
    // Safety copies are not the user's own backups.
    expect(ctx.repos.settings.getAll().lastBackupAt).toBeNull()
    expect(existsSync(join(backups, 'auto-2026-01-10.sqlite-wal'))).toBe(false)
    db.close()
  })

  it('does nothing for an in-memory database', async () => {
    const ctx = createAppContext(openDatabase(':memory:'))
    expect(await ctx.services.backups.autoBackup()).toBeNull()
  })
})
