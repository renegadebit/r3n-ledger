import type { Db } from '../db/connection'

export interface MerchantSummary {
  id: number
  name: string
  aliases: string[]
  transactionCount: number
}

export function createMerchantRepository(db: Db) {
  const byName = db.prepare<[string], { id: number }>(`SELECT id FROM merchants WHERE name = ? COLLATE NOCASE`)
  const insert = db.prepare(`INSERT INTO merchants (name) VALUES (?)`)
  const aliasLookup = db.prepare<[string], { merchant_id: number }>(`SELECT merchant_id FROM merchant_aliases WHERE alias = ? COLLATE NOCASE`)
  const insertAlias = db.prepare(`INSERT INTO merchant_aliases (merchant_id, alias, source) VALUES (?, ?, ?) ON CONFLICT(alias) DO NOTHING`)

  return {
    /** Find a merchant by name (case-insensitive), creating it if needed. */
    ensure(name: string): number {
      const clean = name.replace(/\s+/g, ' ').trim()
      const found = byName.get(clean)
      return found ? found.id : Number(insert.run(clean).lastInsertRowid)
    },
    /** Map a raw counterparty/description to a merchant. Existing aliases are left alone. */
    addAlias(merchantId: number, alias: string, source: 'manual' | 'rule' | 'import'): void {
      const clean = alias.replace(/\s+/g, ' ').trim()
      if (clean) insertAlias.run(merchantId, clean, source)
    },
    /** Merchant for a raw counterparty/description, via aliases. */
    resolveAlias(raw: string | null | undefined): number | null {
      if (!raw) return null
      return aliasLookup.get(raw.replace(/\s+/g, ' ').trim())?.merchant_id ?? null
    },
    list(): MerchantSummary[] {
      const rows = db
        .prepare(
          `SELECT m.id, m.name,
             (SELECT group_concat(alias, char(31)) FROM merchant_aliases a WHERE a.merchant_id = m.id) AS aliases,
             (SELECT COUNT(*) FROM transactions t WHERE t.merchant_id = m.id) AS transactionCount
           FROM merchants m ORDER BY m.name COLLATE NOCASE`
        )
        .all() as { id: number; name: string; aliases: string | null; transactionCount: number }[]
      return rows.map((r) => ({ ...r, aliases: r.aliases ? r.aliases.split('\u001f') : [] }))
    },
    rename: (id: number, name: string) =>
      db.prepare(`UPDATE merchants SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(name.trim(), id).changes > 0,
    get: (id: number) => db.prepare(`SELECT id, name FROM merchants WHERE id = ?`).get(id) as { id: number; name: string } | undefined
  }
}

export type MerchantRepository = ReturnType<typeof createMerchantRepository>
