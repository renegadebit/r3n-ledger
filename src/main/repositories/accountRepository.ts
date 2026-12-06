import type { Db } from '../db/connection'
import type { Account, AccountType } from '@shared/domain'

interface AccountRow {
  id: number
  name: string
  institution: string | null
  account_type: AccountType
  currency: string
  account_identifier: string | null
  default_business_id: number | null
  default_import_profile_id: number | null
  opening_balance_minor: number
  opening_balance_date: string | null
  is_active: number
  notes: string | null
  created_at: string
  updated_at: string
}

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  institution: r.institution,
  accountType: r.account_type,
  currency: r.currency,
  accountIdentifier: r.account_identifier,
  defaultBusinessId: r.default_business_id,
  defaultImportProfileId: r.default_import_profile_id,
  openingBalanceMinor: r.opening_balance_minor,
  openingBalanceDate: r.opening_balance_date,
  isActive: r.is_active === 1,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

export type AccountWrite = Omit<Account, 'id' | 'createdAt' | 'updatedAt'>

const COLUMNS = `name = @name, institution = @institution, account_type = @accountType, currency = @currency,
  account_identifier = @accountIdentifier, default_business_id = @defaultBusinessId,
  default_import_profile_id = @defaultImportProfileId, opening_balance_minor = @openingBalanceMinor,
  opening_balance_date = @openingBalanceDate, is_active = @isActive, notes = @notes`

export function createAccountRepository(db: Db) {
  const listStmt = db.prepare<[], AccountRow>(`SELECT * FROM accounts ORDER BY is_active DESC, name`)
  const getStmt = db.prepare<[number], AccountRow>(`SELECT * FROM accounts WHERE id = ?`)
  const insertStmt = db.prepare(
    `INSERT INTO accounts (name, institution, account_type, currency, account_identifier, default_business_id,
       default_import_profile_id, opening_balance_minor, opening_balance_date, is_active, notes)
     VALUES (@name, @institution, @accountType, @currency, @accountIdentifier, @defaultBusinessId,
       @defaultImportProfileId, @openingBalanceMinor, @openingBalanceDate, @isActive, @notes)`
  )
  const updateStmt = db.prepare(
    `UPDATE accounts SET ${COLUMNS}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = @id`
  )
  const params = (a: AccountWrite) => ({ ...a, isActive: a.isActive ? 1 : 0 })

  return {
    list: (): Account[] => listStmt.all().map(toAccount),
    get: (id: number): Account | undefined => {
      const row = getStmt.get(id)
      return row ? toAccount(row) : undefined
    },
    insert: (a: AccountWrite): number => Number(insertStmt.run(params(a)).lastInsertRowid),
    update: (id: number, a: AccountWrite): boolean => updateStmt.run({ ...params(a), id }).changes > 0
  }
}

export type AccountRepository = ReturnType<typeof createAccountRepository>
