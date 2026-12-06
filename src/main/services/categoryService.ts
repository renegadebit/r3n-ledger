import type { Db } from '../db/connection'
import type { CategorySaveInput, CategoryUsage, categorySaveSchema } from '@shared/accounts'
import type { Category } from '@shared/domain'
import type { z } from 'zod'
import { AppError, notFound, translateDbError } from '../errors'
import type { CategoryRepository } from '../repositories/categoryRepository'
import type { AuditService } from './auditService'
import { diffFields } from './auditService'

type CategorySave = z.output<typeof categorySaveSchema>
export type { CategorySaveInput }

/**
 * Editing the category tree. Invariants:
 * - a category's kind always matches its top-level ancestor's (children follow a parent's kind change);
 * - no cycles;
 * - a category in use cannot be deleted (deactivate it instead), so history is never orphaned.
 */
export function createCategoryService(db: Db, repo: CategoryRepository, audit: AuditService) {
  const save = db.transaction((input: CategorySave): Category => {
    const { id, ...fields } = input
    if (fields.parentId !== null) {
      const parent = repo.get(fields.parentId)
      if (!parent) throw notFound('Category', fields.parentId)
      if (id !== undefined && (fields.parentId === id || repo.descendants(id).includes(fields.parentId))) {
        throw new AppError('VALIDATION', 'A category cannot be moved inside itself')
      }
      if (parent.kind !== fields.kind) {
        throw new AppError('VALIDATION', `Subcategories of “${parent.name}” must be ${kindLabel(parent.kind)} categories`)
      }
    }

    if (id === undefined) {
      const newId = repo.insert(fields)
      audit.record({ entityType: 'category', entityId: newId, action: 'create', changes: diffFields(undefined, fields) })
      return repo.get(newId)!
    }

    const before = repo.get(id)
    if (!before) throw notFound('Category', id)
    repo.update(id, fields)
    const descendants = repo.descendants(id)
    if (before.kind !== fields.kind) for (const d of descendants) repo.setKind(d, fields.kind)
    const after = repo.get(id)!
    audit.record({
      entityType: 'category',
      entityId: id,
      action: 'update',
      changes: { ...diffFields(before, after, ['updatedAt', 'createdAt']), ...(before.kind !== fields.kind && descendants.length ? { descendantsKindChanged: descendants.length } : {}) }
    })
    return after
  })

  const remove = db.transaction((id: number): void => {
    const category = repo.get(id)
    if (!category) throw notFound('Category', id)
    if (repo.descendants(id).length) throw new AppError('CONFLICT', `“${category.name}” has subcategories. Move or delete them first.`)
    const usage = repo.usage().find((u) => u.categoryId === id)
    const uses = usage ? describeUsage(usage) : ''
    if (uses) throw new AppError('CONFLICT', `“${category.name}” is used by ${uses}. Recategorise those first, or make the category inactive instead.`)
    repo.delete(id)
    audit.record({ entityType: 'category', entityId: id, action: 'delete', changes: { ...category } })
  })

  const wrap =
    <A extends unknown[], R>(fn: (...args: A) => R) =>
    (...args: A): R => {
      try {
        return fn(...args)
      } catch (err) {
        throw translateDbError(err)
      }
    }

  return {
    list: (): Category[] => repo.list(),
    usage: (): CategoryUsage[] => repo.usage(),
    save: wrap((input: CategorySave): Category => save(input)),
    delete: wrap((id: number): void => remove(id))
  }
}

const kindLabel = (k: Category['kind']) => ({ income: 'income', expense: 'expense', non_business: 'non-business' })[k]

function describeUsage(u: CategoryUsage): string {
  const parts: string[] = []
  const add = (n: number, one: string) => n && parts.push(`${n} ${one}${n === 1 ? '' : 's'}`)
  add(u.transactions, 'transaction')
  add(u.allocations, 'split part')
  add(u.adjustments, 'adjustment')
  add(u.rules, 'rule')
  return parts.join(', ')
}

export type CategoryService = ReturnType<typeof createCategoryService>
