import type { Db } from '../db/connection'

export type AuditSource = 'user' | 'rule' | 'import' | 'system'

export interface AuditEntry {
  entityType: string
  entityId: number | null
  action: string
  source?: AuditSource
  ruleId?: number | null
  changes?: Record<string, unknown> | null
  batchId?: string | null
}

/** Compute {field: [before, after]} for fields that differ. */
export function diffFields<T extends object>(before: T | undefined, after: T, ignore: (keyof T)[] = []): Record<string, [unknown, unknown]> {
  const changes: Record<string, [unknown, unknown]> = {}
  for (const key of Object.keys(after) as (keyof T)[]) {
    if (ignore.includes(key)) continue
    const a = before ? before[key] : undefined
    const b = after[key]
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key as string] = [a ?? null, b ?? null]
  }
  return changes
}

export function createAuditService(db: Db) {
  const insert = db.prepare(
    `INSERT INTO audit_log (entity_type, entity_id, action, source, rule_id, changes, batch_id)
     VALUES (@entityType, @entityId, @action, @source, @ruleId, @changes, @batchId)`
  )
  return {
    record(entry: AuditEntry): void {
      insert.run({
        entityType: entry.entityType,
        entityId: entry.entityId,
        action: entry.action,
        source: entry.source ?? 'user',
        ruleId: entry.ruleId ?? null,
        changes: entry.changes ? JSON.stringify(entry.changes) : null,
        batchId: entry.batchId ?? null
      })
    }
  }
}

export type AuditService = ReturnType<typeof createAuditService>
