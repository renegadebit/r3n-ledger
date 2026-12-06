import type { Db } from '../db/connection'
import type { Category, CategoryKind } from '@shared/domain'

interface CategoryRow {
  id: number
  parent_id: number | null
  name: string
  kind: CategoryKind
  sa_category: string | null
  default_allowable_bp: number
  description: string | null
  is_active: number
  sort_order: number
  created_at: string
  updated_at: string
}

const toCategory = (r: CategoryRow): Category => ({
  id: r.id,
  parentId: r.parent_id,
  name: r.name,
  kind: r.kind,
  saCategory: r.sa_category,
  defaultAllowableBp: r.default_allowable_bp,
  description: r.description,
  isActive: r.is_active === 1,
  sortOrder: r.sort_order,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export interface CategoryWrite {
  parentId: number | null
  name: string
  kind: CategoryKind
  saCategory: string | null
  defaultAllowableBp: number
  description: string | null
  isActive: boolean
}

export function createCategoryRepository(db: Db) {
  const listStmt = db.prepare<[], CategoryRow>(`SELECT * FROM categories ORDER BY sort_order, name`)
  const getStmt = db.prepare<[number], CategoryRow>(`SELECT * FROM categories WHERE id = ?`)
  const nextSortStmt = db.prepare<{ parentId: number | null }, { n: number }>(
    `SELECT COALESCE(MAX(sort_order) + 1, 0) AS n FROM categories WHERE parent_id IS @parentId`
  )
  const insertStmt = db.prepare(
    `INSERT INTO categories (parent_id, name, kind, sa_category, default_allowable_bp, description, is_active, sort_order)
     VALUES (@parentId, @name, @kind, @saCategory, @defaultAllowableBp, @description, @isActive, @sortOrder)`
  )
  const updateStmt = db.prepare(
    `UPDATE categories SET parent_id = @parentId, name = @name, kind = @kind, sa_category = @saCategory,
       default_allowable_bp = @defaultAllowableBp, description = @description, is_active = @isActive,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = @id`
  )
  const descendantsStmt = db.prepare<[number], { id: number }>(
    `WITH RECURSIVE sub(id) AS (SELECT id FROM categories WHERE parent_id = ? UNION ALL
       SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id) SELECT id FROM sub`
  )
  const setKindStmt = db.prepare<[string, number]>(
    `UPDATE categories SET kind = ?, sa_category = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
  )
  const usageStmt = db.prepare<[], { categoryId: number; transactions: number; allocations: number; adjustments: number; rules: number }>(`
    SELECT c.id AS categoryId,
      (SELECT COUNT(*) FROM transactions t WHERE t.category_id = c.id) AS transactions,
      (SELECT COUNT(*) FROM transaction_allocations a WHERE a.category_id = c.id) AS allocations,
      (SELECT COUNT(*) FROM adjustments d WHERE d.category_id = c.id) AS adjustments,
      (SELECT COUNT(DISTINCT r.rule_id) FROM rule_actions r WHERE r.action = 'set_category' AND r.value = CAST(c.id AS TEXT)) AS rules
    FROM categories c`)
  const deleteStmt = db.prepare<[number]>(`DELETE FROM categories WHERE id = ?`)
  const params = (c: CategoryWrite) => ({ ...c, isActive: c.isActive ? 1 : 0 })

  return {
    list: (): Category[] => listStmt.all().map(toCategory),
    get(id: number): Category | undefined {
      const row = getStmt.get(id)
      return row ? toCategory(row) : undefined
    },
    insert: (c: CategoryWrite): number =>
      Number(insertStmt.run({ ...params(c), sortOrder: nextSortStmt.get({ parentId: c.parentId })!.n }).lastInsertRowid),
    update: (id: number, c: CategoryWrite): void => void updateStmt.run({ ...params(c), id }),
    /** Ids of all categories below this one. */
    descendants: (id: number): number[] => descendantsStmt.all(id).map((r) => r.id),
    /** Change kind; the old Self Assessment mapping no longer fits, so it is cleared. */
    setKind: (id: number, kind: CategoryKind): void => void setKindStmt.run(kind, id),
    usage: () => usageStmt.all(),
    delete: (id: number): void => void deleteStmt.run(id)
  }
}

export type CategoryRepository = ReturnType<typeof createCategoryRepository>
