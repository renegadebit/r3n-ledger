import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { getSchemaVersion, LATEST_SCHEMA_VERSION, MIGRATIONS, runMigrations, SchemaTooNewError } from '../src/main/db/migrate'
import { makeContext } from './helpers'
import { SA_CATEGORIES } from '../src/shared/selfAssessment'

const open: Database.Database[] = []
const fresh = () => {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  open.push(db)
  return db
}
afterEach(() => open.splice(0).forEach((db) => db.close()))

const EXPECTED_TABLES = [
  'accounts', 'adjustments', 'audit_log', 'businesses', 'categories', 'import_profiles', 'imports',
  'merchant_aliases', 'merchants', 'rule_actions', 'rule_conditions', 'rules', 'schema_migrations',
  'settings', 'transaction_allocations', 'transactions'
]

describe('migrations', () => {
  it('creates every table and reaches the latest version', () => {
    const db = fresh()
    expect(runMigrations(db)).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION })
    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`).all() as { name: string }[])
      .map((r) => r.name)
    expect(tables).toEqual(EXPECTED_TABLES)
  })

  it('is idempotent', () => {
    const db = fresh()
    runMigrations(db)
    expect(runMigrations(db)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION })
    expect((db.prepare('SELECT COUNT(*) AS n FROM businesses').get() as { n: number }).n).toBe(1)
  })

  it('refuses a database from a newer app version', () => {
    const db = fresh()
    runMigrations(db)
    db.prepare(`INSERT INTO schema_migrations (version, name) VALUES (999, 'future')`).run()
    expect(() => runMigrations(db)).toThrow(SchemaTooNewError)
  })

  it('rolls back a failing migration completely', () => {
    const db = fresh()
    runMigrations(db, MIGRATIONS.slice(0, 1))
    const broken = [...MIGRATIONS.slice(0, 1), { version: 2, name: 'broken', up: `CREATE TABLE half (x INTEGER); SELECT * FROM no_such_table;` }]
    expect(() => runMigrations(db, broken)).toThrow()
    expect(getSchemaVersion(db)).toBe(1)
    expect(db.prepare(`SELECT 1 FROM sqlite_master WHERE name='half'`).get()).toBeUndefined()
  })

  it('seeds default categories, a business and built-in import profiles', () => {
    const { repos } = makeContext()
    const cats = repos.categories.list()
    expect(cats.find((c) => c.name === 'Sales income')?.saCategory).toBe('turnover')
    expect(cats.find((c) => c.name === 'Entertainment')?.defaultAllowableBp).toBe(0)
    expect(cats.find((c) => c.name === 'Personal spending')?.kind).toBe('non_business')
    for (const name of ['Postage', 'Packaging', 'Hosting', 'Domains', 'Home working', 'Other expenses']) {
      expect(cats.some((c) => c.name === name)).toBe(true)
    }
    // Every child's parent exists
    const ids = new Set(cats.map((c) => c.id))
    expect(cats.every((c) => c.parentId === null || ids.has(c.parentId))).toBe(true)
    expect(repos.businesses.list()).toHaveLength(1)
    expect(repos.importProfiles.list().map((p) => p.name)).toContain('Starling Bank (CSV)')
  })

  it('covers every Self Assessment reporting heading and keeps personal costs out of profit', () => {
    const db = fresh()
    runMigrations(db)
    const rows = db.prepare('SELECT name, kind, sa_category, default_allowable_bp FROM categories').all() as
      { name: string; kind: string; sa_category: string | null; default_allowable_bp: number }[]
    for (const line of SA_CATEGORIES) {
      expect(rows.some((row) => row.sa_category === line.code), line.code).toBe(true)
    }
    expect(rows.find((row) => row.name === 'Subcontract labour')?.sa_category).toBe('staff_costs')
    expect(rows.find((row) => row.name === 'Construction subcontractors')?.sa_category).toBe('subcontractors')
    expect(rows.find((row) => row.name === 'Equipment repairs and maintenance')?.sa_category).toBe('repairs')
    for (const name of ['Income Tax payments', 'Personal National Insurance', 'Personal pension contributions', 'Loan principal repayments', 'Fines and penalties', 'Everyday clothing']) {
      expect(rows.find((row) => row.name === name)).toMatchObject({ kind: 'non_business', sa_category: null, default_allowable_bp: 0 })
    }
  })

  it('upgrades existing ledgers without changing categories, transactions or rule references', () => {
    const db = fresh()
    runMigrations(db, MIGRATIONS.slice(0, 3))
    db.exec(`UPDATE categories SET name = 'My hosting', default_allowable_bp = 7000 WHERE name = 'Hosting';
      INSERT INTO categories (name, kind, default_allowable_bp, is_active, description)
        VALUES ('phone and mobile', 'expense', 4500, 0, 'Keep my own category');
      INSERT INTO accounts (name) VALUES ('Test bank');
      INSERT INTO transactions (account_id, date, amount_minor, original_description, category_id, status)
        SELECT 1, '2025-05-01', -1000, 'Synthetic payment', id, 'reviewed' FROM categories WHERE name = 'My hosting';
      INSERT INTO rules (name) VALUES ('My rule');
      INSERT INTO rule_actions (rule_id, action, value)
        SELECT 1, 'set_category', CAST(id AS TEXT) FROM categories WHERE name = 'My hosting';`)
    const before = db.prepare('SELECT * FROM categories ORDER BY id').all() as { id: number }[]
    const transactions = db.prepare('SELECT * FROM transactions').all()
    const rules = db.prepare('SELECT * FROM rule_actions').all()
    expect(runMigrations(db)).toEqual({ from: 3, to: 4 })
    expect(db.prepare('SELECT * FROM categories WHERE id <= ? ORDER BY id').all(before.at(-1)!.id)).toEqual(before)
    expect(db.prepare("SELECT COUNT(*) AS n FROM categories WHERE name = 'Phone and mobile' COLLATE NOCASE").get()).toEqual({ n: 1 })
    expect(db.prepare('SELECT * FROM transactions').all()).toEqual(transactions)
    expect(db.prepare('SELECT * FROM rule_actions').all()).toEqual(rules)
    const count = db.prepare('SELECT COUNT(*) AS n FROM categories').get()
    runMigrations(db)
    expect(db.prepare('SELECT COUNT(*) AS n FROM categories').get()).toEqual(count)
  })

  it('does not add expense children beneath a conflicting custom parent kind', () => {
    const db = fresh()
    runMigrations(db, MIGRATIONS.slice(0, 3))
    db.exec("INSERT INTO categories (name, kind) VALUES ('Travel and vehicles', 'income')")
    runMigrations(db)
    expect(db.prepare("SELECT 1 FROM categories WHERE name = 'Fuel'").get()).toBeUndefined()
    expect(db.prepare("SELECT kind FROM categories WHERE name = 'Travel and vehicles'").get()).toEqual({ kind: 'income' })
  })
})

describe('schema constraints', () => {
  it('enforces foreign keys', () => {
    const { db } = makeContext()
    expect(() =>
      db.prepare(`INSERT INTO transactions (account_id, date, amount_minor, original_description) VALUES (999, '2025-05-01', 100, 'x')`).run()
    ).toThrow(/FOREIGN KEY/)
  })

  it('stores amounts as integers and rejects invalid percentages and treatments', () => {
    const { db } = makeContext()
    db.prepare(`INSERT INTO accounts (name) VALUES ('Test')`).run()
    const insert = db.prepare(
      `INSERT INTO transactions (account_id, date, amount_minor, original_description, allowable_bp, treatment) VALUES (1, '2025-05-01', ?, 'x', ?, ?)`
    )
    expect(() => insert.run(100, 10001, 'normal')).toThrow(/CHECK/)
    expect(() => insert.run(100, 5000, 'bogus')).toThrow(/CHECK/)
    insert.run(-1999, 5000, 'personal')
    expect(db.prepare(`SELECT typeof(amount_minor) AS t FROM transactions`).get()).toEqual({ t: 'integer' })
  })

  it('allows genuinely identical transactions via dedupe_seq but blocks re-inserting the same occurrence', () => {
    const { db } = makeContext()
    db.prepare(`INSERT INTO accounts (name) VALUES ('Test')`).run()
    const insert = db.prepare(
      `INSERT INTO transactions (account_id, date, amount_minor, original_description, dedupe_key, dedupe_seq) VALUES (1, '2025-05-01', -350, 'COFFEE', 'k', ?)`
    )
    insert.run(0)
    insert.run(1) // second identical coffee on the same day
    expect(() => insert.run(1)).toThrow(/UNIQUE/)
  })

  it('cascades allocations when a transaction is deleted', () => {
    const { db } = makeContext()
    db.prepare(`INSERT INTO accounts (name) VALUES ('Test')`).run()
    db.prepare(`INSERT INTO transactions (account_id, date, amount_minor, original_description) VALUES (1, '2025-05-01', -1000, 'x')`).run()
    db.prepare(`INSERT INTO transaction_allocations (transaction_id, amount_minor) VALUES (1, -600), (1, -400)`).run()
    db.prepare(`DELETE FROM transactions WHERE id = 1`).run()
    expect(db.prepare(`SELECT COUNT(*) AS n FROM transaction_allocations`).get()).toEqual({ n: 0 })
  })
})
