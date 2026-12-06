import type { Db } from '../db/connection'
import type { Business } from '@shared/domain'
import { businessSaveSchema } from '@shared/schemas'
import type { z } from 'zod'
import type { BusinessRepository } from '../repositories/businessRepository'
import type { AuditService } from './auditService'
import { diffFields } from './auditService'
import { notFound, translateDbError } from '../errors'

type BusinessSave = z.output<typeof businessSaveSchema>

export function createBusinessService(db: Db, repo: BusinessRepository, audit: AuditService) {
  const save = db.transaction((input: BusinessSave): Business => {
    const { id, ...fields } = input
    if (id === undefined) {
      const newId = repo.insert(fields)
      const created = repo.get(newId)!
      audit.record({ entityType: 'business', entityId: newId, action: 'create', changes: diffFields(undefined, fields) })
      return created
    }
    const before = repo.get(id)
    if (!before) throw notFound('Business', id)
    repo.update(id, fields)
    const after = repo.get(id)!
    audit.record({ entityType: 'business', entityId: id, action: 'update', changes: diffFields(before, after, ['updatedAt']) })
    return after
  })

  return {
    list: () => repo.list(),
    save: (input: BusinessSave) => {
      try {
        return save(input)
      } catch (err) {
        throw translateDbError(err)
      }
    }
  }
}
