import type { Db } from '../db/connection'
import type { AppSettings } from '@shared/domain'
import type { SettingsUpdate } from '@shared/schemas'
import { currentTaxYear } from '@shared/taxYear'

export function defaultSettings(): AppSettings {
  return { theme: 'system', sidebarCollapsed: false, selectedTaxYear: currentTaxYear(), baseCurrency: 'GBP', lastBackupAt: null, checkForUpdates: true }
}

export function createSettingsRepository(db: Db) {
  const selectAll = db.prepare<[], { key: string; value: string }>(`SELECT key, value FROM settings`)
  const upsert = db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )

  function getAll(): AppSettings {
    const settings: Record<string, unknown> = { ...defaultSettings() }
    for (const row of selectAll.all()) {
      try {
        settings[row.key] = JSON.parse(row.value)
      } catch {
        // Ignore corrupt values; the default remains in place.
      }
    }
    return settings as unknown as AppSettings
  }

  const updateTx = db.transaction((patch: SettingsUpdate): AppSettings => {
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) upsert.run(key, JSON.stringify(value))
    }
    return getAll()
  })

  return {
    getAll,
    update: (patch: SettingsUpdate): AppSettings => updateTx(patch),
    /** App-maintained values that the renderer cannot set directly. */
    recordBackup: (at: string): void => void upsert.run('lastBackupAt', JSON.stringify(at))
  }
}

export type SettingsRepository = ReturnType<typeof createSettingsRepository>
