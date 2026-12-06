import type { Db } from '../db/connection'
import type { Rule, RuleAction, RuleCondition, RuleDraft } from '@shared/rules'

interface RuleRow {
  id: number
  name: string
  description: string | null
  priority: number
  match_mode: 'all' | 'any'
  is_enabled: number
  stop_processing: number
  match_count: number
  last_matched_at: string | null
  created_at: string
  updated_at: string
}

export function createRuleRepository(db: Db) {
  const conditionsStmt = db.prepare(
    `SELECT rule_id, field, operator, value, value2, case_sensitive FROM rule_conditions ORDER BY rule_id, sort_order, id`
  )
  const actionsStmt = db.prepare(`SELECT rule_id, action, value FROM rule_actions ORDER BY rule_id, sort_order, id`)
  const insertRule = db.prepare(
    `INSERT INTO rules (name, description, priority, match_mode, is_enabled, stop_processing)
     VALUES (@name, @description, @priority, @matchMode, @isEnabled, @stopProcessing)`
  )
  const updateRule = db.prepare(
    `UPDATE rules SET name = @name, description = @description, priority = @priority, match_mode = @matchMode,
       is_enabled = @isEnabled, stop_processing = @stopProcessing, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = @id`
  )
  const insertCondition = db.prepare(
    `INSERT INTO rule_conditions (rule_id, field, operator, value, value2, case_sensitive, sort_order)
     VALUES (@ruleId, @field, @operator, @value, @value2, @caseSensitive, @sortOrder)`
  )
  const insertAction = db.prepare(`INSERT INTO rule_actions (rule_id, action, value, sort_order) VALUES (@ruleId, @action, @value, @sortOrder)`)

  function list(): Rule[] {
    const rows = db.prepare(`SELECT * FROM rules ORDER BY priority, id`).all() as RuleRow[]
    const conditions = new Map<number, RuleCondition[]>()
    for (const c of conditionsStmt.all() as { rule_id: number; field: RuleCondition['field']; operator: RuleCondition['operator']; value: string; value2: string | null; case_sensitive: number }[]) {
      const list = conditions.get(c.rule_id) ?? []
      list.push({ field: c.field, operator: c.operator, value: c.value, value2: c.value2, caseSensitive: c.case_sensitive === 1 })
      conditions.set(c.rule_id, list)
    }
    const actions = new Map<number, RuleAction[]>()
    for (const a of actionsStmt.all() as { rule_id: number; action: RuleAction['action']; value: string | null }[]) {
      const list = actions.get(a.rule_id) ?? []
      list.push({ action: a.action, value: a.value })
      actions.set(a.rule_id, list)
    }
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      priority: r.priority,
      matchMode: r.match_mode,
      isEnabled: r.is_enabled === 1,
      stopProcessing: r.stop_processing === 1,
      matchCount: r.match_count,
      lastMatchedAt: r.last_matched_at,
      conditions: conditions.get(r.id) ?? [],
      actions: actions.get(r.id) ?? [],
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }))
  }

  function writeChildren(ruleId: number, draft: RuleDraft) {
    db.prepare(`DELETE FROM rule_conditions WHERE rule_id = ?`).run(ruleId)
    db.prepare(`DELETE FROM rule_actions WHERE rule_id = ?`).run(ruleId)
    draft.conditions.forEach((c, i) =>
      insertCondition.run({ ruleId, field: c.field, operator: c.operator, value: c.value.trim(), value2: c.value2, caseSensitive: c.caseSensitive ? 1 : 0, sortOrder: i })
    )
    draft.actions.forEach((a, i) => insertAction.run({ ruleId, action: a.action, value: a.value === null ? null : a.value.trim(), sortOrder: i }))
  }

  const params = (d: RuleDraft) => ({
    name: d.name,
    description: d.description,
    priority: d.priority,
    matchMode: d.matchMode,
    isEnabled: d.isEnabled ? 1 : 0,
    stopProcessing: d.stopProcessing ? 1 : 0
  })

  return {
    list,
    get: (id: number) => list().find((r) => r.id === id),
    insert(draft: RuleDraft): number {
      const id = Number(insertRule.run(params(draft)).lastInsertRowid)
      writeChildren(id, draft)
      return id
    },
    update(id: number, draft: RuleDraft): boolean {
      const changed = updateRule.run({ ...params(draft), id }).changes > 0
      if (changed) writeChildren(id, draft)
      return changed
    },
    delete: (id: number) => db.prepare(`DELETE FROM rules WHERE id = ?`).run(id).changes > 0,
    setEnabled: (id: number, enabled: boolean) =>
      db.prepare(`UPDATE rules SET is_enabled = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(enabled ? 1 : 0, id).changes > 0,
    setPriority: (id: number, priority: number) => db.prepare(`UPDATE rules SET priority = ? WHERE id = ?`).run(priority, id),
    recordMatches(counts: Map<number, number>) {
      const stmt = db.prepare(
        `UPDATE rules SET match_count = match_count + ?, last_matched_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
      )
      for (const [id, n] of counts) if (n > 0) stmt.run(n, id)
    },
    maxPriority: () => (db.prepare(`SELECT COALESCE(MAX(priority), 0) AS p FROM rules`).get() as { p: number }).p
  }
}

export type RuleRepository = ReturnType<typeof createRuleRepository>
