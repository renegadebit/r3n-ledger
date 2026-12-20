<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { ChosenFile, ImportPreview, ImportRecord } from '@shared/domain'
import { DATE_FORMATS, MAPPABLE_COLUMNS, type ImportProfileConfig } from '@shared/importProfile'
import { taxYearForDate, taxYearLabel } from '@shared/taxYear'
import { call, IpcCallError } from '../api'
import AppIcon from '../components/AppIcon.vue'
import MoneyCell from '../components/MoneyCell.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const reference = useReferenceStore()
const app = useAppStore()
const notify = useNotifications()
const router = useRouter()

const history = ref<ImportRecord[]>([])
const wizardOpen = ref(false)
const accountId = ref<number | null>(null)
const file = ref<ChosenFile | null>(null)
const preview = ref<ImportPreview | null>(null)
const config = ref<ImportProfileConfig | null>(null)
const profileId = ref<number | null>(null)
const saveProfile = ref(false)
const saveProfileName = ref('')
const loading = ref(false)
const committing = ref(false)
const showMapping = ref(false)

async function loadHistory() {
  history.value = await call('imports:list')
}
onMounted(() => loadHistory().catch(notify.error))

function startWizard() {
  wizardOpen.value = true
  file.value = null
  preview.value = null
  config.value = null
  profileId.value = null
  saveProfile.value = false
  accountId.value = accountId.value ?? reference.accounts.find((a) => a.isActive)?.id ?? null
}

async function chooseFile() {
  try {
    const chosen = await call('imports:chooseFile')
    if (!chosen) return
    file.value = chosen
    config.value = null
    await runPreview()
    // Prefer the account's saved profile if it matches this file
    const acct = reference.accounts.find((a) => a.id === accountId.value)
    if (acct?.defaultImportProfileId && preview.value?.detectedProfileId !== acct.defaultImportProfileId) {
      const p = reference.importProfiles.find((x) => x.id === acct.defaultImportProfileId)
      if (p && p.fileType === chosen.fileType && preview.value?.detectedProfileId === null) applyProfile(p.id)
    }
  } catch (err) {
    notify.error(err)
  }
}

async function runPreview() {
  if (!file.value) return
  loading.value = true
  try {
    const result = await call('imports:preview', {
      token: file.value.token,
      config: config.value ?? undefined,
      accountId: accountId.value ?? undefined
    })
    preview.value = result
    if (!config.value) {
      config.value = structuredClone(result.config as ImportProfileConfig)
      profileId.value = result.detectedProfileId
      showMapping.value = result.detectedProfileId === null
    }
  } catch (err) {
    notify.error(err)
  } finally {
    loading.value = false
  }
}

function applyProfile(id: number | null) {
  profileId.value = id
  const p = reference.importProfiles.find((x) => x.id === id)
  if (p) config.value = structuredClone(p.config as ImportProfileConfig)
}

let timer: ReturnType<typeof setTimeout> | undefined
watch([config, accountId], () => {
  clearTimeout(timer)
  timer = setTimeout(() => void runPreview(), 250)
}, { deep: true })

const headerOptions = computed(() => preview.value?.headers ?? [])
const newCount = computed(() => (preview.value ? preview.value.validCount - (preview.value.duplicateCount ?? 0) : 0))
const taxYearsCovered = computed(() => {
  const p = preview.value
  if (!p?.dateFrom || !p.dateTo) return ''
  const a = taxYearForDate(p.dateFrom)
  const b = taxYearForDate(p.dateTo)
  return a === b ? taxYearLabel(a) : `${taxYearLabel(a)} – ${taxYearLabel(b)}`
})

function setColumn(key: (typeof MAPPABLE_COLUMNS)[number][0], value: string) {
  if (!config.value) return
  ;(config.value as Record<string, unknown>)[key] = value || undefined
}
function toggleDescription(header: string) {
  if (!config.value) return
  const cols = config.value.descriptionColumns
  config.value.descriptionColumns = cols.includes(header) ? cols.filter((c) => c !== header) : [...cols, header]
}

async function commit() {
  if (!file.value || !config.value || !accountId.value) return
  committing.value = true
  try {
    const result = await call('imports:commit', {
      token: file.value.token,
      accountId: accountId.value,
      config: config.value,
      profileId: profileId.value,
      saveProfileAs: saveProfile.value ? saveProfileName.value || null : null
    })
    notify.success(
      `Imported ${result.importedCount} transaction(s)` +
        (result.autoCategorisedCount ? `, ${result.autoCategorisedCount} categorised by rules` : '') +
        (result.duplicateCount ? `, skipped ${result.duplicateCount} duplicate(s)` : '') +
        (result.skippedCount ? `, ${result.skippedCount} row(s) with errors` : '')
    )
    wizardOpen.value = false
    await Promise.all([loadHistory(), reference.loadImportProfiles(), reference.loadAccounts()])
    // Show the statement's tax year so the new transactions are visible straight away.
    if (result.dateTo) {
      const year = taxYearForDate(result.dateTo)
      if (year !== app.taxYear) {
        await app.setTaxYear(year)
        notify.info(`Switched to tax year ${taxYearLabel(year)}`)
      }
    }
  } catch (err) {
    notify.error(err)
  } finally {
    committing.value = false
  }
}

async function rollback(rec: ImportRecord) {
  if (!confirm(`Roll back the import of ${rec.fileName}? This removes its ${rec.importedCount} transaction(s).`)) return
  try {
    let result
    try {
      result = await call('imports:rollback', { importId: rec.id })
    } catch (err) {
      if (err instanceof IpcCallError && err.code === 'CONFLICT' && rec.reviewedCount > 0) {
        if (!confirm(`${err.message}\n\nRoll back anyway?`)) return
        result = await call('imports:rollback', { importId: rec.id, force: true })
      } else throw err
    }
    notify.success(`Rolled back: ${result.deletedCount} transaction(s) removed`)
    await loadHistory()
  } catch (err) {
    notify.error(err)
  }
}

const canCommit = computed(
  () => !!preview.value && !!accountId.value && preview.value.validCount > 0 && newCount.value > 0 && !loading.value && (!saveProfile.value || !!saveProfileName.value.trim())
)
</script>

<template>
  <div class="page">
    <section class="panel max-h-[75%] shrink-0">
      <div class="page-toolbar">
        <button class="btn btn-primary btn-sm" :disabled="wizardOpen" @click="startWizard"><AppIcon name="imports" /> Import statement</button>
        <span class="text-sm text-base-content/60">Starling CSV, generic CSV and Excel (.xlsx). Duplicates are detected automatically.</span>
      </div>

      <!-- Wizard -->
      <div v-if="wizardOpen" class="min-h-0 flex-1 overflow-auto px-4 pb-4">
        <div v-if="reference.accounts.length === 0" role="alert" class="alert alert-warning mb-3">
          <span>Add a bank account first.</span>
          <RouterLink to="/accounts" class="btn btn-sm">Bank Accounts</RouterLink>
        </div>

        <div class="flex flex-wrap items-end gap-3">
          <fieldset class="fieldset">
            <label class="label">Account</label>
            <select v-model="accountId" class="select select-sm w-64">
              <option :value="null" disabled>Choose account…</option>
              <option v-for="a in reference.accounts.filter((x) => x.isActive)" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">File</label>
            <button class="btn btn-sm" :disabled="!accountId" @click="chooseFile">
              <AppIcon name="folder" /> {{ file ? file.fileName : 'Choose file…' }}
            </button>
          </fieldset>
          <fieldset v-if="preview" class="fieldset">
            <label class="label">Format profile</label>
            <select class="select select-sm w-60" :value="profileId ?? ''" @change="applyProfile(Number(($event.target as HTMLSelectElement).value) || null)">
              <option value="">Custom mapping</option>
              <option v-for="p in reference.importProfiles.filter((x) => x.fileType === file?.fileType)" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </fieldset>
          <button v-if="preview" class="btn btn-ghost btn-sm" @click="showMapping = !showMapping">
            {{ showMapping ? 'Hide' : 'Edit' }} column mapping
          </button>
          <div class="flex-1" />
          <button class="btn btn-ghost btn-sm" @click="wizardOpen = false">Cancel</button>
        </div>

        <!-- Column mapping -->
        <div v-if="preview && config && showMapping" class="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 rounded-box border border-base-300 bg-base-100 p-3 lg:grid-cols-4">
          <fieldset class="fieldset">
            <label class="label">Header row</label>
            <input v-model.number="config.headerRow" type="number" min="1" class="input input-sm w-24" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Date format</label>
            <select v-model="config.dateFormat" class="select select-sm">
              <option v-for="f in DATE_FORMATS" :key="f" :value="f">{{ f === 'auto' ? `Detect (${preview.detectedDateFormat ?? '?'})` : f }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Amounts</label>
            <select v-model="config.amountMode" class="select select-sm">
              <option value="signed">One signed amount column</option>
              <option value="debit_credit">Separate money in / out columns</option>
            </select>
          </fieldset>
          <fieldset v-if="config.amountMode === 'signed'" class="fieldset">
            <label class="label cursor-pointer gap-2 pt-6">
              <input v-model="config.invertSign" type="checkbox" class="checkbox checkbox-sm" /> Money out is positive
            </label>
          </fieldset>
          <fieldset v-else class="fieldset" />
          <template v-for="[key, label] in MAPPABLE_COLUMNS" :key="key">
            <fieldset
              v-if="!((key === 'amountColumn' && config.amountMode !== 'signed') || ((key === 'debitColumn' || key === 'creditColumn') && config.amountMode === 'signed'))"
              class="fieldset"
            >
              <label class="label">{{ label }}</label>
              <select class="select select-sm" :value="(config as Record<string, unknown>)[key] ?? ''" @change="setColumn(key, ($event.target as HTMLSelectElement).value)">
                <option value="">—</option>
                <option v-for="h in headerOptions" :key="h" :value="h">{{ h }}</option>
              </select>
            </fieldset>
          </template>
          <fieldset class="fieldset col-span-2 lg:col-span-4">
            <label class="label">Description built from</label>
            <div class="flex flex-wrap gap-1">
              <button
                v-for="h in headerOptions"
                :key="h"
                class="btn btn-xs"
                :class="config.descriptionColumns.includes(h) ? 'btn-primary' : ''"
                @click="toggleDescription(h)"
              >
                {{ h }}
              </button>
            </div>
          </fieldset>
        </div>

        <!-- Summary -->
        <div v-if="preview" class="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <span><b>{{ preview.dataRowCount }}</b> rows</span>
          <span><b>{{ preview.validCount }}</b> valid</span>
          <span v-if="preview.duplicateCount !== null"><b>{{ preview.duplicateCount }}</b> already imported</span>
          <span :class="preview.errorCount ? 'text-error' : ''"><b>{{ preview.errorCount }}</b> errors</span>
          <span v-if="preview.dateFrom" class="tabular-nums">{{ preview.dateFrom }} → {{ preview.dateTo }} ({{ taxYearsCovered }})</span>
          <span class="tabular-nums">In <MoneyCell :value="preview.inMinor" /> · Out <MoneyCell :value="preview.outMinor" /></span>
          <span v-if="preview.detectedDateFormat">Dates: {{ preview.detectedDateFormat }}</span>
          <span v-if="preview.dateFormatAmbiguous" class="text-warning">Dates could be DD/MM or MM/DD — assumed UK order</span>
          <span v-if="loading" class="loading loading-spinner loading-xs" />
        </div>
        <div v-if="preview?.errors.length" class="mt-2 max-h-28 overflow-auto rounded-box border border-error/40 p-2 text-sm text-error">
          <div v-for="e in preview.errors" :key="e.rowNumber + e.message">Row {{ e.rowNumber }}: {{ e.message }}</div>
          <div v-if="preview.errorCount > preview.errors.length">…and {{ preview.errorCount - preview.errors.length }} more</div>
        </div>

        <!-- Preview rows -->
        <div v-if="preview && preview.rows.length" class="mt-3 max-h-80 overflow-auto rounded-box border border-base-300 bg-base-100">
          <table class="data-table table table-sm table-pin-rows">
            <thead>
              <tr><th>Row</th><th>Date</th><th>Description</th><th>Reference</th><th>Type</th><th class="text-right">Amount</th><th class="text-right">Balance</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="r in preview.rows" :key="r.rowNumber" :class="r.duplicate ? 'opacity-50' : ''">
                <td class="tabular-nums text-base-content/50">{{ r.rowNumber }}</td>
                <td class="tabular-nums whitespace-nowrap">{{ r.date }}</td>
                <td>{{ r.description }}</td>
                <td class="text-base-content/70">{{ r.reference }}</td>
                <td class="text-base-content/70">{{ r.transactionType }}</td>
                <td class="text-right"><MoneyCell :value="r.amountMinor" colour /></td>
                <td class="text-right"><MoneyCell :value="r.balanceMinor" /></td>
                <td><span v-if="r.duplicate" class="badge badge-sm badge-ghost">duplicate</span></td>
              </tr>
            </tbody>
          </table>
          <div v-if="preview.validCount > preview.rows.length" class="p-2 text-sm text-base-content/60">
            Showing first {{ preview.rows.length }} of {{ preview.validCount }} rows.
          </div>
        </div>

        <!-- Commit -->
        <div v-if="preview" class="mt-3 flex flex-wrap items-center gap-3">
          <label class="label cursor-pointer gap-2 text-sm">
            <input v-model="saveProfile" type="checkbox" class="checkbox checkbox-sm" /> Save this mapping as a profile
          </label>
          <input v-if="saveProfile" v-model="saveProfileName" class="input input-sm w-56" placeholder="Profile name" />
          <div class="flex-1" />
          <button class="btn btn-primary btn-sm" :disabled="!canCommit || committing" @click="commit">
            <span v-if="committing" class="loading loading-spinner loading-xs" />
            Import {{ newCount }} new transaction{{ newCount === 1 ? '' : 's' }}
          </button>
        </div>
      </div>
    </section>

    <section class="panel min-h-32 flex-1" aria-label="Import history">
      <div class="page-body pt-1.5">
      <table class="data-table table table-sm table-pin-rows">
        <thead>
          <tr>
            <th>Imported</th><th>Account</th><th>File</th><th>Period</th><th class="text-right">Rows</th>
            <th class="text-right">Imported</th><th class="text-right">Duplicates</th><th class="text-right">Errors</th><th>Status</th><th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="history.length === 0">
            <td colspan="10" class="py-6! text-center text-base-content/60">No imports yet.</td>
          </tr>
          <tr v-for="h in history" :key="h.id" class="hoverable" :class="h.status === 'rolled_back' ? 'opacity-50' : ''">
            <td class="tabular-nums whitespace-nowrap">{{ h.createdAt.slice(0, 16).replace('T', ' ') }}</td>
            <td>{{ h.accountName }}</td>
            <td>{{ h.fileName }}</td>
            <td class="tabular-nums whitespace-nowrap">{{ h.dateFrom }} → {{ h.dateTo }}</td>
            <td class="tabular-nums text-right">{{ h.rowCount }}</td>
            <td class="tabular-nums text-right">{{ h.importedCount }}</td>
            <td class="tabular-nums text-right">{{ h.duplicateCount }}</td>
            <td class="tabular-nums text-right">{{ h.skippedCount }}</td>
            <td>
              <span class="badge badge-sm" :class="h.status === 'completed' ? 'badge-success badge-soft' : 'badge-ghost'">
                {{ h.status === 'completed' ? 'Completed' : 'Rolled back' }}
              </span>
            </td>
            <td class="whitespace-nowrap text-right">
              <template v-if="h.status === 'completed'">
                <button class="btn btn-ghost btn-xs" @click="router.push({ path: '/transactions', query: { importId: h.id } })">View</button>
                <button class="btn btn-ghost btn-xs text-error" @click="rollback(h)">Roll back</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </section>
  </div>
</template>
