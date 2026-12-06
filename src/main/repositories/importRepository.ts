import type { Db } from '../db/connection'
import type { ImportRecord } from '@shared/domain'

interface ImportRow {
  id: number
  account_id: number
  account_name: string
  profile_id: number | null
  file_name: string
  status: 'completed' | 'rolled_back'
  row_count: number
  imported_count: number
  duplicate_count: number
  skipped_count: number
  date_from: string | null
  date_to: string | null
  created_at: string
  rolled_back_at: string | null
  reviewed_count: number
}

const toRecord = (r: ImportRow): ImportRecord => ({
  id: r.id,
  accountId: r.account_id,
  accountName: r.account_name,
  profileId: r.profile_id,
  fileName: r.file_name,
  status: r.status,
  rowCount: r.row_count,
  importedCount: r.imported_count,
  duplicateCount: r.duplicate_count,
  skippedCount: r.skipped_count,
  dateFrom: r.date_from,
  dateTo: r.date_to,
  createdAt: r.created_at,
  rolledBackAt: r.rolled_back_at,
  reviewedCount: r.reviewed_count
})

const SELECT = `
  SELECT i.*, a.name AS account_name,
    (SELECT COUNT(*) FROM transactions t WHERE t.import_id = i.id AND t.status = 'reviewed') AS reviewed_count
  FROM imports i JOIN accounts a ON a.id = i.account_id`

export interface ImportInsert {
  accountId: number
  profileId: number | null
  fileName: string
  fileHash: string
  fileSize: number
  options: string
}

export function createImportRepository(db: Db) {
  const insertStmt = db.prepare(
    `INSERT INTO imports (account_id, profile_id, file_name, file_hash, file_size, options)
     VALUES (@accountId, @profileId, @fileName, @fileHash, @fileSize, @options)`
  )
  const finishStmt = db.prepare(
    `UPDATE imports SET row_count = @rowCount, imported_count = @importedCount, duplicate_count = @duplicateCount,
       skipped_count = @skippedCount, date_from = @dateFrom, date_to = @dateTo WHERE id = @id`
  )
  return {
    insert: (i: ImportInsert): number => Number(insertStmt.run(i).lastInsertRowid),
    finish: (id: number, s: { rowCount: number; importedCount: number; duplicateCount: number; skippedCount: number; dateFrom: string | null; dateTo: string | null }) =>
      finishStmt.run({ ...s, id }),
    list: (): ImportRecord[] => (db.prepare(`${SELECT} ORDER BY i.created_at DESC, i.id DESC`).all() as ImportRow[]).map(toRecord),
    get: (id: number): ImportRecord | undefined => {
      const row = db.prepare(`${SELECT} WHERE i.id = ?`).get(id) as ImportRow | undefined
      return row ? toRecord(row) : undefined
    },
    transactionIds: (id: number): number[] =>
      (db.prepare(`SELECT id FROM transactions WHERE import_id = ?`).all(id) as { id: number }[]).map((r) => r.id),
    markRolledBack: (id: number) =>
      db.prepare(`UPDATE imports SET status = 'rolled_back', rolled_back_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(id),
    previousImportOfHash: (accountId: number, hash: string) =>
      db.prepare(`SELECT id, created_at FROM imports WHERE account_id = ? AND file_hash = ? AND status = 'completed' ORDER BY id DESC LIMIT 1`)
        .get(accountId, hash) as { id: number; created_at: string } | undefined
  }
}

export type ImportRepository = ReturnType<typeof createImportRepository>
