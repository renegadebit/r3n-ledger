<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { describeConditions, ACTION_LABELS, type Rule, type RuleApplyResult, type RuleSaveInput } from '@shared/rules'
import { TREATMENT_LABELS, type MerchantSummary, type Treatment } from '@shared/domain'
import { basisPointsToPercent, formatMinor } from '@shared/money'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import MoneyCell from '../components/MoneyCell.vue'
import RuleEditor from '../components/RuleEditor.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'
import { useRulesStore } from '../stores/rules'

const app = useAppStore()
const reference = useReferenceStore()
const rulesStore = useRulesStore()
const notify = useNotifications()

const tab = ref<'rules' | 'merchants'>('rules')
const search = ref('')
const editorDialog = ref<HTMLDialogElement>()
const editing = ref<RuleSaveInput | null>(null)

onMounted(async () => {
  try {
    await rulesStore.load()
    if (rulesStore.pendingDraft) {
      openEditor(rulesStore.pendingDraft)
      rulesStore.pendingDraft = null
    }
  } catch (err) {
    notify.error(err)
  }
})

const filtered = computed(() => {
  const s = search.value.trim().toLowerCase()
  if (!s) return rulesStore.rules
  return rulesStore.rules.filter((r) => r.name.toLowerCase().includes(s) || describe(r).toLowerCase().includes(s))
})

const describe = (r: Pick<Rule, 'conditions' | 'matchMode'>) =>
  describeConditions(r, { account: (id) => reference.accountById.get(id)?.name ?? `#${id}`, money: (m) => formatMinor(m) })

function describeActions(r: Rule): string {
  return r.actions
    .map((a) => {
      switch (a.action) {
        case 'set_category': return reference.categoryById.get(Number(a.value))?.name ?? `category #${a.value}`
        case 'set_business': return reference.businessById.get(Number(a.value))?.name ?? `business #${a.value}`
        case 'set_merchant': return `merchant “${a.value}”`
        case 'set_allowable': return `${basisPointsToPercent(Number(a.value))}% allowable`
        case 'set_treatment': return TREATMENT_LABELS[a.value as Treatment] ?? a.value
        case 'flag_review': return 'flag for review'
        default: return ACTION_LABELS[a.action]
      }
    })
    .join(' · ')
}

async function openEditor(rule?: RuleSaveInput) {
  editing.value = rule ?? {
    name: '',
    priority: 100,
    conditions: [{ field: 'merchant', operator: 'contains', value: '' }],
    actions: [{ action: 'set_category', value: '' }]
  }
  await nextTick()
  editorDialog.value?.showModal()
}
function editRule(r: Rule) {
  void openEditor({ ...r })
}
function duplicateRule(r: Rule) {
  void openEditor({ ...r, id: undefined, name: `${r.name} (copy)` })
}

async function saveRule(input: RuleSaveInput) {
  try {
    const saved = await call('rules:save', input)
    editorDialog.value?.close()
    editing.value = null
    await rulesStore.load()
    notify.success(`Rule “${saved.name}” saved`)
    // Offer to apply it straight away
    openApply([saved.id])
  } catch (err) {
    notify.error(err)
  }
}

async function toggle(r: Rule) {
  try {
    await call('rules:setEnabled', { id: r.id, enabled: !r.isEnabled })
    await rulesStore.load()
  } catch (err) {
    notify.error(err)
  }
}

async function removeRule(r: Rule) {
  if (!confirm(`Delete rule “${r.name}”? Transactions it categorised keep their values.`)) return
  try {
    await call('rules:delete', { id: r.id })
    await rulesStore.load()
  } catch (err) {
    notify.error(err)
  }
}

async function move(r: Rule, delta: -1 | 1) {
  const ids = rulesStore.rules.map((x) => x.id)
  const i = ids.indexOf(r.id)
  const j = i + delta
  if (j < 0 || j >= ids.length) return
  ;[ids[i], ids[j]] = [ids[j]!, ids[i]!]
  try {
    await call('rules:reorder', { ids })
    await rulesStore.load()
  } catch (err) {
    notify.error(err)
  }
}

// ---------------------------------------------------------------- apply dialog
const applyDialog = ref<HTMLDialogElement>()
const applyOptions = reactive({
  ruleIds: undefined as number[] | undefined,
  scope: 'year' as 'year' | 'all' | 'account',
  accountId: null as number | null,
  includeAuto: true,
  overwriteReviewed: false
})
const applyResult = ref<RuleApplyResult | null>(null)
const applying = ref(false)

function openApply(ruleIds?: number[]) {
  applyOptions.ruleIds = ruleIds
  applyOptions.overwriteReviewed = false
  applyResult.value = null
  applyDialog.value?.showModal()
  void runApply(true)
}

function scope() {
  if (applyOptions.scope === 'year') return { start: app.range.start, end: app.range.end }
  if (applyOptions.scope === 'account' && applyOptions.accountId) return { accountId: applyOptions.accountId }
  return {}
}

async function runApply(dryRun: boolean) {
  applying.value = true
  try {
    const res = await call('rules:apply', {
      scope: scope(),
      ruleIds: applyOptions.ruleIds,
      includeAuto: applyOptions.includeAuto,
      overwriteReviewed: applyOptions.overwriteReviewed,
      dryRun
    })
    applyResult.value = res
    if (!dryRun) {
      notify.success(`Rules updated ${res.changed} transaction${res.changed === 1 ? '' : 's'}`)
      applyDialog.value?.close()
      await rulesStore.load()
    }
  } catch (err) {
    notify.error(err)
  } finally {
    applying.value = false
  }
}

const ruleName = (id: number) => rulesStore.byId.get(id)?.name ?? `Rule #${id}`
function describeChange(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (key === 'categoryId') return reference.categoryById.get(Number(value))?.name ?? String(value)
  if (key === 'businessId') return reference.businessById.get(Number(value))?.name ?? String(value)
  if (key === 'allowableBp') return `${basisPointsToPercent(Number(value))}%`
  if (key === 'treatment') return TREATMENT_LABELS[value as Treatment] ?? String(value)
  if (key === 'categorisedByRuleId') return ruleName(Number(value))
  return String(value)
}
const changeLabels: Record<string, string> = {
  categoryId: 'Category', businessId: 'Business', allowableBp: 'Allowable', treatment: 'Treatment', merchant: 'Merchant', status: 'Status', categorisedByRuleId: 'Rule'
}

// ---------------------------------------------------------------- merchants
const merchants = ref<MerchantSummary[]>([])
async function loadMerchants() {
  try {
    merchants.value = await call('merchants:list')
  } catch (err) {
    notify.error(err)
  }
}
async function renameMerchant(m: MerchantSummary, e: Event) {
  const name = (e.target as HTMLInputElement).value.trim()
  if (!name || name === m.name) return
  try {
    await call('merchants:rename', { id: m.id, name })
    notify.success('Merchant renamed')
    await loadMerchants()
  } catch (err) {
    notify.error(err)
    ;(e.target as HTMLInputElement).value = m.name
  }
}
function showMerchants() {
  tab.value = 'merchants'
  void loadMerchants()
}
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <div class="page-toolbar">
        <div role="tablist" class="segmented">
          <button role="tab" :aria-selected="tab === 'rules'" @click="tab = 'rules'">Rules ({{ rulesStore.rules.length }})</button>
          <button role="tab" :aria-selected="tab === 'merchants'" @click="showMerchants">Merchants</button>
        </div>
        <template v-if="tab === 'rules'">
          <input v-model="search" type="search" class="input input-sm w-64" placeholder="Filter rules…" />
          <div class="flex-1" />
          <button class="btn btn-sm" :disabled="!rulesStore.rules.length" @click="openApply()">Apply rules…</button>
          <button class="btn btn-primary btn-sm" @click="openEditor()"><AppIcon name="plus" /> New rule</button>
        </template>
      </div>

      <div v-if="tab === 'rules'" class="page-body">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th class="w-24">Order</th><th>Name</th><th>When</th><th>Then</th>
              <th class="text-right">Matches</th><th>Last matched</th><th>On</th><th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="filtered.length === 0">
              <td colspan="8" class="py-8! text-center text-base-content/60">
                No rules yet. Categorise merchant groups in the <RouterLink to="/review" class="link">Review Queue</RouterLink> to create rules as you go.
              </td>
            </tr>
            <tr v-for="r in filtered" :key="r.id" class="hoverable" :class="r.isEnabled ? '' : 'opacity-50'" @dblclick="editRule(r)">
              <td class="whitespace-nowrap">
                <span class="tabular-nums text-base-content/60">{{ r.priority }}</span>
                <button class="btn btn-ghost btn-xs px-1" title="Move up" :disabled="!!search" @click="move(r, -1)">▲</button>
                <button class="btn btn-ghost btn-xs px-1" title="Move down" :disabled="!!search" @click="move(r, 1)">▼</button>
              </td>
              <td class="font-medium">
                {{ r.name }}
                <span v-if="!r.stopProcessing" class="badge badge-xs badge-ghost ml-1" title="Lower-priority rules also run">continues</span>
              </td>
              <td class="max-w-md text-base-content/80">{{ describe(r) }}</td>
              <td class="max-w-sm">{{ describeActions(r) }}</td>
              <td class="tabular-nums text-right">{{ r.matchCount }}</td>
              <td class="tabular-nums whitespace-nowrap text-base-content/60">{{ r.lastMatchedAt?.slice(0, 10) ?? '—' }}</td>
              <td><input type="checkbox" class="toggle toggle-sm toggle-primary" :checked="r.isEnabled" @change="toggle(r)" /></td>
              <td class="whitespace-nowrap text-right">
                <button class="btn btn-ghost btn-xs" @click="editRule(r)">Edit</button>
                <button class="btn btn-ghost btn-xs" @click="duplicateRule(r)">Copy</button>
                <button class="btn btn-ghost btn-xs" @click="openApply([r.id])">Apply</button>
                <button class="btn btn-ghost btn-xs text-error" @click="removeRule(r)">Delete</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-else class="page-body">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr><th>Merchant name (click to rename)</th><th>Recognised from bank text</th><th class="text-right">Transactions</th></tr>
          </thead>
          <tbody>
            <tr v-if="merchants.length === 0">
              <td colspan="3" class="py-8! text-center text-base-content/60">Merchants are created when you categorise groups in the Review Queue or a rule sets a merchant name.</td>
            </tr>
            <tr v-for="m in merchants" :key="m.id" class="hoverable">
              <td><input class="input input-sm w-64 font-medium" :value="m.name" @change="renameMerchant(m, $event)" /></td>
              <td class="text-base-content/70">{{ m.aliases.join(' · ') }}</td>
              <td class="tabular-nums text-right">{{ m.transactionCount }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Rule editor -->
    <dialog ref="editorDialog" class="modal" @close="editing = null">
      <div class="modal-box max-w-3xl">
        <h3 class="mb-3 font-semibold">{{ editing?.id ? 'Edit rule' : 'New rule' }}</h3>
        <RuleEditor v-if="editing" :initial="editing" @save="saveRule" @cancel="editorDialog?.close()" />
      </div>
    </dialog>

    <!-- Apply rules -->
    <dialog ref="applyDialog" class="modal">
      <div class="modal-box max-w-4xl">
        <h3 class="mb-3 font-semibold">
          Apply {{ applyOptions.ruleIds?.length === 1 ? `“${ruleName(applyOptions.ruleIds[0]!)}”` : 'all enabled rules' }}
        </h3>
        <div class="flex flex-wrap items-center gap-3 text-sm">
          <select v-model="applyOptions.scope" class="select select-sm w-48" @change="runApply(true)">
            <option value="year">{{ app.customRange ? '' : 'Tax year ' }}{{ app.rangeText }}</option>
            <option value="all">All years</option>
            <option value="account">One account…</option>
          </select>
          <select v-if="applyOptions.scope === 'account'" v-model="applyOptions.accountId" class="select select-sm w-48" @change="runApply(true)">
            <option :value="null" disabled>Choose account</option>
            <option v-for="a in reference.accounts" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
          <label class="label cursor-pointer gap-2">
            <input v-model="applyOptions.includeAuto" type="checkbox" class="checkbox checkbox-sm" @change="runApply(true)" /> Re-check rule-categorised transactions
          </label>
          <label class="label cursor-pointer gap-2 text-warning">
            <input v-model="applyOptions.overwriteReviewed" type="checkbox" class="checkbox checkbox-sm checkbox-warning" @change="runApply(true)" /> Also change manually reviewed
          </label>
        </div>

        <div v-if="applyResult" class="mt-3 text-sm">
          <div class="flex flex-wrap gap-x-5">
            <span><b>{{ applyResult.examined }}</b> examined</span>
            <span><b>{{ applyResult.matched }}</b> matched</span>
            <span><b>{{ applyResult.changed }}</b> will change</span>
            <span v-if="applyResult.skippedReviewed" class="text-base-content/70"><b>{{ applyResult.skippedReviewed }}</b> reviewed left unchanged</span>
          </div>
          <div v-if="applyResult.conflicts.length" class="mt-2 rounded-box border border-warning/50 p-2">
            <div class="mb-1 font-semibold text-warning">Conflicts (higher-priority rule wins)</div>
            <div v-for="c in applyResult.conflicts" :key="`${c.field}${c.winnerRuleId}${c.loserRuleId}`">
              {{ changeLabels[c.field] ?? c.field }}: <b>{{ ruleName(c.winnerRuleId) }}</b> overrides {{ ruleName(c.loserRuleId) }} on {{ c.count }} transaction{{ c.count === 1 ? '' : 's' }}
            </div>
          </div>
          <div class="mt-2 max-h-80 overflow-auto rounded-box border border-base-300">
            <table class="data-table table table-sm table-pin-rows">
              <thead><tr><th>Date</th><th>Description</th><th class="text-right">Amount</th><th>Changes</th></tr></thead>
              <tbody>
                <tr v-for="row in applyResult.sample" :key="row.transactionId">
                  <td class="tabular-nums whitespace-nowrap">{{ row.date }}</td>
                  <td class="max-w-56 truncate">{{ row.description }}</td>
                  <td class="text-right"><MoneyCell :value="row.amountMinor" colour /></td>
                  <td>
                    <span v-for="(v, k) in row.changes" v-show="k !== 'categorisedByRuleId' && k !== 'status'" :key="k" class="mr-3 whitespace-nowrap">
                      {{ changeLabels[k] ?? k }}: <span class="text-base-content/50 line-through">{{ describeChange(String(k), v[0]) }}</span> → {{ describeChange(String(k), v[1]) }}
                    </span>
                  </td>
                </tr>
                <tr v-if="applyResult.sample.length === 0"><td colspan="4" class="py-4! text-center text-base-content/60">Nothing to change.</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="modal-action">
          <span v-if="applying" class="loading loading-spinner loading-sm" />
          <button class="btn btn-sm" @click="applyDialog?.close()">Close</button>
          <button class="btn btn-primary btn-sm" :disabled="applying || !applyResult?.changed" @click="runApply(false)">
            Apply to {{ applyResult?.changed ?? 0 }} transaction{{ applyResult?.changed === 1 ? '' : 's' }}
          </button>
        </div>
      </div>
      <div class="modal-backdrop" @click="applyDialog?.close()" />
    </dialog>
  </div>
</template>
