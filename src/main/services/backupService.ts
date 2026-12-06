import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import Database from 'better-sqlite3'
import type { BackupSummary } from '@shared/accounts'
import type { Db } from '../db/connection'
import { AppError } from '../errors'

const REQUIRED_TABLES = ['schema_migrations', 'settings', 'accounts', 'categories', 'transactions', 'imports', 'audit_log']

export type BackupInfo = Omit<BackupSummary, 'token'>

/**
 * Backups use SQLite's online backup API, so they are consistent even while the app is
 * running. A backup is a single self-contained database file.
 */
export async function createBackup(db: Db, destination: string): Promise<void> {
  const temp = `${destination}.partial`
  rmSync(temp, { force: true })
  await db.backup(temp)
  // The live database uses WAL; make the copy a single file with no -wal/-shm companions.
  const copy = new Database(temp)
  try {
    copy.pragma('journal_mode = DELETE')
  } finally {
    copy.close()
  }
  rmSync(destination, { force: true })
  copyFileSync(temp, destination)
  rmSync(temp, { force: true })
}

/** Check that a file is an intact R3N Ledger database this version can open, and summarise it. */
export function inspectBackup(path: string, latestSchema: number): BackupInfo {
  if (!existsSync(path)) throw new AppError('NOT_FOUND', 'The backup file no longer exists')
  let db: Database.Database
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
  } catch {
    throw new AppError('VALIDATION', 'That file is not an R3N Ledger backup')
  }
  try {
    let tables: Set<string>
    try {
      tables = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name))
    } catch {
      throw new AppError('VALIDATION', 'That file is not an R3N Ledger backup')
    }
    const missing = REQUIRED_TABLES.filter((t) => !tables.has(t))
    if (missing.length) throw new AppError('VALIDATION', 'That file is not an R3N Ledger backup')
    const check = db.pragma('quick_check', { simple: true })
    if (check !== 'ok') throw new AppError('VALIDATION', `The backup file is damaged (${String(check)})`)
    const version = (db.prepare(`SELECT MAX(version) AS v FROM schema_migrations`).get() as { v: number | null }).v ?? 0
    if (version > latestSchema) {
      throw new AppError('VALIDATION', 'This backup was made by a newer version of R3N Ledger. Update the app to restore it.')
    }
    const t = db.prepare(`SELECT COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last FROM transactions`).get() as { n: number; first: string | null; last: string | null }
    const accounts = (db.prepare(`SELECT COUNT(*) AS n FROM accounts`).get() as { n: number }).n
    const stat = statSync(path)
    return {
      fileName: basename(path),
      fileSize: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      schemaVersion: version,
      transactionCount: t.n,
      accountCount: accounts,
      firstDate: t.first,
      lastDate: t.last
    }
  } finally {
    db.close()
  }
}

/**
 * Backup and restore for the live database.
 *
 * Restoring first saves the current database to `safetyDir`, then closes it and copies the
 * backup over it. The caller must restart the app afterwards (the old connection is closed);
 * migrations bring an older backup up to date when it is next opened.
 */
export function createBackupService(deps: { db: Db; dbPath: string; latestSchema: number; safetyDir: string; onBackup?: (at: string) => void }) {
  const chosen = new Map<string, string>()

  return {
    /**
     * Daily safety copy in the data folder's backups folder: at most one per day, keeping the
     * newest `keep`. This guards against mistakes, not disk failure; it does not replace
     * backups kept elsewhere, so it doesn't count as the user's last backup.
     */
    async autoBackup(now = new Date(), keep = 7): Promise<string | null> {
      if (deps.dbPath === ':memory:') return null
      mkdirSync(deps.safetyDir, { recursive: true })
      const name = `auto-${now.toISOString().slice(0, 10)}.sqlite`
      const target = join(deps.safetyDir, name)
      if (existsSync(target)) return null
      await createBackup(deps.db, target)
      const autos = readdirSync(deps.safetyDir).filter((f) => /^auto-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort().reverse()
      for (const old of autos.slice(keep)) rmSync(join(deps.safetyDir, old), { force: true })
      return name
    },
    async backup(destination: string): Promise<void> {
      await createBackup(deps.db, destination)
      deps.onBackup?.(new Date().toISOString())
    },
    /** Register a file the user picked; returns a token and what it contains. */
    inspect(path: string): BackupSummary {
      const info = inspectBackup(path, deps.latestSchema)
      const token = randomUUID()
      chosen.set(token, path)
      return { token, ...info }
    },
    async restore(token: string): Promise<{ safetyFile: string }> {
      const source = chosen.get(token)
      if (!source) throw new AppError('NOT_FOUND', 'Choose the backup file again')
      inspectBackup(source, deps.latestSchema)
      if (deps.dbPath === ':memory:') throw new AppError('FORBIDDEN', 'Cannot restore into an in-memory database')

      mkdirSync(deps.safetyDir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const safetyFile = join(deps.safetyDir, `before-restore-${stamp}.sqlite`)
      await createBackup(deps.db, safetyFile)

      deps.db.close()
      for (const suffix of ['-wal', '-shm']) rmSync(`${deps.dbPath}${suffix}`, { force: true })
      copyFileSync(source, deps.dbPath)
      chosen.delete(token)
      return { safetyFile: basename(safetyFile) }
    }
  }
}

export type BackupService = ReturnType<typeof createBackupService>
