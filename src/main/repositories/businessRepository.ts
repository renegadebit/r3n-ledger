import type { Db } from '../db/connection'
import type { Business } from '@shared/domain'

interface BusinessRow {
  id: number
  name: string
  description: string | null
  is_active: number
  sort_order: number
  created_at: string
  updated_at: string
}

const toBusiness = (r: BusinessRow): Business => ({
  id: r.id,
  name: r.name,
  description: r.description,
  isActive: r.is_active === 1,
  sortOrder: r.sort_order,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export interface BusinessWrite {
  name: string
  description: string | null
  isActive: boolean
  sortOrder: number
}

export function createBusinessRepository(db: Db) {
  const listStmt = db.prepare<[], BusinessRow>(`SELECT * FROM businesses ORDER BY sort_order, name`)
  const getStmt = db.prepare<[number], BusinessRow>(`SELECT * FROM businesses WHERE id = ?`)
  const insertStmt = db.prepare(
    `INSERT INTO businesses (name, description, is_active, sort_order) VALUES (@name, @description, @isActive, @sortOrder)`
  )
  const updateStmt = db.prepare(
    `UPDATE businesses SET name = @name, description = @description, is_active = @isActive, sort_order = @sortOrder,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = @id`
  )
  const params = (b: BusinessWrite) => ({ ...b, isActive: b.isActive ? 1 : 0 })

  return {
    list: (): Business[] => listStmt.all().map(toBusiness),
    get: (id: number): Business | undefined => {
      const row = getStmt.get(id)
      return row ? toBusiness(row) : undefined
    },
    insert: (b: BusinessWrite): number => Number(insertStmt.run(params(b)).lastInsertRowid),
    update: (id: number, b: BusinessWrite): boolean => updateStmt.run({ ...params(b), id }).changes > 0
  }
}

export type BusinessRepository = ReturnType<typeof createBusinessRepository>
