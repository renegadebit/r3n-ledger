<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  CATEGORISATION_STATUSES,
  GROUP_BY_OPTIONS,
  TREATMENT_LABELS,
  TREATMENTS,
  type CategorisationStatus,
  type GroupBy,
  type Transaction,
  type TransactionGroup,
  type TransactionPage,
  type Treatment
} from '@shared/domain'
import { basisPointsToPercent, parseMoneyToMinor, percentToBasisPoints } from '@shared/money'
import type { TransactionPatch, TransactionQuery } from '@shared/schemas'
import { todayIso } from '@shared/dates'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import CategorySelect from '../components/CategorySelect.vue'
import MoneyCell from '../components/MoneyCell.vue'
import TransactionDetailDialog from '../components/TransactionDetailDialog.vue'
import SplitDialog from '../components/SplitDialog.vue'
import { useVirtualRows } from '../composables/useVirtualRows'
import { isTypingTarget, modalOpen } from '../utils/keys'
import { useAppStore } from '../stores/app'
import { useRulesStore } from '../stores/rules'
import type { RuleSaveInput } from '@shared/rules'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const app = useAppStore()
const reference = useReferenceStore()
const notify = useNotifications()
const route = useRoute()
const router = useRouter()
const rulesStore = useRulesStore()
const detail = ref<InstanceType<typeof TransactionDetailDialog>>()
const splitDialog = ref<InstanceType<typeof SplitDialog>>()
function splitSelected() {
  const t = result.value?.rows.find((r) => selected.value.has(r.id))
  if (t) splitDialog.value?.open(t)
}
onMounted(() => {
  if (!rulesStore.rules.length) rulesStore.load().catch(() => {})
})

type SortBy = NonNullable<TransactionQuery['sortBy']>

// ---------------------------------------------------------------- query state
const filters = reactive({
  search: '',
  accountId: null as number | null,
  businessId: null as number | null,
  noBusiness: false,
  categoryId: null as number | null,
  noCategory: false,
  merchant: undefined as string | undefined,
  month: undefined as string | undefined,
  status: '' as CategorisationStatus | '',
  treatment: '' as Treatment | '',
  direction: '' as 'in' | 'out' | '',
  importId: null as number | null,
  useTaxYear: true,
  start: '',
  end: ''
})
const sort = reactive({ by: 'date' as SortBy, dir: 'desc' as 'asc' | 'desc' })
const paging = reactive({ page: 1, pageSize: 100 })
const groupBy = ref<GroupBy | ''>('')

const result = ref<TransactionPage | null>(null)
const groups = ref<TransactionGroup[]>([])
const loading = ref(false)
const selected = ref(new Set<number>())
const allMatchingSelected = ref(false)
const searchInput = ref<HTMLInputElement>()

function applyRouteQuery() {
  const q = route.query
  if (q.importId) {
    filters.importId = Number(q.importId)
    filters.useTaxYear = false
  }
  if (q.status) filters.status = String(q.status) as CategorisationStatus
}
applyRouteQuery()

const query = computed<TransactionQuery>(() => {
  const q: TransactionQuery = {
    sortBy: sort.by,
    sortDir: sort.dir,
    page: paging.page,
    pageSize: paging.pageSize
  }
  if (filters.useTaxYear) {
    q.start = app.range.start
    q.end = app.range.end
  } else {
    if (filters.start) q.start = filters.start
    if (filters.end) q.end = filters.end
  }
  if (filters.search.trim()) q.search = filters.search.trim()
  if (filters.accountId) q.accountId = filters.accountId
  if (filters.businessId) q.businessId = filters.businessId
  if (filters.noBusiness) q.noBusiness = true
  if (filters.categoryId) q.categoryId = filters.categoryId
  if (filters.noCategory) q.noCategory = true
  if (filters.merchant !== undefined) q.merchant = filters.merchant
  if (filters.month) q.month = filters.month
  if (filters.status) q.status = filters.status
  if (filters.treatment) q.treatment = filters.treatment
  if (filters.direction) q.direction = filters.direction
  if (filters.importId) q.importId = filters.importId
  return q
})

async function load() {
  loading.value = true
  try {
    if (groupBy.value) {
      groups.value = await call('transactions:groups', { query: { ...query.value, page: 1 }, groupBy: groupBy.value })
    } else {
      result.value = await call('transactions:list', query.value)
    }
  } catch (err) {
    notify.error(err)
  } finally {
    loading.value = false
  }
}

let debounce: ReturnType<typeof setTimeout> | undefined
watch(
  () => JSON.stringify({ ...query.value, page: 0 }) + groupBy.value,
  () => {
    paging.page = 1
    clearSelection()
    clearTimeout(debounce)
    debounce = setTimeout(load, 150)
  }
)
watch(() => paging.page, load)
onMounted(load)

// ---------------------------------------------------------------- sorting / paging
function sortOn(col: SortBy) {
  if (sort.by === col) sort.dir = sort.dir === 'asc' ? 'desc' : 'asc'
  else {
    sort.by = col
    sort.dir = col === 'date' || col === 'amount' ? 'desc' : 'asc'
  }
}
const sortIcon = (col: SortBy) => (sort.by === col ? (sort.dir === 'asc' ? '▲' : '▼') : '')
const pageCount = computed(() => (result.value ? Math.max(1, Math.ceil(result.value.total / paging.pageSize)) : 1))

// ---------------------------------------------------------------- active filter chips
const activeChips = computed(() => {
  const chips: { label: string; clear: () => void }[] = []
  if (filters.importId) chips.push({ label: `Import #${filters.importId}`, clear: () => ((filters.importId = null), (filters.useTaxYear = true), router.replace({ query: {} })) })
  if (filters.merchant !== undefined) chips.push({ label: `Merchant: ${filters.merchant}`, clear: () => (filters.merchant = undefined) })
  if (filters.month) chips.push({ label: `Month: ${filters.month}`, clear: () => (filters.month = undefined) })
  if (filters.noCategory) chips.push({ label: 'No category', clear: () => (filters.noCategory = false) })
  if (filters.noBusiness) chips.push({ label: 'No business', clear: () => (filters.noBusiness = false) })
  return chips
})

function clearFilters() {
  Object.assign(filters, {
    search: '', accountId: null, businessId: null, noBusiness: false, categoryId: null, noCategory: false,
    merchant: undefined, month: undefined, status: '', treatment: '', direction: '', importId: null, useTaxYear: true, start: '', end: ''
  })
  router.replace({ query: {} })
}

// ---------------------------------------------------------------- grouping drill-down
function drillInto(g: TransactionGroup) {
  switch (groupBy.value) {
    case 'merchant':
      filters.merchant = String(g.key ?? '')
      break
    case 'category':
      if (g.key === null) filters.noCategory = true
      else filters.categoryId = Number(g.key)
      break
    case 'month':
      filters.month = String(g.key)
      break
    case 'business':
      if (g.key === null) filters.noBusiness = true
      else filters.businessId = Number(g.key)
      break
    case 'account':
      filters.accountId = Number(g.key)
      break
  }
  groupBy.value = ''
}
const groupTotals = computed(() =>
  groups.value.reduce((t, g) => ({ count: t.count + g.count, inMinor: t.inMinor + g.inMinor, outMinor: t.outMinor + g.outMinor }), { count: 0, inMinor: 0, outMinor: 0 })
)

// ---------------------------------------------------------------- selection
function clearSelection() {
  selected.value = new Set()
  allMatchingSelected.value = false
}
function toggle(id: number, event?: MouseEvent) {
  const next = new Set(selected.value)
  if (event?.shiftKey && lastToggled !== null && result.value) {
    const ids = result.value.rows.map((r) => r.id)
    const a = Math.min(ids.indexOf(lastToggled), ids.indexOf(id))
    const b = Math.max(ids.indexOf(lastToggled), ids.indexOf(id))
    for (const rid of ids.slice(a, b + 1)) next.add(rid)
  } else if (next.has(id)) next.delete(id)
  else next.add(id)
  lastToggled = id
  selected.value = next
  allMatchingSelected.value = false
}
let lastToggled: number | null = null
const pageIds = computed(() => result.value?.rows.map((r) => r.id) ?? [])
const allPageSelected = computed(() => pageIds.value.length > 0 && pageIds.value.every((id) => selected.value.has(id)))
function togglePage() {
  selected.value = allPageSelected.value ? new Set() : new Set(pageIds.value)
  allMatchingSelected.value = false
}
async function selectAllMatching() {
  try {
    const ids = await call('transactions:ids', { ...query.value, page: 1 })
    selected.value = new Set(ids)
    allMatchingSelected.value = true
  } catch (err) {
    notify.error(err)
  }
}

// ---------------------------------------------------------------- editing
async function applyPatch(ids: number[], patch: TransactionPatch, silent = false) {
  try {
    const res = await call('transactions:update', { ids, patch })
    if (!silent) notify.success(`Updated ${res.updated} transaction${res.updated === 1 ? '' : 's'}`)
    if (res.skippedSplit) {
      notify.warning(`${res.skippedSplit} split transaction${res.skippedSplit === 1 ? ' was' : 's were'} left unchanged. Edit the split to change ${res.skippedSplit === 1 ? 'its' : 'their'} categories.`)
    }
    await load()
  } catch (err) {
    notify.error(err)
  }
}
const editRow = (t: Transaction, patch: TransactionPatch) => applyPatch([t.id], patch, true)

function editAllowable(t: Transaction, e: Event) {
  const input = e.target as HTMLInputElement
  const text = input.value.trim()
  if (text === '') return void editRow(t, { allowableBp: null })
  const pct = Number(text)
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    notify.warning('Allowable % must be between 0 and 100')
    input.value = String(basisPointsToPercent(t.effectiveAllowableBp))
    return
  }
  void editRow(t, { allowableBp: percentToBasisPoints(pct) })
}

const bulk = reactive({
  categoryId: undefined as number | null | undefined,
  businessId: undefined as number | null | undefined,
  treatment: '' as Treatment | '',
  allowable: ''
})
async function applyBulk() {
  const patch: TransactionPatch = {}
  if (bulk.categoryId !== undefined) patch.categoryId = bulk.categoryId
  if (bulk.businessId !== undefined) patch.businessId = bulk.businessId
  if (bulk.treatment) patch.treatment = bulk.treatment
  if (bulk.allowable.trim() !== '') {
    const pct = Number(bulk.allowable)
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return notify.warning('Allowable % must be between 0 and 100')
    patch.allowableBp = percentToBasisPoints(pct)
  }
  if (Object.keys(patch).length === 0) return notify.info('Choose something to change first')
  await applyPatch([...selected.value], patch)
  Object.assign(bulk, { categoryId: undefined, businessId: undefined, treatment: '', allowable: '' })
  clearSelection()
}
async function bulkStatus(status: CategorisationStatus) {
  await applyPatch([...selected.value], { status })
  clearSelection()
}
async function deleteSelected() {
  const ids = [...selected.value]
  if (!confirm(`Delete ${ids.length} manual transaction(s)?`)) return
  try {
    const res = await call('transactions:delete', { ids })
    notify.success(`Deleted ${res.deleted}`)
    clearSelection()
    await load()
  } catch (err) {
    notify.error(err)
  }
}

// ---------------------------------------------------------------- rules from the grid
/** Build a rule draft from the selected rows on this page and open it on the Rules page. */
function createRuleFromSelection() {
  const rows = (result.value?.rows ?? []).filter((r) => selected.value.has(r.id))
  if (rows.length === 0) return notify.info('Select transactions on this page first')
  const merchants = new Set(rows.map((r) => r.merchantName || r.counterparty || r.originalDescription))
  let condition: RuleSaveInput['conditions'][number]
  if (merchants.size === 1) {
    condition = { field: 'merchant', operator: 'equals', value: [...merchants][0]! }
  } else {
    // Longest common prefix of the descriptions, if it's meaningful
    const descs = rows.map((r) => r.originalDescription.toLowerCase())
    let prefix = descs[0] ?? ''
    for (const d of descs) while (!d.startsWith(prefix)) prefix = prefix.slice(0, -1)
    condition = { field: 'description', operator: prefix.trim().length >= 3 ? 'starts_with' : 'contains', value: prefix.trim() }
  }
  const directions = new Set(rows.map((r) => (r.amountMinor > 0 ? 'in' : 'out')))
  const conditions: RuleSaveInput['conditions'] = [condition]
  if (directions.size === 1) conditions.push({ field: 'direction', operator: 'equals', value: [...directions][0]! })

  const first = rows[0]!
  const categoryId = bulk.categoryId !== undefined ? bulk.categoryId : first.categoryId
  const businessId = bulk.businessId !== undefined ? bulk.businessId : first.businessId
  const treatment = bulk.treatment || first.treatment
  const actions: RuleSaveInput['actions'] = []
  if (categoryId) actions.push({ action: 'set_category', value: String(categoryId) })
  if (businessId) actions.push({ action: 'set_business', value: String(businessId) })
  if (treatment !== 'normal') actions.push({ action: 'set_treatment', value: treatment })
  if (actions.length === 0) actions.push({ action: 'set_category', value: '' })

  rulesStore.pendingDraft = { name: condition.value, priority: 100, conditions, actions }
  void router.push('/rules')
}

async function runRulesOnSelection() {
  try {
    const res = await call('rules:apply', { scope: { ids: [...selected.value] }, includeAuto: true, overwriteReviewed: false, dryRun: false })
    notify.success(
      `Rules changed ${res.changed} of ${res.examined} selected` + (res.skippedReviewed ? ` (${res.skippedReviewed} reviewed left unchanged)` : '')
    )
    clearSelection()
    await load()
  } catch (err) {
    notify.error(err)
  }
}
const ruleNameFor = (t: Transaction) => (t.categorisedByRuleId ? `Rule: ${rulesStore.byId.get(t.categorisedByRuleId)?.name ?? '#' + t.categorisedByRuleId}` : '')

// ---------------------------------------------------------------- manual transaction
const manualDialog = ref<HTMLDialogElement>()
const manual = reactive({
  accountId: null as number | null,
  date: todayIso(),
  description: '',
  reference: '',
  direction: 'out' as 'in' | 'out',
  amount: '',
  categoryId: null as number | null,
  businessId: null as number | null,
  treatment: 'normal' as Treatment,
  notes: ''
})
function openManual() {
  manual.accountId = manual.accountId ?? filters.accountId ?? reference.accounts[0]?.id ?? null
  manual.businessId = reference.accounts.find((a) => a.id === manual.accountId)?.defaultBusinessId ?? reference.businesses[0]?.id ?? null
  manualDialog.value?.showModal()
}
async function saveManual() {
  try {
    const minor = parseMoneyToMinor(manual.amount)
    if (!minor || minor <= 0) return notify.warning('Enter a positive amount and choose money in or out')
    if (!manual.accountId) return notify.warning('Choose an account')
    await call('transactions:createManual', {
      accountId: manual.accountId,
      date: manual.date,
      description: manual.description,
      reference: manual.reference || null,
      amountMinor: manual.direction === 'out' ? -minor : minor,
      categoryId: manual.categoryId,
      businessId: manual.businessId,
      treatment: manual.treatment,
      notes: manual.notes || null
    })
    manualDialog.value?.close()
    Object.assign(manual, { description: '', reference: '', amount: '', notes: '', categoryId: null })
    notify.success('Transaction added')
    await load()
  } catch (err) {
    notify.error(err)
  }
}

// ---------------------------------------------------------------- display helpers
const accountName = (id: number) => reference.accountById.get(id)?.name ?? '?'
/** The account column only earns its space when there is more than one account. */
const showAccount = computed(() => reference.accounts.length > 1)
const statusClass: Record<CategorisationStatus, string> = {
  uncategorised: 'badge-warning',
  auto: 'badge-info',
  flagged: 'badge-error',
  reviewed: 'badge-success'
}
const statusLabel: Record<CategorisationStatus, string> = {
  uncategorised: 'To do',
  auto: 'Auto',
  flagged: 'Flagged',
  reviewed: 'Reviewed'
}
const groupLabels: Record<GroupBy, string> = { merchant: 'Merchant', category: 'Category', month: 'Month', business: 'Business', account: 'Account' }

// ---------------------------------------------------------------- keyboard
// ---------------------------------------------------------------- grid: windowing and keyboard
const scroller = ref<HTMLElement>()
const tbody = ref<HTMLElement>()
const rows = computed(() => result.value?.rows ?? [])
const virt = useVirtualRows(scroller, computed(() => rows.value.length))
const visibleRows = computed(() => rows.value.slice(virt.start.value, virt.end.value).map((t, i) => ({ t, index: virt.start.value + i })))
const focused = ref(-1)
watch(rows, () => {
  if (focused.value >= rows.value.length) focused.value = rows.value.length - 1
  void nextTick(() => virt.measure(tbody.value?.querySelector<HTMLElement>('tr[data-row]')))
})

function focusRow(index: number, extendSelection = false) {
  if (!rows.value.length) return
  const next = Math.max(0, Math.min(rows.value.length - 1, index))
  if (extendSelection) {
    const from = focused.value < 0 ? next : focused.value
    for (let i = Math.min(from, next); i <= Math.max(from, next); i++) selected.value.add(rows.value[i]!.id)
    selected.value = new Set(selected.value)
  }
  focused.value = next
  virt.ensureVisible(next)
}

/** Focus a control in the focused row, e.g. its category dropdown. */
function focusCell(name: string) {
  const t = rows.value[focused.value]
  if (!t) return
  void nextTick(() => tbody.value?.querySelector<HTMLElement>(`tr[data-id="${t.id}"] [data-cell="${name}"]`)?.focus())
}

function onKeydown(e: KeyboardEvent) {
  if (modalOpen()) return
  const key = e.key
  if (e.ctrlKey && key.toLowerCase() === 'f') {
    e.preventDefault()
    searchInput.value?.focus()
    searchInput.value?.select()
    return
  }
  if (key === 'Escape') {
    if (isTypingTarget(e.target)) (e.target as HTMLElement).blur()
    else if (selected.value.size > 0) clearSelection()
    return
  }
  if (isTypingTarget(e.target) || e.altKey || groupBy.value) return
  if (e.ctrlKey) {
    if (key.toLowerCase() === 'a') {
      e.preventDefault()
      togglePage()
    }
    return
  }
  const t = rows.value[focused.value]
  const handled = (() => {
    switch (key) {
      case 'ArrowDown': case 'j': case 'J': focusRow(focused.value + 1, e.shiftKey); return true
      case 'ArrowUp': case 'k': case 'K': focusRow(focused.value - 1, e.shiftKey); return true
      case 'PageDown': focusRow(focused.value + 15); return true
      case 'PageUp': focusRow(focused.value - 15); return true
      case 'Home': focusRow(0); return true
      case 'End': focusRow(rows.value.length - 1); return true
      case ' ': case 'x': if (t) toggle(t.id); return !!t
      case 'Enter': if (t) detail.value?.open(t.id); return !!t
      case 's': if (t) splitDialog.value?.open(t); return !!t
      case 'c': if (t && !t.allocationCount) focusCell('category'); return !!t
      case 'b': if (t && !t.allocationCount) focusCell('business'); return !!t
      case 't': if (t && !t.allocationCount) focusCell('treatment'); return !!t
      case 'n': if (t) focusCell('notes'); return !!t
      case 'r': if (t) void editRow(t, { status: 'reviewed' }); return !!t
      case 'f': if (t) void editRow(t, { status: t.status === 'flagged' ? 'uncategorised' : 'flagged' }); return !!t
      default: return false
    }
  })()
  if (handled) e.preventDefault()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <!-- Filters -->
      <div class="page-toolbar flex-wrap">
        <input
          ref="searchInput"
          v-model="filters.search"
          type="search"
          class="input input-sm w-64"
          placeholder="Search description, reference, amount… (Ctrl+F)"
        />
        <select v-model="filters.accountId" class="select select-sm w-40">
          <option :value="null">All accounts</option>
          <option v-for="a in reference.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>
        <CategorySelect v-model="filters.categoryId" class="w-44" placeholder="All categories" />
        <select v-model="filters.businessId" class="select select-sm w-40">
          <option :value="null">All businesses</option>
          <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
        </select>
        <select v-model="filters.status" class="select select-sm w-32">
          <option value="">Any status</option>
          <option v-for="s in CATEGORISATION_STATUSES" :key="s" :value="s">{{ statusLabel[s] }}</option>
        </select>
        <select v-model="filters.treatment" class="select select-sm w-36">
          <option value="">Any treatment</option>
          <option v-for="t in TREATMENTS" :key="t" :value="t">{{ TREATMENT_LABELS[t] }}</option>
        </select>
        <select v-model="filters.direction" class="select select-sm w-28">
          <option value="">In &amp; out</option>
          <option value="in">Money in</option>
          <option value="out">Money out</option>
        </select>
        <label class="label cursor-pointer gap-1 text-sm">
          <input v-model="filters.useTaxYear" type="checkbox" class="checkbox checkbox-xs" /> {{ app.rangeText }}
        </label>
        <template v-if="!filters.useTaxYear">
          <input v-model="filters.start" type="date" class="input input-sm w-36" />
          <input v-model="filters.end" type="date" class="input input-sm w-36" />
        </template>
        <select v-model="groupBy" class="select select-sm w-36">
          <option value="">No grouping</option>
          <option v-for="g in GROUP_BY_OPTIONS" :key="g" :value="g">Group: {{ groupLabels[g] }}</option>
        </select>
        <button class="btn btn-ghost btn-sm" @click="clearFilters">Reset</button>
        <div class="flex-1" />
        <button class="btn btn-sm" @click="openManual"><AppIcon name="plus" /> Manual entry</button>
      </div>

      <div v-if="activeChips.length" class="flex flex-wrap gap-1 px-3 pb-2">
        <button v-for="c in activeChips" :key="c.label" class="badge badge-primary badge-soft gap-1" @click="c.clear()">
          {{ c.label }} <AppIcon name="close" :size="12" />
        </button>
      </div>

      <!-- Bulk edit bar -->
      <div v-if="selected.size > 0" class="mx-1.5 mb-1.5 flex flex-wrap items-center gap-2 rounded-field bg-(--selected) px-2.5 py-2 text-sm">
        <b>{{ selected.size }}</b> selected
        <button
          v-if="!allMatchingSelected && result && result.total > selected.size"
          class="link text-brand"
          @click="selectAllMatching"
        >
          Select all {{ result.total }} matching
        </button>
        <span class="mx-1 h-5 border-l border-base-300" />
        <CategorySelect
          :model-value="bulk.categoryId ?? null"
          class="w-48"
          placeholder="Set category…"
          @update:model-value="bulk.categoryId = $event"
        />
        <select v-model="bulk.businessId" class="select select-sm w-40">
          <option :value="undefined">Set business…</option>
          <option :value="null">No business</option>
          <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
        </select>
        <select v-model="bulk.treatment" class="select select-sm w-36">
          <option value="">Set treatment…</option>
          <option v-for="t in TREATMENTS" :key="t" :value="t">{{ TREATMENT_LABELS[t] }}</option>
        </select>
        <input v-model="bulk.allowable" class="input input-sm w-24" placeholder="Allow %" inputmode="decimal" />
        <button class="btn btn-primary btn-sm" @click="applyBulk">Apply</button>
        <span class="mx-1 h-5 border-l border-base-300" />
        <button class="btn btn-ghost btn-sm" @click="bulkStatus('reviewed')">Mark reviewed</button>
        <button class="btn btn-ghost btn-sm" @click="bulkStatus('uncategorised')">Mark to do</button>
        <button class="btn btn-ghost btn-sm" @click="bulkStatus('flagged')">Flag</button>
        <span class="mx-1 h-5 border-l border-base-300" />
        <button class="btn btn-ghost btn-sm" title="Create a reusable rule from these transactions" @click="createRuleFromSelection">Create rule…</button>
        <button v-if="selected.size === 1 && !allMatchingSelected" class="btn btn-ghost btn-sm" title="Split between categories, businesses or personal use" @click="splitSelected">Split…</button>
        <button class="btn btn-ghost btn-sm" title="Run all enabled rules on the selection (reviewed rows are left alone)" @click="runRulesOnSelection">Run rules</button>
        <button class="btn btn-ghost btn-sm text-error" @click="deleteSelected">Delete manual</button>
        <div class="flex-1" />
        <button class="btn btn-ghost btn-sm" @click="clearSelection">Clear (Esc)</button>
      </div>

      <div ref="scroller" class="page-body relative" @scroll.passive="virt.onScroll">
        <div v-if="loading" class="absolute right-3 top-2 z-20"><span class="loading loading-spinner loading-sm" /></div>

        <!-- Grouped view -->
        <table v-if="groupBy" class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th>{{ groupLabels[groupBy] }}</th><th class="text-right">Transactions</th>
              <th class="text-right">Money in</th><th class="text-right">Money out</th><th class="text-right">Net</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="g in groups" :key="String(g.key)" class="hoverable cursor-pointer" @click="drillInto(g)">
              <td :class="g.key === null ? 'italic text-base-content/60' : ''">{{ g.label }}</td>
              <td class="tabular-nums text-right">{{ g.count }}</td>
              <td class="text-right"><MoneyCell :value="g.inMinor || null" /></td>
              <td class="text-right"><MoneyCell :value="g.outMinor || null" /></td>
              <td class="text-right"><MoneyCell :value="g.inMinor - g.outMinor" colour /></td>
            </tr>
          </tbody>
          <tfoot>
            <tr class="font-semibold">
              <td>{{ groups.length }} groups</td>
              <td class="tabular-nums text-right">{{ groupTotals.count }}</td>
              <td class="text-right"><MoneyCell :value="groupTotals.inMinor" /></td>
              <td class="text-right"><MoneyCell :value="groupTotals.outMinor" /></td>
              <td class="text-right"><MoneyCell :value="groupTotals.inMinor - groupTotals.outMinor" colour /></td>
            </tr>
          </tfoot>
        </table>

        <!-- Transaction grid -->
        <table v-else class="data-table table table-sm table-pin-rows [&_:is(th,td)]:px-1.5!">
          <thead>
            <tr class="select-none">
              <th class="w-8"><input type="checkbox" class="checkbox checkbox-xs" :checked="allPageSelected" @change="togglePage" /></th>
              <th class="cursor-pointer whitespace-nowrap" @click="sortOn('date')">Date {{ sortIcon('date') }}</th>
              <th class="cursor-pointer" @click="sortOn('description')">Description {{ sortIcon('description') }}</th>
              <th class="cursor-pointer" @click="sortOn('counterparty')">Merchant {{ sortIcon('counterparty') }}</th>
              <th class="hidden 2xl:table-cell">Reference</th>
              <th v-if="showAccount" class="cursor-pointer" @click="sortOn('account')">Account {{ sortIcon('account') }}</th>
              <th class="cursor-pointer text-right" @click="sortOn('amount')">In {{ sortIcon('amount') }}</th>
              <th class="cursor-pointer text-right" @click="sortOn('amount')">Out</th>
              <th class="cursor-pointer" @click="sortOn('business')">Business {{ sortIcon('business') }}</th>
              <th class="cursor-pointer" @click="sortOn('category')">Category {{ sortIcon('category') }}</th>
              <th>Treatment</th>
              <th class="text-right">Allow %</th>
              <th class="cursor-pointer" @click="sortOn('status')">Status {{ sortIcon('status') }}</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody ref="tbody">
            <tr v-if="virt.topPad.value" aria-hidden="true"><td colspan="14" class="border-0 p-0" :style="{ height: `${virt.topPad.value}px` }" /></tr>
            <tr v-if="result && result.rows.length === 0">
              <td colspan="14" class="py-8! text-center text-base-content/60">
                No transactions match. <RouterLink v-if="!result.total" to="/imports" class="link">Import a statement</RouterLink>
              </td>
            </tr>
            <tr
              v-for="{ t, index } in visibleRows"
              :key="t.id"
              data-row
              :data-id="t.id"
              class="hoverable"
              :aria-selected="selected.has(t.id)"
              :class="[
                t.treatment !== 'normal' && !t.allocationCount ? 'text-base-content/55' : '',
                index === focused ? 'rounded-field outline outline-2 -outline-offset-2 outline-primary/70' : ''
              ]"
              @click="focused = index"
              @dblclick="($event.target as HTMLElement).closest('select,input') || detail?.open(t.id)"
            >
              <td><input type="checkbox" class="checkbox checkbox-xs" :checked="selected.has(t.id)" @click="toggle(t.id, $event)" /></td>
              <td class="tabular-nums whitespace-nowrap">{{ t.date }}</td>
              <td class="max-w-56 truncate" :title="t.reference ? `${t.originalDescription}
  Reference: ${t.reference}` : t.originalDescription">
                {{ t.originalDescription }}
                <span v-if="t.source === 'manual'" class="badge badge-xs badge-ghost ml-1">manual</span>
                <span v-if="t.refundOfId" class="badge badge-xs badge-soft badge-info ml-1" title="Linked to the payment it refunds">refund</span>
              </td>
              <td class="max-w-48 truncate">{{ t.merchantName ?? t.counterparty }}</td>
              <td class="hidden max-w-40 truncate text-base-content/70 2xl:table-cell" :title="t.reference ?? ''">{{ t.reference }}</td>
              <td v-if="showAccount" class="whitespace-nowrap text-base-content/70">{{ accountName(t.accountId) }}</td>
              <td class="text-right"><MoneyCell v-if="t.amountMinor > 0" :value="t.amountMinor" class="money-pos" /></td>
              <td class="text-right"><MoneyCell v-if="t.amountMinor < 0" :value="-t.amountMinor" /></td>
              <td v-if="t.allocationCount" colspan="4">
                <button class="btn btn-ghost btn-xs gap-1" title="Split between several categories or uses: click to edit" @click="splitDialog?.open(t)">
                  <AppIcon name="split" :size="14" /> Split into {{ t.allocationCount }} parts
                </button>
              </td>
              <td v-if="!t.allocationCount">
                <select
                  data-cell="business"
                  class="select select-xs w-30"
                  :value="t.businessId ?? ''"
                  @change="editRow(t, { businessId: Number(($event.target as HTMLSelectElement).value) || null })"
                >
                  <option value="">—</option>
                  <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
                </select>
              </td>
              <td v-if="!t.allocationCount"><CategorySelect data-cell="category" :model-value="t.categoryId" size="xs" class="w-38" @update:model-value="editRow(t, { categoryId: $event })" /></td>
              <td v-if="!t.allocationCount">
                <select
                  data-cell="treatment"
                  class="select select-xs w-30"
                  :value="t.treatment"
                  @change="editRow(t, { treatment: ($event.target as HTMLSelectElement).value as Treatment })"
                >
                  <option v-for="tr in TREATMENTS" :key="tr" :value="tr">{{ TREATMENT_LABELS[tr] }}</option>
                </select>
              </td>
              <td v-if="!t.allocationCount" class="text-right">
                <input
                  class="input input-xs w-12 text-right tabular-nums"
                  :class="t.allowableBp === null ? 'text-base-content/50' : ''"
                  :value="basisPointsToPercent(t.effectiveAllowableBp)"
                  :title="t.allowableBp === null ? 'Category default' : 'Set on this transaction'"
                  @change="editAllowable(t, $event)"
                />
              </td>
              <td><span class="badge badge-sm badge-soft whitespace-nowrap" :class="statusClass[t.status]" :title="ruleNameFor(t)">{{ statusLabel[t.status] }}</span></td>
              <td>
                <input
                  data-cell="notes"
                  class="input input-xs w-24"
                  :value="t.notes ?? ''"
                  placeholder="—"
                  @change="editRow(t, { notes: ($event.target as HTMLInputElement).value })"
                />
              </td>
            </tr>
            <tr v-if="virt.bottomPad.value" aria-hidden="true"><td colspan="14" class="border-0 p-0" :style="{ height: `${virt.bottomPad.value}px` }" /></tr>
          </tbody>
        </table>
      </div>

      <!-- Footer: totals and pagination -->
      <div v-if="!groupBy && result" class="page-footer">
        <span><b>{{ result.total }}</b> transactions</span>
        <span>In <MoneyCell :value="result.totals.inMinor" /></span>
        <span>Out <MoneyCell :value="result.totals.outMinor" /></span>
        <span>Net <MoneyCell :value="result.totals.inMinor - result.totals.outMinor" colour /></span>
        <span class="text-base-content/50">(all treatments; see Reports for profit)</span>
        <div class="flex-1" />
        <select v-model.number="paging.pageSize" class="select select-xs w-28" @change="paging.page = 1; load()">
          <option :value="50">50 / page</option>
          <option :value="100">100 / page</option>
          <option :value="250">250 / page</option>
          <option :value="500">500 / page</option>
          <option :value="1000">1,000 / page</option>
          <option :value="5000">5,000 / page</option>
        </select>
        <div class="join">
          <button class="btn btn-xs join-item" :disabled="paging.page <= 1" @click="paging.page--">‹</button>
          <span class="btn btn-xs join-item pointer-events-none tabular-nums">{{ paging.page }} / {{ pageCount }}</span>
          <button class="btn btn-xs join-item" :disabled="paging.page >= pageCount" @click="paging.page++">›</button>
        </div>
      </div>
    </section>

    <TransactionDetailDialog ref="detail" @changed="load" @split="splitDialog?.open($event)" />
    <SplitDialog ref="splitDialog" @saved="load" />

    <!-- Manual transaction dialog -->
    <dialog ref="manualDialog" class="modal">
      <form class="modal-box max-w-lg" @submit.prevent="saveManual">
        <h3 class="mb-3 font-semibold">Manual transaction</h3>
        <div class="grid grid-cols-2 gap-x-3">
          <fieldset class="fieldset">
            <label class="label">Account</label>
            <select v-model="manual.accountId" class="select select-sm w-full" required>
              <option v-for="a in reference.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Date</label>
            <input v-model="manual.date" type="date" class="input input-sm w-full" required />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label">Description</label>
            <input v-model="manual.description" class="input input-sm w-full" required maxlength="500" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Direction</label>
            <div class="segmented w-fit">
              <button type="button" :aria-pressed="manual.direction === 'out'" @click="manual.direction = 'out'">Money out</button>
              <button type="button" :aria-pressed="manual.direction === 'in'" @click="manual.direction = 'in'">Money in</button>
            </div>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Amount (£)</label>
            <input v-model="manual.amount" class="input input-sm w-full tabular-nums" inputmode="decimal" required />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Category</label>
            <CategorySelect v-model="manual.categoryId" class="w-full" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Business</label>
            <select v-model="manual.businessId" class="select select-sm w-full">
              <option :value="null">None</option>
              <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Treatment</label>
            <select v-model="manual.treatment" class="select select-sm w-full">
              <option v-for="t in TREATMENTS" :key="t" :value="t">{{ TREATMENT_LABELS[t] }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Reference</label>
            <input v-model="manual.reference" class="input input-sm w-full" />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label">Notes</label>
            <input v-model="manual.notes" class="input input-sm w-full" />
          </fieldset>
        </div>
        <div class="modal-action">
          <button type="button" class="btn btn-sm" @click="manualDialog?.close()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Add</button>
        </div>
      </form>
      <div class="modal-backdrop" @click="manualDialog?.close()" />
    </dialog>
  </div>
</template>
