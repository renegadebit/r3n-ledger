<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { ADJUSTMENT_KINDS, ADJUSTMENT_KIND_LABELS, ADJUSTMENT_KIND_SIGN, type Adjustment, type AdjustmentKind } from '@shared/accounts'
import { basisPointsToPercent, minorToDecimalString, parseMoneyToMinor, percentToBasisPoints } from '@shared/money'
import { todayIso } from '@shared/dates'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import CategorySelect from '../components/CategorySelect.vue'
import MoneyCell from '../components/MoneyCell.vue'
import { useAppStore } from '../stores/app'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const app = useAppStore()
const reference = useReferenceStore()
const notify = useNotifications()
const rows = ref<Adjustment[]>([])
const showHelp = ref(false)

async function load() {
  try {
    rows.value = await call('adjustments:list', { start: app.range.start, end: app.range.end })
  } catch (err) {
    notify.error(err)
  }
}
watch(() => app.range, load, { immediate: true })

const totals = computed(() => ({
  in: rows.value.reduce((s, a) => s + Math.max(a.amountMinor, 0), 0),
  out: rows.value.reduce((s, a) => s - Math.min(a.amountMinor, 0), 0)
}))
const categoryNamed = (name: string) => reference.categories.find((c) => c.name === name)?.id ?? null
const defaultDate = () => {
  const today = todayIso()
  return today >= app.range.start && today <= app.range.end ? today : app.range.end
}
const parse = (text: string): number | null => {
  try {
    return parseMoneyToMinor(text)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- add / edit
const dialog = ref<HTMLDialogElement>()
const saving = ref(false)
const form = reactive({
  id: undefined as number | undefined,
  date: '',
  kind: 'cash_income' as AdjustmentKind,
  direction: 'in' as 'in' | 'out',
  amount: '',
  description: '',
  businessId: null as number | null,
  categoryId: null as number | null,
  allowable: '',
  notes: ''
})
const fixedSign = computed(() => ADJUSTMENT_KIND_SIGN[form.kind])
const isExpense = computed(() => reference.categoryById.get(form.categoryId ?? 0)?.kind === 'expense')

function onKindChange() {
  const sign = fixedSign.value
  if (sign) form.direction = sign > 0 ? 'in' : 'out'
  if (form.categoryId === null) {
    form.categoryId = { gross_sales: categoryNamed('Sales income'), cash_income: categoryNamed('Sales income'), processing_fee: categoryNamed('Bank and payment processing fees') }[form.kind as string] ?? null
  }
}

function open(a?: Adjustment) {
  if (a?.groupKey) return notify.warning('This is half of a fee gross-up. Delete it and create the gross-up again to change it.')
  Object.assign(form, {
    id: a?.id,
    date: a?.date ?? defaultDate(),
    kind: a?.kind ?? 'cash_income',
    direction: (a?.amountMinor ?? 1) > 0 ? 'in' : 'out',
    amount: a ? minorToDecimalString(Math.abs(a.amountMinor)) : '',
    description: a?.description ?? '',
    businessId: a?.businessId ?? reference.businesses[0]?.id ?? null,
    categoryId: a?.categoryId ?? null,
    allowable: a?.allowableBp == null ? '' : String(basisPointsToPercent(a.allowableBp)),
    notes: a?.notes ?? ''
  })
  if (!a) onKindChange()
  dialog.value?.showModal()
}

async function save() {
  const amount = parse(form.amount)
  if (!amount) return notify.warning('Enter an amount')
  if (form.categoryId === null) return notify.warning('Choose a category')
  const pct = form.allowable.trim() === '' ? null : Number(form.allowable)
  if (pct !== null && !(pct >= 0 && pct <= 100)) return notify.warning('Allowable % must be between 0 and 100')
  saving.value = true
  try {
    await call('adjustments:save', {
      id: form.id,
      date: form.date,
      kind: form.kind,
      amountMinor: (form.direction === 'in' ? 1 : -1) * Math.abs(amount),
      description: form.description,
      businessId: form.businessId,
      categoryId: form.categoryId,
      allowableBp: pct === null || !isExpense.value ? null : percentToBasisPoints(pct),
      notes: form.notes
    })
    dialog.value?.close()
    notify.success('Adjustment saved')
    await load()
  } catch (err) {
    notify.error(err)
  } finally {
    saving.value = false
  }
}

async function remove(a: Adjustment) {
  const pair = a.groupKey ? ' Both halves of this fee gross-up will be deleted.' : ''
  if (!window.confirm(`Delete “${a.description}”?${pair}`)) return
  try {
    const res = await call('adjustments:delete', { id: a.id })
    notify.success(res.deleted === 1 ? 'Adjustment deleted' : `${res.deleted} adjustments deleted`)
    await load()
  } catch (err) {
    notify.error(err)
  }
}

// ---------------------------------------------------------------- fee gross-up
const feeDialog = ref<HTMLDialogElement>()
const fee = reactive({ date: '', amount: '', description: '', businessId: null as number | null, incomeCategoryId: null as number | null, feeCategoryId: null as number | null })
function openFees() {
  Object.assign(fee, {
    date: defaultDate(),
    amount: '',
    description: '',
    businessId: reference.businesses[0]?.id ?? null,
    incomeCategoryId: categoryNamed('Sales income'),
    feeCategoryId: categoryNamed('Bank and payment processing fees')
  })
  feeDialog.value?.showModal()
}
async function saveFees() {
  const amount = parse(fee.amount)
  if (!amount || amount <= 0) return notify.warning('Enter the total fees as a positive amount')
  if (fee.incomeCategoryId === null || fee.feeCategoryId === null) return notify.warning('Choose both categories')
  saving.value = true
  try {
    await call('adjustments:grossUpFees', {
      date: fee.date,
      feeMinor: amount,
      description: fee.description,
      businessId: fee.businessId,
      incomeCategoryId: fee.incomeCategoryId,
      feeCategoryId: fee.feeCategoryId
    })
    feeDialog.value?.close()
    notify.success('Fees grossed up')
    await load()
  } catch (err) {
    notify.error(err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <div class="page-toolbar">
        <button class="btn btn-primary btn-sm" @click="open()"><AppIcon name="plus" /> Add adjustment</button>
        <button class="btn btn-sm" @click="openFees">Gross up processor fees…</button>
        <button class="btn btn-ghost btn-sm" @click="showHelp = !showHelp">{{ showHelp ? 'Hide help' : 'When do I need these?' }}</button>
        <div class="flex-1" />
        <span class="text-sm text-base-content/60">{{ rows.length }} in {{ app.rangeText }}</span>
      </div>

      <div v-if="showHelp" class="mx-3 mb-2 rounded-field bg-base-200 px-4 py-3 text-sm leading-relaxed">
        <p class="mb-2">Adjustments record business money that isn't on an imported bank statement. They count in your accounts exactly like categorised transactions.</p>
        <ul class="list-disc space-y-1 pl-5">
          <li><b>Cash takings and cash spending</b>, e.g. sales at a craft fair or a stall fee paid in cash.</li>
          <li>
            <b>Payment processor fees</b> (Etsy, PayPal, Stripe, SumUp). Payouts arrive with the fees already taken off.
            If you categorise each payout as sales income, use <i>Gross up processor fees</i> with the fees from the processor's statement.
            That adds the fees to sales and to expenses, so your turnover shows the gross figure and your profit is unchanged.
            <span class="text-warning">Don't also enter the gross sales as an adjustment, or those sales are counted twice.</span>
          </li>
          <li>
            Alternatively, mark the payouts as <i>Internal transfer</i> and enter the processor's gross sales and fees as adjustments,
            or import the processor's own statement as a separate account.
          </li>
          <li><b>Corrections</b> for anything else your records need to reflect.</li>
        </ul>
      </div>

      <div class="page-body">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th>Date</th><th>Kind</th><th>Description</th><th>Business</th><th>Category</th>
              <th class="text-right">In</th><th class="text-right">Out</th><th class="text-right">Allow %</th><th class="w-20"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!rows.length">
              <td colspan="9" class="py-8! text-center text-base-content/60">No adjustments in {{ app.rangeText }}.</td>
            </tr>
            <tr v-for="a in rows" :key="a.id" class="hoverable" @dblclick="open(a)">
              <td class="tabular-nums whitespace-nowrap">{{ a.date }}</td>
              <td class="whitespace-nowrap">
                {{ ADJUSTMENT_KIND_LABELS[a.kind] }}
                <span v-if="a.groupKey" class="badge badge-sm badge-soft badge-info ml-1" title="Created together by a fee gross-up">gross-up</span>
              </td>
              <td class="max-w-80 truncate" :title="a.notes ?? ''">{{ a.description }}</td>
              <td class="text-base-content/70">{{ a.businessId ? reference.businessById.get(a.businessId)?.name : '—' }}</td>
              <td>{{ a.categoryId ? reference.categoryById.get(a.categoryId)?.name : '—' }}</td>
              <td class="text-right"><MoneyCell v-if="a.amountMinor > 0" :value="a.amountMinor" class="money-pos" /></td>
              <td class="text-right"><MoneyCell v-if="a.amountMinor < 0" :value="-a.amountMinor" /></td>
              <td class="text-right tabular-nums text-base-content/70">{{ a.allowableBp === null ? '' : `${basisPointsToPercent(a.allowableBp)}%` }}</td>
              <td class="whitespace-nowrap text-right">
                <button v-if="!a.groupKey" class="btn btn-ghost btn-xs btn-square" title="Edit" @click="open(a)"><AppIcon name="edit" :size="14" /></button>
                <button class="btn btn-ghost btn-xs btn-square text-error" title="Delete" @click="remove(a)"><AppIcon name="trash" :size="14" /></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="page-footer">
        <span>In <MoneyCell :value="totals.in" /></span>
        <span>Out <MoneyCell :value="totals.out" /></span>
        <span>Net <MoneyCell :value="totals.in - totals.out" colour /></span>
      </div>
    </section>

    <dialog ref="dialog" class="modal">
      <form class="modal-box max-w-lg" @submit.prevent="save">
        <h3 class="mb-3 font-semibold">{{ form.id ? 'Edit adjustment' : 'Add adjustment' }}</h3>
        <div class="grid grid-cols-2 gap-x-3">
          <fieldset class="fieldset">
            <label class="label" for="a-date">Date</label>
            <input id="a-date" v-model="form.date" type="date" class="input input-sm w-full" required />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-kind">Kind</label>
            <select id="a-kind" v-model="form.kind" class="select select-sm w-full" @change="onKindChange">
              <option v-for="k in ADJUSTMENT_KINDS" :key="k" :value="k">{{ ADJUSTMENT_KIND_LABELS[k] }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-dir">Direction</label>
            <select id="a-dir" v-model="form.direction" class="select select-sm w-full" :disabled="!!fixedSign">
              <option value="in">Money in</option>
              <option value="out">Money out</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-amount">Amount (£)</label>
            <input id="a-amount" v-model="form.amount" class="input input-sm w-full text-right" inputmode="decimal" required />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label" for="a-desc">Description</label>
            <input id="a-desc" v-model="form.description" class="input input-sm w-full" required maxlength="500" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-bus">Business</label>
            <select id="a-bus" v-model="form.businessId" class="select select-sm w-full">
              <option :value="null">—</option>
              <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Category</label>
            <CategorySelect v-model="form.categoryId" class="w-full" placeholder="Choose…" />
          </fieldset>
          <fieldset v-if="isExpense" class="fieldset">
            <label class="label" for="a-allow">Allowable %</label>
            <input id="a-allow" v-model="form.allowable" class="input input-sm w-full text-right" placeholder="category default" inputmode="decimal" />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label" for="a-notes">Notes</label>
            <input id="a-notes" v-model="form.notes" class="input input-sm w-full" />
          </fieldset>
        </div>
        <div class="modal-action">
          <button type="button" class="btn btn-sm" @click="dialog?.close()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="saving">Save</button>
        </div>
      </form>
      <div class="modal-backdrop" @click="dialog?.close()" />
    </dialog>

    <dialog ref="feeDialog" class="modal">
      <form class="modal-box max-w-lg" @submit.prevent="saveFees">
        <h3 class="font-semibold">Gross up processor fees</h3>
        <p class="mt-1 text-sm text-base-content/70">
          Enter the fees the processor deducted, from its own statement. They're added to sales and to expenses,
          so turnover shows the gross figure and profit is unchanged.
        </p>
        <div class="mt-3 grid grid-cols-2 gap-x-3">
          <fieldset class="fieldset">
            <label class="label" for="f-date">Date</label>
            <input id="f-date" v-model="fee.date" type="date" class="input input-sm w-full" required />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="f-amount">Total fees (£)</label>
            <input id="f-amount" v-model="fee.amount" class="input input-sm w-full text-right" inputmode="decimal" required />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label" for="f-desc">Description</label>
            <input id="f-desc" v-model="fee.description" class="input input-sm w-full" placeholder="e.g. Etsy fees, June 2025" required maxlength="400" />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label" for="f-bus">Business</label>
            <select id="f-bus" v-model="fee.businessId" class="select select-sm w-full">
              <option :value="null">—</option>
              <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Sales category</label>
            <CategorySelect v-model="fee.incomeCategoryId" class="w-full" placeholder="Choose…" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label">Fees category</label>
            <CategorySelect v-model="fee.feeCategoryId" class="w-full" placeholder="Choose…" />
          </fieldset>
        </div>
        <div class="modal-action">
          <button type="button" class="btn btn-sm" @click="feeDialog?.close()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="saving">Gross up</button>
        </div>
      </form>
      <div class="modal-backdrop" @click="feeDialog?.close()" />
    </dialog>
  </div>
</template>
