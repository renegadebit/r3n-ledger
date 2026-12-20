<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CsvExportKind, ProfitAndLoss, ReportLineFilter, SavedFile } from '@shared/accounts'
import { SA_CATEGORY_BY_CODE } from '@shared/selfAssessment'
import { call } from '../api'
import MoneyCell from '../components/MoneyCell.vue'
import ReportLinesDialog from '../components/ReportLinesDialog.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const app = useAppStore()
const reference = useReferenceStore()
const notify = useNotifications()
const pl = ref<ProfitAndLoss | null>(null)
const businessId = ref<number | null>(null)
const lines = ref<InstanceType<typeof ReportLinesDialog>>()
const exporting = ref(false)

const TABS = [
  { id: 'pl', label: 'Profit & loss' },
  { id: 'sa', label: 'Self Assessment' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'suppliers', label: 'Suppliers' },
  { id: 'sources', label: 'Income sources' },
  { id: 'businesses', label: 'Businesses' },
  { id: 'excluded', label: 'Not in profit' }
] as const
type TabId = (typeof TABS)[number]['id']
const tab = ref<TabId>('pl')

async function load() {
  try {
    pl.value = await call('reports:profit', { start: app.range.start, end: app.range.end, businessId: businessId.value })
  } catch (err) {
    notify.error(err)
  }
}
watch([() => app.range, businessId], load, { immediate: true })

const categoryPath = computed(() => new Map(reference.categoryTree.map((c) => [c.category.id, c.path])))
const drill = (title: string, filter: ReportLineFilter) => lines.value?.open(title, filter)
const businessName = (id: number | null) => (id === null ? 'No business' : (reference.businessById.get(id)?.name ?? `#${id}`))
const saLabel = (code: string | null) => (code ? (SA_CATEGORY_BY_CODE.get(code)?.label ?? code) : 'Not mapped')
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const maxMonth = computed(() => Math.max(1, ...(pl.value?.byMonth ?? []).map((m) => Math.max(m.incomeMinor, m.expensesMinor))))
const excludedRows = computed(() =>
  pl.value
    ? ([
        ['personal', 'Personal', pl.value.excluded.personal],
        ['transfer', 'Internal transfers', pl.value.excluded.transfer],
        ['excluded', 'Excluded', pl.value.excluded.excluded],
        ['nonBusiness', 'Non-business categories (drawings, capital introduced…)', pl.value.nonBusiness],
        ['uncategorised', 'Uncategorised: categorise these before filing', pl.value.uncategorised]
      ] as const)
    : []
)

async function exportFile(action: () => Promise<SavedFile>) {
  exporting.value = true
  try {
    const res = await action()
    if (res.saved) notify.success(`Saved ${res.fileName}`, { action: { label: 'Show in folder', run: () => void call('exports:revealLast').catch(notify.error) } })
  } catch (err) {
    notify.error(err)
  } finally {
    exporting.value = false
  }
}
const scope = () => ({ start: app.range.start, end: app.range.end, businessId: businessId.value })
const exportWorkbook = () => exportFile(() => call('exports:workbook', scope()))
const exportCsv = (kind: CsvExportKind) => exportFile(() => call('exports:csv', { ...scope(), kind }))
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <div class="page-toolbar flex-wrap">
        <div role="tablist" class="segmented">
          <button v-for="t in TABS" :key="t.id" role="tab" :aria-selected="tab === t.id" @click="tab = t.id">{{ t.label }}</button>
        </div>
        <select v-if="reference.businesses.length > 1" v-model="businessId" class="select select-sm w-44">
          <option :value="null">All businesses</option>
          <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
        </select>
        <div class="flex-1" />
        <button class="btn btn-primary btn-sm" :disabled="exporting" @click="exportWorkbook">Excel workbook…</button>
        <div class="dropdown dropdown-end">
          <div tabindex="0" role="button" class="btn btn-sm" :class="{ 'btn-disabled': exporting }">CSV…</div>
          <ul tabindex="0" class="dropdown-content menu z-10 w-56 rounded-box border border-base-300 bg-base-100 p-1 shadow-lg">
            <li><button @click="exportCsv('profitAndLoss')">Profit and loss</button></li>
            <li><button @click="exportCsv('ledger')">Every line (ledger)</button></li>
          </ul>
        </div>
      </div>

      <div v-if="pl" class="page-body px-4 pt-1 pb-4">
        <p class="mb-3 text-sm text-base-content/60">
          {{ app.customRange ? '' : 'Tax year ' }}{{ app.rangeText }} · cash basis · click any figure to see the lines behind it
        </p>
        <div v-if="pl.uncategorised.count" role="alert" class="alert alert-warning alert-soft mb-4 max-w-4xl py-2 text-sm">
          <span><b>{{ pl.uncategorised.count }}</b> uncategorised business transaction{{ pl.uncategorised.count === 1 ? ' is' : 's are' }} not included below.</span>
          <RouterLink to="/review" class="btn btn-sm">Review queue</RouterLink>
        </div>

        <!-- Profit and loss -->
        <div v-if="tab === 'pl'" class="max-w-4xl">
          <table class="data-table table table-sm">
            <thead><tr><th>Income</th><th class="text-right">Lines</th><th class="text-right">Amount</th></tr></thead>
            <tbody>
              <tr v-for="c in pl.incomeByCategory" :key="c.categoryId">
                <td>{{ categoryPath.get(c.categoryId) ?? c.name }}</td>
                <td class="text-right tabular-nums text-base-content/60">{{ c.count }}</td>
                <td class="text-right"><button class="link link-hover" @click="drill(c.name, { categoryId: c.categoryId })"><MoneyCell :value="c.totalMinor" /></button></td>
              </tr>
              <tr class="total">
                <td>Total income</td><td></td>
                <td class="text-right"><button class="link link-hover" @click="drill('All income', { bucket: 'income' })"><MoneyCell :value="pl.incomeMinor" /></button></td>
              </tr>
            </tbody>
          </table>
          <table class="data-table table table-sm mt-6">
            <thead>
              <tr><th>Expenses</th><th class="text-right">Lines</th><th class="text-right">Spent</th><th class="text-right">Not allowable</th><th class="text-right">Allowable</th></tr>
            </thead>
            <tbody>
              <tr v-for="c in pl.expensesByCategory" :key="c.categoryId">
                <td>{{ categoryPath.get(c.categoryId) ?? c.name }}</td>
                <td class="text-right tabular-nums text-base-content/60">{{ c.count }}</td>
                <td class="text-right"><button class="link link-hover" @click="drill(c.name, { categoryId: c.categoryId })"><MoneyCell :value="c.totalMinor" /></button></td>
                <td class="text-right text-base-content/70"><MoneyCell :value="c.disallowableMinor || null" /></td>
                <td class="text-right"><MoneyCell :value="c.allowableMinor" /></td>
              </tr>
              <tr class="total">
                <td>Total expenses</td><td></td>
                <td class="text-right"><button class="link link-hover" @click="drill('All expenses', { bucket: 'expense' })"><MoneyCell :value="pl.expensesMinor" /></button></td>
                <td class="text-right"><MoneyCell :value="pl.disallowableExpensesMinor" /></td>
                <td class="text-right"><MoneyCell :value="pl.allowableExpensesMinor" /></td>
              </tr>
            </tbody>
          </table>
          <div class="mt-4 flex justify-end gap-6 border-t border-base-content/25 px-2.5 pt-3 text-base font-semibold">
            <span>Net profit (income less allowable expenses)</span>
            <MoneyCell :value="pl.netProfitMinor" colour />
          </div>
        </div>

        <!-- Self Assessment -->
        <div v-else-if="tab === 'sa'" class="max-w-4xl">
          <table class="data-table table table-sm">
            <thead><tr><th>Self Assessment line</th><th class="text-right">Total</th><th class="text-right">Disallowable</th></tr></thead>
            <tbody>
              <template v-for="section in ['income', 'expense'] as const" :key="section">
                <tr><td colspan="3" class="pt-3! font-semibold">{{ section === 'income' ? 'Income' : 'Expenses' }}</td></tr>
                <tr v-for="s in pl.bySaLine.filter((x) => x.section === section)" :key="`${section}-${s.code}`">
                  <td :class="s.code ? 'pl-6!' : 'pl-6! text-warning'">{{ s.label }}</td>
                  <td class="text-right">
                    <button class="link link-hover" @click="drill(s.label, { saCode: s.code, bucket: section })"><MoneyCell :value="s.totalMinor" /></button>
                  </td>
                  <td class="text-right text-base-content/70"><MoneyCell v-if="section === 'expense'" :value="s.disallowableMinor || null" /></td>
                </tr>
              </template>
              <tr class="total">
                <td>Net profit</td><td class="text-right"><MoneyCell :value="pl.netProfitMinor" colour /></td><td></td>
              </tr>
            </tbody>
          </table>
          <p class="mt-3 text-xs text-base-content/60">
            Lines follow the self-employment pages for the cash basis. Box numbers differ between the short and full forms
            and change between years, so check each figure against the current HMRC form. Unmapped categories can be mapped
            on the <RouterLink to="/categories" class="link">Categories</RouterLink> screen.
          </p>
        </div>

        <!-- Monthly -->
        <div v-else-if="tab === 'monthly'" class="max-w-5xl">
          <table class="data-table table table-sm">
            <thead>
              <tr><th>Month</th><th class="text-right">Income</th><th class="text-right">Spent</th><th class="text-right">Allowable</th><th class="text-right">Net profit</th><th class="w-64"></th></tr>
            </thead>
            <tbody>
              <tr v-for="m in pl.byMonth" :key="m.month" class="hoverable cursor-pointer" @click="drill(monthLabel(m.month), { month: m.month })">
                <td>{{ monthLabel(m.month) }}</td>
                <td class="text-right"><MoneyCell :value="m.incomeMinor" /></td>
                <td class="text-right"><MoneyCell :value="m.expensesMinor" /></td>
                <td class="text-right"><MoneyCell :value="m.allowableExpensesMinor" /></td>
                <td class="text-right font-medium"><MoneyCell :value="m.netProfitMinor" colour /></td>
                <td>
                  <div class="flex flex-col gap-0.5" :title="`Income and spending in ${monthLabel(m.month)}`">
                    <div class="h-1.5 rounded bg-success/70" :style="{ width: `${(Math.max(m.incomeMinor, 0) / maxMonth) * 100}%` }" />
                    <div class="h-1.5 rounded bg-primary/70" :style="{ width: `${(Math.max(m.expensesMinor, 0) / maxMonth) * 100}%` }" />
                  </div>
                </td>
              </tr>
              <tr class="total">
                <td>Total</td>
                <td class="text-right"><MoneyCell :value="pl.incomeMinor" /></td>
                <td class="text-right"><MoneyCell :value="pl.expensesMinor" /></td>
                <td class="text-right"><MoneyCell :value="pl.allowableExpensesMinor" /></td>
                <td class="text-right"><MoneyCell :value="pl.netProfitMinor" colour /></td>
                <td class="font-normal! text-base-content/60">
                  <span class="mr-1 inline-block h-2 w-3 rounded bg-success/70" />income
                  <span class="ml-3 mr-1 inline-block h-2 w-3 rounded bg-primary/70" />spent
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Suppliers / income sources -->
        <div v-else-if="tab === 'suppliers' || tab === 'sources'" class="max-w-4xl">
          <table class="data-table table table-sm">
            <thead>
              <tr>
                <th>{{ tab === 'suppliers' ? 'Supplier' : 'Paid by' }}</th><th class="text-right">Lines</th>
                <th class="text-right">{{ tab === 'suppliers' ? 'Spent' : 'Income' }}</th>
                <th v-if="tab === 'suppliers'" class="text-right">Allowable</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in tab === 'suppliers' ? pl.expensesBySupplier : pl.incomeBySource" :key="m.merchant">
                <td :class="m.merchant === '(adjustments)' ? 'italic text-base-content/70' : ''">{{ m.merchant }}</td>
                <td class="text-right tabular-nums text-base-content/60">{{ m.count }}</td>
                <td class="text-right"><button class="link link-hover" @click="drill(m.merchant, { merchant: m.merchant })"><MoneyCell :value="m.totalMinor" /></button></td>
                <td v-if="tab === 'suppliers'" class="text-right"><MoneyCell :value="m.allowableMinor" /></td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Businesses -->
        <div v-else-if="tab === 'businesses'" class="max-w-4xl">
          <table class="data-table table table-sm">
            <thead><tr><th>Business</th><th class="text-right">Income</th><th class="text-right">Spent</th><th class="text-right">Allowable</th><th class="text-right">Net profit</th></tr></thead>
            <tbody>
              <tr v-for="b in pl.byBusiness" :key="b.businessId ?? 'none'" class="hoverable cursor-pointer" @click="drill(businessName(b.businessId), { business: b.businessId })">
                <td :class="b.businessId === null ? 'italic text-base-content/60' : ''">{{ businessName(b.businessId) }}</td>
                <td class="text-right"><MoneyCell :value="b.incomeMinor" /></td>
                <td class="text-right"><MoneyCell :value="b.expensesMinor" /></td>
                <td class="text-right"><MoneyCell :value="b.allowableExpensesMinor" /></td>
                <td class="text-right font-medium"><MoneyCell :value="b.netProfitMinor" colour /></td>
              </tr>
            </tbody>
          </table>
          <p v-if="pl.byBusiness.some((b) => b.businessId === null)" class="mt-2 text-sm text-warning">
            Some business lines have no business assigned.
          </p>
        </div>

        <!-- Not in profit -->
        <div v-else-if="tab === 'excluded'" class="max-w-4xl">
          <table class="data-table table table-sm">
            <thead><tr><th></th><th class="text-right">Lines</th><th class="text-right">Money in</th><th class="text-right">Money out</th></tr></thead>
            <tbody>
              <tr v-for="[bucket, label, f] in excludedRows" :key="bucket" class="hoverable cursor-pointer" @click="drill(label, { bucket })">
                <td :class="bucket === 'uncategorised' && f.count ? 'text-warning' : ''">{{ label }}</td>
                <td class="text-right tabular-nums">{{ f.count }}</td>
                <td class="text-right"><MoneyCell :value="f.inMinor" /></td>
                <td class="text-right"><MoneyCell :value="f.outMinor" /></td>
              </tr>
            </tbody>
          </table>
          <p class="mt-2 text-xs text-base-content/60">These stay in your ledger but don't affect profit.</p>
        </div>

        <p class="mt-8 text-xs text-base-content/60">
          R3N Ledger helps you prepare figures for your accounts. It does not provide tax advice or file returns with HMRC.
        </p>
      </div>
    </section>
    <ReportLinesDialog ref="lines" :business-id="businessId" @changed="load" />
  </div>
</template>
