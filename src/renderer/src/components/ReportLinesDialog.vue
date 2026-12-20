<script setup lang="ts">
import { computed, ref } from 'vue'
import { LINE_BUCKET_LABELS, type ReportLineFilter, type ReportLinesResult } from '@shared/accounts'
import { basisPointsToPercent } from '@shared/money'
import { call } from '../api'
import MoneyCell from './MoneyCell.vue'
import TransactionDetailDialog from './TransactionDetailDialog.vue'
import SplitDialog from './SplitDialog.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

/**
 * Drill-down: the ledger lines behind one report total. The lines always sum to the
 * figure that was clicked, because reports and drill-downs share one calculation.
 */
const props = defineProps<{ businessId: number | null }>()
const emit = defineEmits<{ changed: [] }>()
const app = useAppStore()
const reference = useReferenceStore()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const detail = ref<InstanceType<typeof TransactionDetailDialog>>()
const split = ref<InstanceType<typeof SplitDialog>>()
const title = ref('')
const filter = ref<ReportLineFilter>({})
const result = ref<ReportLinesResult | null>(null)
const SOURCE = { transaction: '', allocation: 'split part', adjustment: 'adjustment' } as const

const categoryPath = computed(() => new Map(reference.categoryTree.map((c) => [c.category.id, c.path])))
/** Show the column that explains the clicked figure. */
const showExpense = computed(() => result.value?.lines.some((l) => l.expenseMinor !== 0) ?? false)
const showIncome = computed(() => result.value?.lines.some((l) => l.incomeMinor !== 0) ?? false)
const showAmountOnly = computed(() => !showExpense.value && !showIncome.value)

async function load() {
  try {
    result.value = await call('reports:lines', { start: app.range.start, end: app.range.end, businessId: props.businessId, filter: filter.value })
  } catch (err) {
    notify.error(err)
  }
}

async function open(heading: string, f: ReportLineFilter) {
  title.value = heading
  filter.value = f
  result.value = null
  dialog.value?.showModal()
  await load()
}
defineExpose({ open })

function onChanged() {
  void load()
  emit('changed')
}
</script>

<template>
  <dialog ref="dialog" class="modal">
    <div class="modal-box flex max-h-[85vh] max-w-6xl flex-col">
      <h3 class="font-semibold">{{ title }}</h3>
      <div class="text-sm text-base-content/60">
        {{ app.rangeText }}<template v-if="businessId"> · {{ reference.businessById.get(businessId)?.name }}</template>
        <template v-if="result"> · {{ result.totals.count }} line{{ result.totals.count === 1 ? '' : 's' }}</template>
        · double-click a transaction to see or change it
      </div>
      <div class="mt-3 min-h-0 flex-1 overflow-auto">
        <div v-if="!result" class="p-6 text-center"><span class="loading loading-spinner" /></div>
        <table v-else class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th>Date</th><th>Description</th><th>Merchant</th><th>Category</th><th>Business</th>
              <th v-if="showIncome" class="text-right">Income</th>
              <th v-if="showExpense" class="text-right">Spent</th>
              <th v-if="showExpense" class="text-right">Allow %</th>
              <th v-if="showExpense" class="text-right">Allowable</th>
              <th v-if="showAmountOnly" class="text-right">Amount</th>
              <th v-if="showAmountOnly">Counted as</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="l in result.lines"
              :key="`${l.source}-${l.sourceId}`"
              class="hoverable"
              :class="l.transactionId ? 'cursor-pointer' : ''"
              @dblclick="l.transactionId && detail?.open(l.transactionId)"
            >
              <td class="tabular-nums whitespace-nowrap">{{ l.date }}</td>
              <td class="max-w-72 truncate" :title="l.description">
                {{ l.description }}
                <span v-if="SOURCE[l.source]" class="badge badge-xs badge-ghost ml-1">{{ SOURCE[l.source] }}</span>
              </td>
              <td class="max-w-44 truncate">{{ l.merchant ?? '—' }}</td>
              <td class="max-w-56 truncate">{{ l.categoryId ? categoryPath.get(l.categoryId) : '—' }}</td>
              <td class="text-base-content/70">{{ l.businessId ? reference.businessById.get(l.businessId)?.name : '—' }}</td>
              <td v-if="showIncome" class="text-right"><MoneyCell :value="l.incomeMinor" /></td>
              <td v-if="showExpense" class="text-right"><MoneyCell :value="l.expenseMinor" /></td>
              <td v-if="showExpense" class="text-right tabular-nums text-base-content/70">{{ l.effectiveBp === null ? '' : `${basisPointsToPercent(l.effectiveBp)}%` }}</td>
              <td v-if="showExpense" class="text-right"><MoneyCell :value="l.allowableMinor" /></td>
              <td v-if="showAmountOnly" class="text-right"><MoneyCell :value="l.amountMinor" colour /></td>
              <td v-if="showAmountOnly" class="text-base-content/70">{{ LINE_BUCKET_LABELS[l.bucket] }}</td>
            </tr>
          </tbody>
          <tfoot v-if="result.lines.length">
            <tr class="font-semibold">
              <td colspan="5">Total</td>
              <td v-if="showIncome" class="text-right"><MoneyCell :value="result.totals.incomeMinor" /></td>
              <td v-if="showExpense" class="text-right"><MoneyCell :value="result.totals.expenseMinor" /></td>
              <td v-if="showExpense"></td>
              <td v-if="showExpense" class="text-right"><MoneyCell :value="result.totals.allowableMinor" /></td>
              <td v-if="showAmountOnly" class="text-right"><MoneyCell :value="result.totals.amountMinor" colour /></td>
              <td v-if="showAmountOnly"></td>
            </tr>
          </tfoot>
        </table>
        <div v-if="result && !result.lines.length" class="p-6 text-center text-base-content/60">No lines.</div>
      </div>
      <div class="modal-action mt-3">
        <button class="btn btn-sm" @click="dialog?.close()">Close</button>
      </div>
    </div>
    <div class="modal-backdrop" @click="dialog?.close()" />
    <TransactionDetailDialog ref="detail" @changed="onChanged" @split="split?.open($event)" />
    <SplitDialog ref="split" @saved="onChanged" />
  </dialog>
</template>
