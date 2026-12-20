<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ProfitAndLoss } from '@shared/accounts'
import type { OverviewSummary } from '@shared/domain'
import { call } from '../api'
import MoneyCell from '../components/MoneyCell.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const app = useAppStore()
const reference = useReferenceStore()
const notify = useNotifications()
const summary = ref<OverviewSummary | null>(null)
const pl = ref<ProfitAndLoss | null>(null)
const businessId = ref<number | null>(null)

async function load() {
  try {
    const range = { start: app.range.start, end: app.range.end }
    ;[summary.value, pl.value] = await Promise.all([
      call('overview:summary', range),
      call('reports:profit', { ...range, businessId: businessId.value })
    ])
  } catch (err) {
    notify.error(err)
  }
}
watch([() => app.range, businessId], load, { immediate: true })

const unmapped = computed(() => pl.value?.bySaLine.filter((s) => s.code === null) ?? [])
const saIncome = computed(() => pl.value?.bySaLine.filter((s) => s.section === 'income') ?? [])
const saExpense = computed(() => pl.value?.bySaLine.filter((s) => s.section === 'expense') ?? [])
const excludedTotal = computed(() => {
  const e = pl.value?.excluded
  return e ? { count: e.personal.count + e.transfer.count + e.excluded.count, out: e.personal.outMinor + e.transfer.outMinor + e.excluded.outMinor, in: e.personal.inMinor + e.transfer.inMinor + e.excluded.inMinor } : null
})
const BACKUP_REMINDER_DAYS = 30
const backupDue = computed(() => {
  if (!summary.value || summary.value.transactionCount === 0) return null
  const last = app.settings?.lastBackupAt
  if (!last) return 'You haven’t made a backup yet.'
  const days = Math.floor((Date.now() - new Date(last).getTime()) / 86_400_000)
  return days >= BACKUP_REMINDER_DAYS ? `Your last backup was ${days} days ago.` : null
})
const businessName = (id: number | null) => (id === null ? 'No business' : (reference.businessById.get(id)?.name ?? `#${id}`))
</script>

<template>
  <div class="page">
    <div v-if="reference.businesses.length > 1" class="panel page-toolbar shrink-0 flex-row px-4 text-sm">
      <span class="font-semibold">{{ app.customRange ? '' : 'Tax year ' }}{{ app.rangeText }}</span>
      <span class="text-base-content/60 tabular-nums">{{ app.range.start }} to {{ app.range.end }}</span>
      <div class="flex-1" />
      <select v-model="businessId" class="select select-sm w-48">
        <option :value="null">All businesses</option>
        <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
      </select>
    </div>

    <div v-if="summary && pl" class="min-h-0 flex-1 overflow-auto">
      <div v-if="backupDue" role="alert" class="alert alert-soft mb-1.5 py-2 text-sm">
        <span>{{ backupDue }} Keep a copy of your ledger somewhere other than this computer.</span>
        <RouterLink to="/settings" class="btn btn-sm">Back up</RouterLink>
      </div>

      <!-- Things that make the figures incomplete -->
      <div v-if="pl.uncategorised.count || summary.flaggedCount || unmapped.length" class="mb-1.5 flex flex-col gap-1.5">
        <div v-if="pl.uncategorised.count" role="alert" class="alert alert-warning alert-soft py-2 text-sm">
          <span>
            <b>{{ pl.uncategorised.count }}</b> business transaction{{ pl.uncategorised.count === 1 ? ' has' : 's have' }} no category
            (in <MoneyCell :value="pl.uncategorised.inMinor" />, out <MoneyCell :value="pl.uncategorised.outMinor" />) and
            {{ pl.uncategorised.count === 1 ? 'is' : 'are' }} not included in profit.
          </span>
          <RouterLink to="/review" class="btn btn-sm">Review queue</RouterLink>
        </div>
        <div v-if="summary.flaggedCount" role="alert" class="alert alert-info alert-soft py-2 text-sm">
          <span><b>{{ summary.flaggedCount }}</b> transaction{{ summary.flaggedCount === 1 ? ' is' : 's are' }} flagged for a second look.</span>
          <RouterLink :to="{ path: '/transactions', query: { status: 'flagged' } }" class="btn btn-sm">Show</RouterLink>
        </div>
        <div v-if="unmapped.length" role="alert" class="alert alert-soft py-2 text-sm">
          <span>Some categories aren't mapped to a Self Assessment line, so their totals are shown separately below.</span>
          <RouterLink to="/categories" class="btn btn-sm">Categories</RouterLink>
        </div>
      </div>

      <div class="grid items-start gap-1.5 lg:grid-cols-2">
        <!-- Profit -->
        <div class="space-y-1.5">
          <section class="panel px-1.5 pb-3">
          <h2 class="panel-title px-2.5">
            Profit (cash basis)
            <RouterLink to="/reports" class="link text-sm font-normal">Full reports and exports</RouterLink>
          </h2>
          <table class="data-table table table-sm">
            <tbody>
              <tr><th class="font-normal">Business income</th><td class="text-right"><MoneyCell :value="pl.incomeMinor" /></td></tr>
              <tr><th class="font-normal">Business expenses</th><td class="text-right"><MoneyCell :value="pl.expensesMinor" /></td></tr>
              <tr>
                <th class="pl-6! font-normal text-base-content/70" title="Business spending in categories, or at percentages, that don't count as allowable">less: not allowable</th>
                <td class="text-right text-base-content/70"><MoneyCell :value="pl.disallowableExpensesMinor" /></td>
              </tr>
              <tr><th class="font-normal">Allowable expenses</th><td class="text-right"><MoneyCell :value="pl.allowableExpensesMinor" /></td></tr>
              <tr class="total text-base">
                <th>Net profit</th>
                <td class="text-right font-semibold"><MoneyCell :value="pl.netProfitMinor" colour /></td>
              </tr>
            </tbody>
          </table>
          <p class="mt-1 px-2.5 text-xs text-base-content/60">
            Income less allowable expenses, from {{ pl.lineCounts.transaction + pl.lineCounts.allocation }} transaction lines
            <template v-if="pl.lineCounts.allocation">(including {{ pl.lineCounts.allocation }} split parts)</template>
            and {{ pl.lineCounts.adjustment }} adjustment{{ pl.lineCounts.adjustment === 1 ? '' : 's' }}.
          </p>
          </section>

          <section v-if="pl.byBusiness.length > 1" class="panel px-1.5 pb-2">
            <h2 class="panel-title px-2.5">By business</h2>
            <table class="data-table table table-sm">
              <thead><tr><th>Business</th><th class="text-right">Income</th><th class="text-right">Allowable expenses</th><th class="text-right">Net profit</th></tr></thead>
              <tbody>
                <tr v-for="b in pl.byBusiness" :key="b.businessId ?? 'none'">
                  <td :class="b.businessId === null ? 'italic text-base-content/60' : ''">{{ businessName(b.businessId) }}</td>
                  <td class="text-right"><MoneyCell :value="b.incomeMinor" /></td>
                  <td class="text-right"><MoneyCell :value="b.allowableExpensesMinor" /></td>
                  <td class="text-right"><MoneyCell :value="b.netProfitMinor" colour /></td>
                </tr>
              </tbody>
            </table>
          </section>

          <section class="panel px-1.5 pb-2">
          <h2 class="panel-title px-2.5">Not in profit</h2>
          <table class="data-table table table-sm">
            <thead><tr><th></th><th class="text-right">Count</th><th class="text-right">In</th><th class="text-right">Out</th></tr></thead>
            <tbody>
              <tr>
                <td>Personal, transfers and excluded</td>
                <td class="text-right tabular-nums">{{ excludedTotal!.count }}</td>
                <td class="text-right"><MoneyCell :value="excludedTotal!.in" /></td>
                <td class="text-right"><MoneyCell :value="excludedTotal!.out" /></td>
              </tr>
              <tr>
                <td>Non-business categories <span class="text-base-content/50">(drawings, capital introduced…)</span></td>
                <td class="text-right tabular-nums">{{ pl.nonBusiness.count }}</td>
                <td class="text-right"><MoneyCell :value="pl.nonBusiness.inMinor" /></td>
                <td class="text-right"><MoneyCell :value="pl.nonBusiness.outMinor" /></td>
              </tr>
              <tr>
                <td>Uncategorised</td>
                <td class="text-right tabular-nums">{{ pl.uncategorised.count }}</td>
                <td class="text-right"><MoneyCell :value="pl.uncategorised.inMinor" /></td>
                <td class="text-right"><MoneyCell :value="pl.uncategorised.outMinor" /></td>
              </tr>
            </tbody>
          </table>
          </section>
        </div>

        <!-- Self Assessment lines -->
        <div class="space-y-1.5">
          <section class="panel px-1.5 pb-3">
          <h2 class="panel-title px-2.5">Self Assessment summary</h2>
          <div v-if="!pl.bySaLine.length" class="px-2.5 text-sm text-base-content/60">Nothing categorised in this period yet.</div>
          <table v-else class="data-table table table-sm">
            <thead>
              <tr><th>Line</th><th class="text-right">Total</th><th class="text-right" title="Disallowable expenses">Not allowable</th></tr>
            </thead>
            <tbody>
              <tr v-for="s in saIncome" :key="`i-${s.code}`">
                <td :class="s.code ? '' : 'text-warning'">{{ s.label }}</td>
                <td class="text-right"><MoneyCell :value="s.totalMinor" /></td>
                <td></td>
              </tr>
              <tr v-if="saIncome.length && saExpense.length"><td colspan="3" class="py-1"></td></tr>
              <tr v-for="s in saExpense" :key="`e-${s.code}`">
                <td :class="s.code ? '' : 'text-warning'">{{ s.label }}</td>
                <td class="text-right"><MoneyCell :value="s.totalMinor" /></td>
                <td class="text-right text-base-content/70"><MoneyCell :value="s.disallowableMinor || null" /></td>
              </tr>
            </tbody>
          </table>
          <p class="mt-2 px-2.5 text-xs text-base-content/60">
            Self-employment expense lines with any disallowable part, for the cash basis. Check the figures and box numbers against the
            current HMRC form before you file.
          </p>
          </section>

          <section class="panel px-1.5 pb-2">
          <h2 class="panel-title px-2.5">Housekeeping</h2>
          <table class="data-table table table-sm">
            <tbody>
              <tr><th class="font-normal text-base-content/70">Transactions in period</th><td class="text-right tabular-nums">{{ summary.transactionCount }}</td></tr>
              <tr><th class="font-normal text-base-content/70">Active bank accounts</th><td class="text-right tabular-nums">{{ summary.accountCount }}</td></tr>
              <tr><th class="font-normal text-base-content/70">Enabled rules</th><td class="text-right tabular-nums">{{ summary.ruleCount }}</td></tr>
              <tr><th class="font-normal text-base-content/70">Last import</th><td class="text-right">{{ summary.lastImportAt?.slice(0, 16).replace('T', ' ') ?? '—' }}</td></tr>
            </tbody>
          </table>
          </section>
        </div>
      </div>

      <div v-if="summary.accountCount === 0" class="panel mt-1.5 block p-4 text-sm">
        <div class="mb-1 font-semibold">Getting started</div>
        <ol class="list-inside list-decimal text-base-content/80">
          <li><RouterLink class="link" to="/accounts">Add a bank account</RouterLink></li>
          <li><RouterLink class="link" to="/businesses">Name your business</RouterLink> (one is created for you)</li>
          <li>Import a statement, categorise, review, then report and export.</li>
        </ol>
      </div>
      <p class="px-4 py-3 text-xs text-base-content/60">
        R3N Ledger helps you prepare figures for your accounts. It does not provide tax advice or file returns with HMRC.
      </p>
    </div>
  </div>
</template>
