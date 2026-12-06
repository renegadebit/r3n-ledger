import type { Db } from '../db/connection'
import type { ImportProfile } from '@shared/domain'

interface ImportProfileRow {
  id: number
  name: string
  institution: string | null
  file_type: 'csv' | 'xlsx'
  config: string
  is_builtin: number
  created_at: string
  updated_at: string
}

const toProfile = (r: ImportProfileRow): ImportProfile => ({
  id: r.id,
  name: r.name,
  institution: r.institution,
  fileType: r.file_type,
  isBuiltin: r.is_builtin === 1,
  config: JSON.parse(r.config) as unknown,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export function createImportProfileRepository(db: Db) {
  const listStmt = db.prepare<[], ImportProfileRow>(`SELECT * FROM import_profiles ORDER BY is_builtin DESC, name`)
  const getStmt = db.prepare<[number], ImportProfileRow>(`SELECT * FROM import_profiles WHERE id = ?`)
  const insertStmt = db.prepare(
    `INSERT INTO import_profiles (name, institution, file_type, config) VALUES (@name, @institution, @fileType, @config)`
  )
  const updateStmt = db.prepare(
    `UPDATE import_profiles SET name = @name, institution = @institution, file_type = @fileType, config = @config,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = @id AND is_builtin = 0`
  )
  type Write = { name: string; institution: string | null; fileType: 'csv' | 'xlsx'; config: unknown }
  return {
    list: (): ImportProfile[] => listStmt.all().map(toProfile),
    get: (id: number): ImportProfile | undefined => {
      const row = getStmt.get(id)
      return row ? toProfile(row) : undefined
    },
    insert: (p: Write): number => Number(insertStmt.run({ ...p, config: JSON.stringify(p.config) }).lastInsertRowid),
    /** Built-in profiles are read-only; returns false if nothing was updated. */
    update: (id: number, p: Write): boolean => updateStmt.run({ ...p, id, config: JSON.stringify(p.config) }).changes > 0
  }
}

export type ImportProfileRepository = ReturnType<typeof createImportProfileRepository>
