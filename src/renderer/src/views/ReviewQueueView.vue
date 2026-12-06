<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { TREATMENT_LABELS, TREATMENTS, type ReviewGroup, type Transaction, type Treatment } from '@shared/domain'
import { percentToBasisPoints } from '@shared/money'
import { call } from '../api'
import CategorySelect from '../components/CategorySelect.vue'
import MoneyCell from '../components/MoneyCell.vue'
import TransactionDetailDialog from '../components/TransactionDetailDialog.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const app = useAppStore()
const reference = useReferenceStore()
const notify = useNotifications()

const allYears = ref(false)
const filter = ref('')
const groups = ref<ReviewGroup[]>([])
const index = ref(0)
const loading = ref(false)
const applying = ref(false)
const groupRows = ref<Transaction[]>([])
const categoryBox = ref<InstanceType<typeof CategorySelect>>()
const filterInput = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()
const detail = ref<InstanceType<typeof TransactionDetailDialog>>()

const range = computed(() => (allYears.value ? {} : { start: app.range.start, end: app.range.end }))
const visible = computed(() => {
  const f = filter.value.trim().toLowerCase()
  return f ? groups.value.filter((g) => g.key.toLowerCase().includes(f)) : groups.value
})
const current = computed<ReviewGroup | undefined>(() => visible.value[index.value])
const remaining = computed(() => groups.value.reduce((s, g) => s + g.count, 0))

const form = reactive({
  merchantName: '',
  treatment: 'normal' as Treatment,
  categoryId: null as number | null,
  businessId: null as number | null,
  allowable: '',
  createRule: true,
  ruleDirection: null as 'in' | 'out' | null
})

async function loadGroups() {
  loading.value = true
  try {
    groups.value = await call('review:groups', range.value)
    if (index.value >= visible.value.length) index.value = Math.max(0, visible.value.length - 1)
  } catch (err) {
    notify.error(err)
  } finally {
    loading.value = false
  }
}

/** Prefill the decision form from the group's history, if any. */
function resetForm(g: ReviewGroup | undefined) {
  if (!g) return
  const s = g.suggestion
  Object.assign(form, {
    merchantName: g.key,
    treatment: s?.treatment ?? 'normal',
    categoryId: s?.categoryId ?? null,
    businessId: s?.businessId ?? reference.businesses[0]?.id ?? null,
    allowable: '',
    createRule: true,
    ruleDirection: g.inMinor === 0 ? 'out' : g.outMinor === 0 ? 'in' : null
  })
}

async function loadGroupRows(g: ReviewGroup | undefined) {
  groupRows.value = []
  if (!g) return
  try {
    const page = await call('transactions:list', { ...range.value, merchant: g.key, needsReview: true, pageSize: 200, sortBy: 'date', sortDir: 'desc' })
    groupRows.value = page.rows
  } catch (err) {
    notify.error(err)
  }
}

watch(current, (g, old) => {
  if (g?.key !== old?.key) {
    resetForm(g)
    void loadGroupRows(g)
    void nextTick(() => listEl.value?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }))
  }
})
watch([() => app.range, allYears], () => {
  index.value = 0
  void loadGroups()
})
watch(filter, () => (index.value = 0))
onMounted(loadGroups)

const canApply = computed(() => !!current.value && (form.categoryId !== null || form.treatment !== 'normal') && !applying.value)

async function apply() {
  const g = current.value
  if (!g || !canApply.value) {
    if (g) notify.warning('Choose a category, or mark the group as personal, transfer or excluded')
    return
  }
  let allowableBp: number | null = null
  if (form.allowable.trim() !== '') {
    const pct = Number(form.allowable)
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return notify.warning('Allowable % must be between 0 and 100')
    allowableBp = percentToBasisPoints(pct)
  }
  applying.value = true
  try {
    const res = await call('review:applyGroup', {
      merchantKey: g.key,
      ...range.value,
      merchantName: form.merchantName.trim() || null,
      categoryId: form.treatment === 'normal' || form.categoryId ? form.categoryId : null,
      businessId: form.treatment === 'normal' ? form.businessId : null,
      treatment: form.treatment,
      allowableBp,
      createRule: form.createRule,
      ruleDirection: form.ruleDirection
    })
    notify.success(`${res.updated} transaction${res.updated === 1 ? '' : 's'} categorised${res.ruleId ? ' · rule saved' : ''}`)
    await loadGroups()
  } catch (err) {
    notify.error(err)
  } finally {
    applying.value = false
  }
}

function move(delta: number) {
  const n = visible.value.length
  if (n === 0) return
  index.value = Math.min(n - 1, Math.max(0, index.value + delta))
}

function setTreatment(t: Treatment) {
  form.treatment = t
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement

function onKeydown(e: KeyboardEvent) {
  if (document.querySelector('dialog[open]')) return
  if (e.key === 'Enter' && (e.ctrlKey || !isTyping(e.target))) {
    e.preventDefault()
    void apply()
    return
  }
  if (e.key === 'Escape' && isTyping(e.target)) {
    ;(e.target as HTMLElement).blur()
    return
  }
  if (isTyping(e.target) || e.ctrlKey || e.altKey || e.metaKey) return
  const key = e.key.toLowerCase()
  const handled = (() => {
    switch (key) {
      case 'arrowdown': case 'j': case 's': move(1); return true
      case 'arrowup': case 'k': move(-1); return true
      case 'b': setTreatment('normal'); return true
      case 'p': setTreatment('personal'); return true
      case 't': setTreatment('transfer'); return true
      case 'x': setTreatment('excluded'); return true
      case 'r': form.createRule = !form.createRule; return true
      case 'c': (categoryBox.value?.$el as HTMLSelectElement | undefined)?.focus(); return true
      case '/': filterInput.value?.focus(); return true
      default: return false
    }
  })()
  if (handled) e.preventDefault()
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

const treatmentKeys: Record<Treatment, string> = { normal: 'B', personal: 'P', transfer: 'T', excluded: 'X' }
const suggestionText = computed(() => {
  const s = current.value?.suggestion
  if (!s) return ''
  const parts = [s.treatment !== 'normal' ? TREATMENT_LABELS[s.treatment] : null, s.categoryId ? reference.categoryById.get(s.categoryId)?.name : null].filter(Boolean)
  return `${parts.join(' · ')} (${s.count} earlier transaction${s.count === 1 ? '' : 's'})`
})
</script>

<template>
  <div class="page">
    <div class="page-toolbar">
      <input ref="filterInput" v-model="filter" type="search" class="input input-sm w-64" placeholder="Filter merchants… (/)" />
      <label class="label cursor-pointer gap-2 text-sm">
        <input v-model="allYears" type="checkbox" class="checkbox checkbox-xs" /> All tax years
      </label>
      <span class="text-sm text-base-content/70">
        <b>{{ groups.length }}</b> merchant{{ groups.length === 1 ? '' : 's' }} · <b>{{ remaining }}</b> transaction{{ remaining === 1 ? '' : 's' }} to review
        <template v-if="!allYears"> in {{ app.rangeText }}</template>
      </span>
      <span v-if="loading" class="loading loading-spinner loading-xs" />
      <div class="flex-1" />
      <span class="hidden text-xs text-base-content/50 xl:inline">
        <kbd class="kbd kbd-xs">↑</kbd><kbd class="kbd kbd-xs">↓</kbd> move · <kbd class="kbd kbd-xs">B</kbd><kbd class="kbd kbd-xs">P</kbd><kbd class="kbd kbd-xs">T</kbd><kbd class="kbd kbd-xs">X</kbd> treatment ·
        <kbd class="kbd kbd-xs">C</kbd> category · <kbd class="kbd kbd-xs">R</kbd> rule · <kbd class="kbd kbd-xs">Enter</kbd> apply · <kbd class="kbd kbd-xs">S</kbd> skip
      </span>
    </div>

    <div v-if="!loading && groups.length === 0" class="p-8 text-center text-base-content/70">
      <div class="text-lg font-semibold">Nothing to review 🎉</div>
      <div class="mt-1 text-sm">Every transaction {{ allYears ? '' : `in ${app.rangeText} ` }}has been categorised.</div>
    </div>

    <div v-else class="flex min-h-0 flex-1">
      <!-- Group list -->
      <ul ref="listEl" class="w-96 shrink-0 overflow-y-auto border-r border-base-300">
        <li
          v-for="(g, i) in visible"
          :key="g.key"
          :data-active="i === index"
          class="cursor-pointer border-b border-base-300/60 px-3 py-2"
          :class="i === index ? 'bg-primary/15 border-l-4 border-l-primary' : 'hover:bg-base-200'"
          @click="index = i"
        >
          <div class="flex items-center gap-2">
            <span class="truncate font-medium">{{ g.key }}</span>
            <span v-if="g.flaggedCount" class="badge badge-xs badge-error badge-soft">flagged</span>
            <span v-if="g.suggestion" class="badge badge-xs badge-info badge-soft" title="Categorised before">seen</span>
            <div class="flex-1" />
            <span class="tabular-nums text-sm text-base-content/60">×{{ g.count }}</span>
          </div>
          <div class="flex gap-3 text-xs text-base-content/60">
            <span v-if="g.outMinor">out <MoneyCell :value="g.outMinor" /></span>
            <span v-if="g.inMinor">in <MoneyCell :value="g.inMinor" class="money-pos" /></span>
            <span class="tabular-nums">{{ g.firstDate === g.lastDate ? g.firstDate : `${g.firstDate} → ${g.lastDate}` }}</span>
          </div>
        </li>
      </ul>

      <!-- Decision panel -->
      <section v-if="current" class="flex min-w-0 flex-1 flex-col">
        <div class="border-b border-base-300 p-4">
          <div class="flex items-baseline gap-3">
            <h2 class="truncate text-lg font-semibold">{{ current.key }}</h2>
            <span class="text-sm text-base-content/60">{{ current.count }} transaction{{ current.count === 1 ? '' : 's' }} · {{ current.types.join(', ') }}</span>
          </div>
          <div v-if="current.suggestion" class="mt-1 text-sm text-info">Previously: {{ suggestionText }}</div>

          <div class="mt-3 grid max-w-4xl grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-4">
            <fieldset class="fieldset col-span-2">
              <label class="label">Treatment</label>
              <div class="join">
                <button
                  v-for="t in TREATMENTS"
                  :key="t"
                  type="button"
                  class="btn btn-sm join-item"
                  :class="form.treatment === t ? 'btn-primary' : ''"
                  @click="setTreatment(t)"
                >
                  {{ TREATMENT_LABELS[t] }} <kbd class="kbd kbd-xs ml-1 opacity-60">{{ treatmentKeys[t] }}</kbd>
                </button>
              </div>
            </fieldset>
            <fieldset class="fieldset col-span-2">
              <label class="label">Merchant name</label>
              <input v-model="form.merchantName" class="input input-sm w-full" />
            </fieldset>
            <fieldset class="fieldset col-span-2">
              <label class="label">Category <kbd class="kbd kbd-xs opacity-60">C</kbd></label>
              <CategorySelect ref="categoryBox" v-model="form.categoryId" class="w-full" :placeholder="form.treatment === 'normal' ? 'Choose category…' : 'None'" />
            </fieldset>
            <fieldset class="fieldset">
              <label class="label">Business</label>
              <select v-model="form.businessId" class="select select-sm w-full" :disabled="form.treatment !== 'normal'">
                <option :value="null">None</option>
                <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
              </select>
            </fieldset>
            <fieldset class="fieldset">
              <label class="label">Allowable %</label>
              <input v-model="form.allowable" class="input input-sm w-full tabular-nums" placeholder="Category default" inputmode="decimal" :disabled="form.treatment !== 'normal'" />
            </fieldset>
          </div>

          <div class="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <label class="label cursor-pointer gap-2">
              <input v-model="form.createRule" type="checkbox" class="checkbox checkbox-sm checkbox-primary" />
              Create rule for future imports <kbd class="kbd kbd-xs opacity-60">R</kbd>
            </label>
            <select v-if="form.createRule" v-model="form.ruleDirection" class="select select-xs w-auto">
              <option :value="null">money in and out</option>
              <option value="out">money out only</option>
              <option value="in">money in only</option>
            </select>
            <div class="flex-1" />
            <button class="btn btn-sm" @click="move(1)">Skip <kbd class="kbd kbd-xs ml-1">S</kbd></button>
            <button class="btn btn-primary btn-sm" :disabled="!canApply" @click="apply">
              <span v-if="applying" class="loading loading-spinner loading-xs" />
              Apply to {{ current.count }} <kbd class="kbd kbd-xs ml-1">Enter</kbd>
            </button>
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-auto">
          <table class="table table-sm table-pin-rows">
            <thead>
              <tr><th>Date</th><th>Description</th><th>Reference</th><th>Type</th><th>Account</th><th class="text-right">Amount</th><th>Status</th></tr>
            </thead>
            <tbody>
              <tr v-for="t in groupRows" :key="t.id" class="cursor-pointer hover:bg-base-200" @dblclick="detail?.open(t.id)">
                <td class="tabular-nums whitespace-nowrap">{{ t.date }}</td>
                <td class="max-w-72 truncate">{{ t.originalDescription }}</td>
                <td class="max-w-56 truncate text-base-content/70">{{ t.reference }}</td>
                <td class="text-base-content/70">{{ t.transactionType }}</td>
                <td class="text-base-content/70">{{ reference.accountById.get(t.accountId)?.name }}</td>
                <td class="text-right"><MoneyCell :value="t.amountMinor" colour /></td>
                <td><span v-if="t.status === 'flagged'" class="badge badge-sm badge-error badge-soft">Flagged</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
    <TransactionDetailDialog ref="detail" />
  </div>
</template>
