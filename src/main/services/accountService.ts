import type { Db } from '../db/connection'
import type { Account } from '@shared/domain'
import { accountSaveSchema } from '@shared/schemas'
import type { z } from 'zod'
import type { AccountRepository } from '../repositories/accountRepository'
import type { AuditService } from './auditService'
import { diffFields } from './auditService'
import { notFound, translateDbError } from '../errors'

type AccountSave = z.output<typeof accountSaveSchema>

export function createAccountService(db: Db, repo: AccountRepository, audit: AuditService) {
  const save = db.transaction((input: AccountSave): Account => {
    const { id, ...fields } = input
    if (id === undefined) {
      const newId = repo.insert(fields)
      audit.record({ entityType: 'account', entityId: newId, action: 'create', changes: diffFields(undefined, fields) })
      return repo.get(newId)!
    }
    const before = repo.get(id)
    if (!before) throw notFound('Account', id)
    repo.update(id, fields)
    const after = repo.get(id)!
    audit.record({ entityType: 'account', entityId: id, action: 'update', changes: diffFields(before, after, ['updatedAt']) })
    return after
  })

  return {
    list: () => repo.list(),
    save: (input: AccountSave) => {
      try {
        return save(input)
      } catch (err) {
        throw translateDbError(err)
      }
    }
  }
}
