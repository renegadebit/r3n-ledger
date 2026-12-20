<script setup lang="ts">
import { ref } from 'vue'
import type { RefundCandidate } from '@shared/accounts'
import { TREATMENT_LABELS, type Transaction, type TransactionDetail, type Treatment } from '@shared/domain'
import { basisPointsToPercent } from '@shared/money'
import { call } from '../api'
import AppIcon from './AppIcon.vue'
import MoneyCell from './MoneyCell.vue'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'
import { useRulesStore } from '../stores/rules'

/** Shows a transaction's original imported data and its full change history. */
const reference = useReferenceStore()
const rulesStore = useRulesStore()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const detail = ref<TransactionDetail | null>(null)
const emit = defineEmits<{ changed: []; split: [transaction: Transaction] }>()
const candidates = ref<RefundCandidate[] | null>(null)
const copyCategorisation = ref(true)

async function open(id: number) {
  candidates.value = null
  try {
    const [d] = await Promise.all([call('transactions:detail', { id }), rulesStore.rules.length ? Promise.resolve() : rulesStore.load()])
    detail.value = d
    dialog.value?.showModal()
  } catch (err) {
    notify.error(err)
  }
}
defineExpose({ open })

async function findCandidates() {
  if (!detail.value) return
  try {
    candidates.value = await call('transactions:refundCandidates', { id: detail.value.transaction.id })
  } catch (err) {
    notify.error(err)
  }
}

async function linkRefund(refundOfId: number | null) {
  if (!detail.value) return
  const id = detail.value.transaction.id
  try {
    await call('transactions:linkRefund', { id, refundOfId, copyCategorisation: copyCategorisation.value })
    notify.success(refundOfId ? 'Linked as a refund' : 'Refund link removed')
    candidates.value = null
    emit('changed')
    detail.value = await call('transactions:detail', { id })
  } catch (err) {
    notify.error(err)
  }
}

function openSplit() {
  if (!detail.value) return
  dialog.value?.close()
  emit('split', detail.value.transaction)
}

const LABELS: Record<string, string> = {
  categoryId: 'Category', businessId: 'Business', merchantId: 'Merchant', merchant: 'Merchant', allowableBp: 'Allowable',
  treatment: 'Treatment', status: 'Status', notes: 'Notes', categorisedByRuleId: 'Rule', refundOfId: 'Refund of', split: 'Split'
}
function show(key: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  switch (key) {
    case 'categoryId': return reference.categoryById.get(Number(v))?.name ?? `#${v}`
    case 'businessId': return reference.businessById.get(Number(v))?.name ?? `#${v}`
    case 'allowableBp': return `${basisPointsToPercent(Number(v))}%`
    case 'treatment': return TREATMENT_LABELS[v as Treatment] ?? String(v)
    case 'categorisedByRuleId': return rulesStore.byId.get(Number(v))?.name ?? `rule #${v} (deleted)`
    case 'merchantId': return `#${v}`
    case 'refundOfId': return `transaction #${v}`
    case 'split': return Array.isArray(v) ? `${v.length} parts` : String(v)
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v)
  }
}
function changeEntries(changes: Record<string, unknown> | null): [string, unknown, unknown][] {
  if (!changes) return []
  return Object.entries(changes).flatMap(([k, v]) => (Array.isArray(v) && v.length === 2 ? [[k, v[0], v[1]] as [string, unknown, unknown]] : []))
}
const sourceLabel = { user: 'You', rule: 'Rule', import: 'Import', system: 'System' } as const
</script>

<template>
  <dialog ref="dialog" class="modal">
    <div v-if="detail" class="modal-box max-w-3xl">
      <h3 class="font-semibold">{{ detail.transaction.originalDescription }}</h3>
      <div class="mt-1 flex flex-wrap gap-x-4 text-sm text-base-content/70">
        <span class="tabular-nums">{{ detail.transaction.date }}</span>
        <MoneyCell :value="detail.transaction.amountMinor" colour />
        <span>{{ reference.accountById.get(detail.transaction.accountId)?.name }}</span>
        <span v-if="detail.importFileName">from {{ detail.importFileName }}</span>
        <span v-if="detail.transaction.categorisedByRuleId">
          categorised by rule “{{ rulesStore.byId.get(detail.transaction.categorisedByRuleId)?.name ?? '?' }}”
        </span>
      </div>

      <div class="mt-3 flex flex-wrap gap-2">
        <button class="btn btn-sm" @click="openSplit"><AppIcon name="split" /> {{ detail.allocations.length ? 'Edit split…' : 'Split…' }}</button>
        <button v-if="!detail.transaction.refundOfId" class="btn btn-sm" @click="findCandidates"><AppIcon name="refund" /> Mark as a refund of…</button>
      </div>

      <div v-if="detail.allocations.length" class="mt-4">
        <div class="mb-1 text-sm font-semibold">Split into {{ detail.allocations.length }} parts</div>
        <table class="data-table table table-sm">
          <tbody>
            <tr v-for="a in detail.allocations" :key="a.id">
              <td class="w-28 text-right"><MoneyCell :value="Math.abs(a.amountMinor)" /></td>
              <td>{{ TREATMENT_LABELS[a.treatment] }}</td>
              <td>{{ a.businessId ? reference.businessById.get(a.businessId)?.name : '—' }}</td>
              <td>{{ a.categoryId ? reference.categoryById.get(a.categoryId)?.name : '—' }}</td>
              <td class="text-right tabular-nums">{{ a.allowableBp === null ? '' : `${basisPointsToPercent(a.allowableBp)}%` }}</td>
              <td class="text-base-content/60">{{ a.notes }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="detail.refundOf" class="mt-4 flex items-center gap-3 text-sm">
        <span>Refund of <b class="tabular-nums">{{ detail.refundOf.date }}</b> {{ detail.refundOf.description }}
          <MoneyCell :value="detail.refundOf.amountMinor" colour /></span>
        <button class="btn btn-ghost btn-xs" @click="linkRefund(null)">Unlink</button>
      </div>
      <div v-if="detail.refunds.length" class="mt-4 text-sm">
        <div class="mb-1 font-semibold">Refunded by</div>
        <div v-for="r in detail.refunds" :key="r.id" class="flex gap-3">
          <span class="tabular-nums">{{ r.date }}</span><span>{{ r.description }}</span><MoneyCell :value="r.amountMinor" colour />
        </div>
      </div>

      <div v-if="candidates" class="mt-4 rounded-box border border-base-300 p-3">
        <div class="mb-2 flex items-center gap-3 text-sm">
          <span class="font-semibold">Which payment does this refund?</span>
          <label class="flex cursor-pointer items-center gap-2 text-base-content/80">
            <input v-model="copyCategorisation" type="checkbox" class="checkbox checkbox-sm" /> Copy its category, business and split
          </label>
          <div class="flex-1" />
          <button class="btn btn-ghost btn-xs" @click="candidates = null">Cancel</button>
        </div>
        <div v-if="!candidates.length" class="text-sm text-base-content/60">
          No earlier {{ detail.transaction.amountMinor > 0 ? 'payments' : 'receipts' }} from this merchant or for this amount in the last 400 days.
        </div>
        <table v-else class="data-table table table-sm">
          <tbody>
            <tr v-for="c in candidates" :key="c.id" class="hoverable">
              <td class="tabular-nums">{{ c.date }}</td>
              <td class="max-w-64 truncate">{{ c.description }}</td>
              <td class="text-right"><MoneyCell :value="c.amountMinor" colour /></td>
              <td>{{ c.categoryId ? reference.categoryById.get(c.categoryId)?.name : '' }}</td>
              <td><span v-if="c.exactAmount" class="badge badge-sm badge-soft badge-success">same amount</span></td>
              <td class="text-right"><button class="btn btn-primary btn-xs" @click="linkRefund(c.id)">Link</button></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="detail.raw" class="mt-4">
        <div class="mb-1 text-sm font-semibold">Original bank data</div>
        <table class="table table-xs">
          <tbody>
            <tr v-for="(v, k) in detail.raw" :key="k">
              <th class="w-48 font-normal text-base-content/60">{{ k }}</th>
              <td class="font-mono text-xs">{{ v }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mt-4">
        <div class="mb-1 text-sm font-semibold">History</div>
        <div v-if="detail.history.length === 0" class="text-sm text-base-content/60">No changes since import.</div>
        <ul class="space-y-1 text-sm">
          <li v-for="h in detail.history" :key="h.id" class="flex gap-3">
            <span class="w-36 shrink-0 tabular-nums text-base-content/60">{{ h.createdAt.slice(0, 16).replace('T', ' ') }}</span>
            <span class="w-28 shrink-0">
              {{ sourceLabel[h.source] }}<template v-if="h.ruleId">: {{ rulesStore.byId.get(h.ruleId)?.name ?? `#${h.ruleId}` }}</template>
            </span>
            <span v-if="h.action === 'create'">Created</span>
            <span v-else class="flex flex-wrap gap-x-3">
              <span v-for="[k, a, b] in changeEntries(h.changes)" :key="k">
                {{ LABELS[k] ?? k }}: <span class="text-base-content/50 line-through">{{ show(k, a) }}</span> → {{ show(k, b) }}
              </span>
            </span>
          </li>
        </ul>
      </div>
      <div class="modal-action">
        <button class="btn btn-sm" @click="dialog?.close()">Close</button>
      </div>
    </div>
    <div class="modal-backdrop" @click="dialog?.close()" />
  </dialog>
</template>
