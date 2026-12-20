<script setup lang="ts">
import { ref } from 'vue'
import type { BackupSummary } from '@shared/accounts'
import type { ThemePreference } from '@shared/domain'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useUpdatesStore } from '../stores/updates'

const app = useAppStore()
const updates = useUpdatesStore()
const notify = useNotifications()
const themes: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Follow system' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

const busy = ref(false)
const restoreDialog = ref<HTMLDialogElement>()
const candidate = ref<BackupSummary | null>(null)
const restoring = ref(false)
const formatTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

async function backupNow() {
  busy.value = true
  try {
    const res = await call('backup:create')
    if (res.saved) {
      await app.load()
      notify.success(`Backup saved: ${res.fileName}`, { action: { label: 'Show in folder', run: () => void call('exports:revealLast').catch(notify.error) } })
    }
  } catch (err) {
    notify.error(err)
  } finally {
    busy.value = false
  }
}

async function chooseRestore() {
  busy.value = true
  try {
    candidate.value = await call('backup:chooseRestore')
    if (candidate.value) restoreDialog.value?.showModal()
  } catch (err) {
    notify.error(err)
  } finally {
    busy.value = false
  }
}

async function restore() {
  if (!candidate.value) return
  restoring.value = true
  try {
    const res = await call('backup:restore', { token: candidate.value.token })
    notify.info(`Restored. Your previous data was saved as ${res.safetyFile}. Restarting…`)
  } catch (err) {
    notify.error(err)
    restoring.value = false
  }
}

async function openLogFolder() {
  try {
    await call('app:openLogFolder')
  } catch (err) {
    notify.error(err)
  }
}

async function openDataFolder() {
  try {
    await call('app:openDataFolder')
  } catch (err) {
    notify.error(err)
  }
}
</script>

<template>
  <div class="page">
    <div class="min-h-0 max-w-3xl flex-1 space-y-1.5 overflow-auto">
      <section class="panel block p-4">
        <h2 class="mb-2 text-sm font-semibold">App updates</h2>
        <p class="mb-2 text-sm">R3N Ledger {{ app.info?.version }}</p>
        <label class="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" class="checkbox checkbox-sm checkbox-primary" :checked="app.settings?.checkForUpdates" @change="app.update({ checkForUpdates: ($event.target as HTMLInputElement).checked })" />
          Check GitHub for updates automatically
        </label>
        <p class="mb-3 text-sm text-base-content/70">Checks run on startup and every six hours. Downloads and restarts wait for you. Your ledger stays on this computer.</p>
        <p class="mb-3 text-sm" role="status">{{ updates.description }}</p>
        <progress v-if="updates.state.status === 'downloading'" class="progress progress-primary mb-3 w-full" :value="updates.state.percent" max="100" aria-label="Update download progress" />
        <div class="flex gap-2">
          <button class="btn btn-sm" :disabled="updates.busy || ['disabled', 'downloaded'].includes(updates.state.status)" @click="updates.act('check')">Check for updates</button>
          <button v-if="updates.state.status === 'available'" class="btn btn-primary btn-sm" @click="updates.act('download')">Download update</button>
          <button v-if="updates.state.status === 'downloaded'" class="btn btn-primary btn-sm" @click="updates.act('install')">Restart and install</button>
        </div>
        <p class="mt-2 text-xs text-base-content/60">A safety backup is saved in your data folder before installation.</p>
      </section>
      <section class="panel block p-4">
        <h2 class="mb-2 text-sm font-semibold">Appearance</h2>
        <div class="segmented">
          <button
            v-for="t in themes"
            :key="t.value"
            :aria-pressed="app.theme === t.value"
            @click="app.setTheme(t.value)"
          >
            {{ t.label }}
          </button>
        </div>
      </section>

      <section class="panel block p-4">
        <h2 class="mb-2 text-sm font-semibold">Data</h2>
        <p class="mb-2 text-sm text-base-content/70">
          All data is stored locally in a single SQLite database on this computer.
        </p>
        <table v-if="app.info" class="table table-sm w-auto">
          <tbody>
            <tr><th class="font-normal text-base-content/70">Database</th><td class="font-mono text-xs">{{ app.info.databasePath }}</td></tr>
            <tr><th class="font-normal text-base-content/70">Schema version</th><td>{{ app.info.schemaVersion }} / {{ app.info.latestSchemaVersion }}</td></tr>
          </tbody>
        </table>
        <div class="mt-2 flex gap-2">
          <button class="btn btn-sm" @click="openDataFolder"><AppIcon name="folder" /> Open data folder</button>
          <button class="btn btn-sm" title="The log records errors to help diagnose problems. It never contains your transactions." @click="openLogFolder">
            <AppIcon name="folder" /> Open log folder
          </button>
        </div>
      </section>

      <section class="panel block p-4">
        <h2 class="mb-2 text-sm font-semibold">Backup and restore</h2>
        <p class="mb-2 text-sm text-base-content/70">
          A backup is a complete copy of your ledger in one file. Keep copies somewhere other than this computer, such as a USB stick.
          Backups contain your financial records, so store them securely.
        </p>
        <p class="mb-3 text-sm" :class="app.settings?.lastBackupAt ? 'text-base-content/80' : 'text-warning'">
          {{ app.settings?.lastBackupAt ? `Last backup: ${formatTime(app.settings.lastBackupAt)}` : 'No backup made yet.' }}
        </p>
        <p class="mb-3 text-sm text-base-content/60">
          R3N Ledger also keeps a daily safety copy of the last 7 days in the <i>backups</i> folder inside the data folder.
          That protects against mistakes, not against losing this computer.
        </p>
        <div class="flex gap-2">
          <button class="btn btn-primary btn-sm" :disabled="busy" @click="backupNow">Back up now…</button>
          <button class="btn btn-sm" :disabled="busy" @click="chooseRestore">Restore from backup…</button>
        </div>
      </section>

      <section class="panel block p-4">
        <h2 class="mb-2 text-sm font-semibold">Keyboard shortcuts</h2>
        <p class="text-sm text-base-content/70">
          Press <kbd class="kbd kbd-sm">?</kbd> anywhere, or use the <b>?</b> button in the header, to see every shortcut.
        </p>
      </section>

      <dialog ref="restoreDialog" class="modal">
        <div v-if="candidate" class="modal-box max-w-lg">
          <h3 class="font-semibold">Restore this backup?</h3>
          <table class="table table-sm mt-3">
            <tbody>
              <tr><th class="font-normal text-base-content/70">File</th><td class="break-all">{{ candidate.fileName }} ({{ formatSize(candidate.fileSize) }})</td></tr>
              <tr><th class="font-normal text-base-content/70">Saved</th><td>{{ formatTime(candidate.modifiedAt) }}</td></tr>
              <tr><th class="font-normal text-base-content/70">Contains</th><td>{{ candidate.transactionCount }} transactions in {{ candidate.accountCount }} account{{ candidate.accountCount === 1 ? '' : 's' }}</td></tr>
              <tr v-if="candidate.firstDate"><th class="font-normal text-base-content/70">Dates</th><td class="tabular-nums">{{ candidate.firstDate }} to {{ candidate.lastDate }}</td></tr>
            </tbody>
          </table>
          <div role="alert" class="alert alert-warning alert-soft mt-3 py-2 text-sm">
            <span>
              Everything in R3N Ledger will be replaced with this backup. Your current data is saved first to the
              <i>backups</i> folder inside the data folder, so you can go back if needed. The app restarts afterwards.
            </span>
          </div>
          <div class="modal-action">
            <button class="btn btn-sm" :disabled="restoring" @click="restoreDialog?.close()">Cancel</button>
            <button class="btn btn-error btn-sm" :disabled="restoring" @click="restore">
              <span v-if="restoring" class="loading loading-spinner loading-xs" /> Replace and restart
            </button>
          </div>
        </div>
        <div class="modal-backdrop" @click="!restoring && restoreDialog?.close()" />
      </dialog>

      <section v-if="app.info" class="px-4 py-2 text-xs text-base-content/60">
        {{ app.info.appName }} {{ app.info.version }} · Electron {{ app.info.electronVersion }} · {{ app.info.platform }} · Free software under GPL-3.0-or-later
      </section>
    </div>
  </div>
</template>
