<script setup lang="ts">
import { computed, ref } from 'vue'
import { TREATMENTS, TREATMENT_LABELS, type Transaction, type Treatment } from '@shared/domain'
import { allocateProportionally, basisPointsToPercent, formatMinor, minorToDecimalString, parseMoneyToMinor, percentToBasisPoints } from '@shared/money'
import { call } from '../api'
import AppIcon from './AppIcon.vue'
import CategorySelect from './CategorySelect.vue'
import MoneyCell from './MoneyCell.vue'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

/**
 * Split one bank transaction into parts: between categories, between businesses, or
 * between business and personal use. Amounts are entered as positive pounds; the
 * transaction's direction is applied automatically.
 */
const emit = defineEmits<{ saved: [] }>()
const reference = useReferenceStore()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const transaction = ref<Transaction | null>(null)
const existing = ref(false)
const saving = ref(false)
const businessPercent = ref('')

interface Part {
  amount: string
  businessId: number | null
  categoryId: number | null
  treatment: Treatment
  allowable: string
  notes: string
}
const parts = ref<Part[]>([])

const sign = computed(() => Math.sign(transaction.value?.amountMinor ?? -1))
const total = computed(() => Math.abs(transaction.value?.amountMinor ?? 0))
const partMinor = (p: Part): number | null => {
  try {
    return parseMoneyToMinor(p.amount)
  } catch {
    return null
  }
}
const allocated = computed(() => parts.value.reduce((s, p) => s + Math.abs(partMinor(p) ?? 0), 0))
const remaining = computed(() => total.value - allocated.value)
const problems = computed(() => {
  const out: string[] = []
  if (parts.value.length < 2) out.push('Add at least two parts.')
  if (parts.value.some((p) => !partMinor(p))) out.push('Every part needs an amount.')
  if (parts.value.some((p) => p.treatment === 'normal' && p.categoryId === null)) out.push('Business parts need a category.')
  if (parts.value.some((p) => p.allowable.trim() !== '' && !(Number(p.allowable) >= 0 && Number(p.allowable) <= 100))) out.push('Allowable % must be 0–100.')
  if (remaining.value !== 0) out.push(remaining.value > 0 ? `${formatMinor(remaining.value)} still to allocate.` : `${formatMinor(-remaining.value)} too much allocated.`)
  return out
})

const fromTransaction = (t: Transaction, amountMinor: number, overrides: Partial<Part> = {}): Part => ({
  amount: minorToDecimalString(Math.abs(amountMinor)),
  businessId: t.businessId,
  categoryId: t.categoryId,
  treatment: 'normal',
  allowable: '',
  notes: '',
  ...overrides
})

async function open(t: Transaction) {
  transaction.value = t
  businessPercent.value = ''
  try {
    const detail = await call('transactions:detail', { id: t.id })
    existing.value = detail.allocations.length > 0
    parts.value = existing.value
      ? detail.allocations.map((a) => ({
          amount: minorToDecimalString(Math.abs(a.amountMinor)),
          businessId: a.businessId,
          categoryId: a.categoryId,
          treatment: a.treatment,
          allowable: a.allowableBp === null ? '' : String(basisPointsToPercent(a.allowableBp)),
          notes: a.notes ?? ''
        }))
      : [fromTransaction(t, t.amountMinor), fromTransaction(t, 0, { amount: '', treatment: 'personal', categoryId: null })]
    if (!existing.value) parts.value[0]!.amount = ''
    dialog.value?.showModal()
  } catch (err) {
    notify.error(err)
  }
}
defineExpose({ open })

/** Business-use shortcut: e.g. 60 → 60% business (current category), 40% personal. */
function applyBusinessPercent() {
  const t = transaction.value
  const pct = Number(businessPercent.value)
  if (!t || !(pct > 0 && pct < 100)) return notify.warning('Enter a business-use percentage between 0 and 100')
  const [business, personal] = allocateProportionally(total.value, [pct * 100, (100 - pct) * 100])
  const first = parts.value.find((p) => p.treatment === 'normal')
  parts.value = [
    fromTransaction(t, business!, { categoryId: first?.categoryId ?? t.categoryId, businessId: first?.businessId ?? t.businessId, notes: `${pct}% business use` }),
    fromTransaction(t, personal!, { treatment: 'personal', categoryId: null, notes: `${100 - pct}% personal use` })
  ]
}

function addPart() {
  const t = transaction.value!
  parts.value.push(fromTransaction(t, Math.max(remaining.value, 0), { categoryId: null }))
}

function fillRemaining(p: Part) {
  const current = Math.abs(partMinor(p) ?? 0)
  p.amount = minorToDecimalString(current + remaining.value)
}

async function save(remove = false) {
  const t = transaction.value
  if (!t) return
  saving.value = true
  try {
    await call('transactions:setSplit', {
      transactionId: t.id,
      allocations: remove
        ? []
        : parts.value.map((p) => ({
            amountMinor: sign.value * Math.abs(partMinor(p)!),
            businessId: p.businessId,
            categoryId: p.categoryId,
            treatment: p.treatment,
            allowableBp: p.allowable.trim() === '' ? null : percentToBasisPoints(Number(p.allowable)),
            notes: p.notes
          }))
    })
    notify.success(remove ? 'Split removed' : 'Split saved')
    dialog.value?.close()
    emit('saved')
  } catch (err) {
    notify.error(err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="modal">
    <form v-if="transaction" class="modal-box max-w-5xl" @submit.prevent="save()">
      <h3 class="font-semibold">Split transaction</h3>
      <div class="mt-1 flex flex-wrap gap-x-4 text-sm text-base-content/70">
        <span class="tabular-nums">{{ transaction.date }}</span>
        <span>{{ transaction.originalDescription }}</span>
        <span>Money {{ sign > 0 ? 'in' : 'out' }} <MoneyCell :value="total" /></span>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <span class="text-base-content/70">Shared cost?</span>
        <input v-model="businessPercent" class="input input-sm w-20 text-right" inputmode="decimal" placeholder="60" @keydown.enter.prevent="applyBusinessPercent" />
        <span>% business use</span>
        <button type="button" class="btn btn-sm" @click="applyBusinessPercent">Split business / personal</button>
      </div>

      <table class="table table-sm mt-3">
        <thead>
          <tr><th class="w-32 text-right">Amount (£)</th><th>Treatment</th><th>Business</th><th>Category</th><th class="w-20 text-right">Allow %</th><th>Notes</th><th class="w-8" /></tr>
        </thead>
        <tbody>
          <tr v-for="(p, i) in parts" :key="i">
            <td>
              <div class="flex items-center gap-1">
                <input v-model="p.amount" class="input input-sm w-24 text-right tabular-nums" inputmode="decimal" required :aria-label="`Part ${i + 1} amount`" />
                <button v-if="remaining > 0" type="button" class="btn btn-ghost btn-xs" title="Add the unallocated amount to this part" @click="fillRemaining(p)">+</button>
              </div>
            </td>
            <td>
              <select v-model="p.treatment" class="select select-sm w-36">
                <option v-for="tr in TREATMENTS" :key="tr" :value="tr">{{ TREATMENT_LABELS[tr] }}</option>
              </select>
            </td>
            <td>
              <select v-model="p.businessId" class="select select-sm w-36">
                <option :value="null">—</option>
                <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
              </select>
            </td>
            <td><CategorySelect v-model="p.categoryId" class="w-48" :placeholder="p.treatment === 'normal' ? 'Choose…' : '—'" /></td>
            <td><input v-model="p.allowable" class="input input-sm w-16 text-right" placeholder="default" inputmode="decimal" /></td>
            <td><input v-model="p.notes" class="input input-sm w-full" /></td>
            <td>
              <button type="button" class="btn btn-ghost btn-xs btn-square" title="Remove part" :disabled="parts.length <= 2" @click="parts.splice(i, 1)">
                <AppIcon name="close" :size="14" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <div class="mt-2 flex items-center gap-3 text-sm">
        <button type="button" class="btn btn-ghost btn-sm" @click="addPart"><AppIcon name="plus" /> Add part</button>
        <div class="flex-1" />
        <span>Allocated <MoneyCell :value="allocated" /> of <MoneyCell :value="total" /></span>
      </div>
      <ul v-if="problems.length" class="mt-2 text-sm text-warning">
        <li v-for="msg in problems" :key="msg">{{ msg }}</li>
      </ul>
      <p class="mt-3 text-xs text-base-content/60">
        The parts replace this transaction's own category in your accounts. Rules never change a split transaction.
      </p>
      <div class="modal-action">
        <button v-if="existing" type="button" class="btn btn-sm btn-ghost text-error mr-auto" :disabled="saving" @click="save(true)">Remove split</button>
        <button type="button" class="btn btn-sm" @click="dialog?.close()">Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm" :disabled="saving || problems.length > 0">Save split</button>
      </div>
    </form>
    <div class="modal-backdrop" @click="dialog?.close()" />
  </dialog>
</template>
