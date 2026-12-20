<script setup lang="ts">
import { reactive, ref } from 'vue'
import { ACCOUNT_TYPE_LABELS, ACCOUNT_TYPES, type Account, type AccountType } from '@shared/domain'
import { minorToDecimalString, parseMoneyToMinor } from '@shared/money'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import MoneyCell from '../components/MoneyCell.vue'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const reference = useReferenceStore()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const saving = ref(false)

const blank = () => ({
  id: undefined as number | undefined,
  name: '',
  institution: '',
  accountType: 'current' as AccountType,
  accountIdentifier: '',
  defaultBusinessId: null as number | null,
  defaultImportProfileId: null as number | null,
  openingBalance: '0.00',
  openingBalanceDate: '',
  isActive: true,
  notes: ''
})
const form = reactive(blank())

function open(a?: Account) {
  Object.assign(form, blank())
  if (a) {
    Object.assign(form, {
      id: a.id,
      name: a.name,
      institution: a.institution ?? '',
      accountType: a.accountType,
      accountIdentifier: a.accountIdentifier ?? '',
      defaultBusinessId: a.defaultBusinessId,
      defaultImportProfileId: a.defaultImportProfileId,
      openingBalance: minorToDecimalString(a.openingBalanceMinor, a.currency),
      openingBalanceDate: a.openingBalanceDate ?? '',
      isActive: a.isActive,
      notes: a.notes ?? ''
    })
  } else {
    form.defaultBusinessId = reference.businesses[0]?.id ?? null
  }
  dialog.value?.showModal()
}

async function save() {
  let openingBalanceMinor: number
  try {
    openingBalanceMinor = parseMoneyToMinor(form.openingBalance) ?? 0
  } catch (err) {
    notify.error(err)
    return
  }
  saving.value = true
  try {
    const { openingBalance: _ignored, ...rest } = form
    await call('accounts:save', {
      ...rest,
      openingBalanceMinor,
      openingBalanceDate: form.openingBalanceDate || null,
      currency: 'GBP'
    })
    await reference.loadAccounts()
    dialog.value?.close()
    notify.success('Account saved')
  } catch (err) {
    notify.error(err)
  } finally {
    saving.value = false
  }
}

const profileName = (id: number | null) => reference.importProfiles.find((p) => p.id === id)?.name ?? '—'
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <div class="page-toolbar">
        <button class="btn btn-primary btn-sm" @click="open()"><AppIcon name="plus" /> Add account</button>
        <span class="text-sm text-base-content/60">Bank, card, cash and payment processor accounts.</span>
      </div>
      <div class="page-body">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th>Name</th><th>Institution</th><th>Type</th><th>Identifier</th><th>Default business</th>
              <th>Import profile</th><th class="text-right">Opening balance</th><th>Status</th><th class="w-10"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="reference.accounts.length === 0">
              <td colspan="9" class="py-6! text-center text-base-content/60">No accounts yet.</td>
            </tr>
            <tr v-for="a in reference.accounts" :key="a.id" class="hoverable" @dblclick="open(a)">
              <td class="font-medium">{{ a.name }}</td>
              <td>{{ a.institution }}</td>
              <td>{{ ACCOUNT_TYPE_LABELS[a.accountType] }}</td>
              <td class="tabular-nums">{{ a.accountIdentifier }}</td>
              <td>{{ reference.businessById.get(a.defaultBusinessId ?? -1)?.name ?? '—' }}</td>
              <td>{{ profileName(a.defaultImportProfileId) }}</td>
              <td class="text-right"><MoneyCell :value="a.openingBalanceMinor" :currency="a.currency" /></td>
              <td><span class="badge badge-sm" :class="a.isActive ? 'badge-success badge-soft' : 'badge-ghost'">{{ a.isActive ? 'Active' : 'Closed' }}</span></td>
              <td><button class="btn btn-ghost btn-xs btn-square" title="Edit" @click="open(a)"><AppIcon name="edit" :size="14" /></button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <dialog ref="dialog" class="modal">
      <form class="modal-box max-w-lg" @submit.prevent="save">
        <h3 class="mb-3 font-semibold">{{ form.id ? 'Edit account' : 'Add account' }}</h3>
        <div class="grid grid-cols-2 gap-x-3">
          <fieldset class="fieldset col-span-2">
            <label class="label" for="a-name">Name</label>
            <input id="a-name" v-model="form.name" class="input input-sm w-full" required maxlength="120" placeholder="e.g. Starling Business" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-inst">Institution</label>
            <input id="a-inst" v-model="form.institution" class="input input-sm w-full" maxlength="120" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-type">Type</label>
            <select id="a-type" v-model="form.accountType" class="select select-sm w-full">
              <option v-for="t in ACCOUNT_TYPES" :key="t" :value="t">{{ ACCOUNT_TYPE_LABELS[t] }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-ident">Identifier (e.g. last 4 digits)</label>
            <input id="a-ident" v-model="form.accountIdentifier" class="input input-sm w-full" maxlength="60" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-biz">Default business</label>
            <select id="a-biz" v-model="form.defaultBusinessId" class="select select-sm w-full">
              <option :value="null">None</option>
              <option v-for="b in reference.businesses" :key="b.id" :value="b.id">{{ b.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-prof">Import profile</label>
            <select id="a-prof" v-model="form.defaultImportProfileId" class="select select-sm w-full">
              <option :value="null">None</option>
              <option v-for="p in reference.importProfiles" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-obal">Opening balance (£)</label>
            <input id="a-obal" v-model="form.openingBalance" class="input input-sm w-full tabular-nums" inputmode="decimal" />
          </fieldset>
          <fieldset class="fieldset">
            <label class="label" for="a-odate">Opening balance date</label>
            <input id="a-odate" v-model="form.openingBalanceDate" type="date" class="input input-sm w-full" />
          </fieldset>
          <fieldset class="fieldset col-span-2">
            <label class="label" for="a-notes">Notes</label>
            <textarea id="a-notes" v-model="form.notes" class="textarea textarea-sm w-full" rows="2" />
            <label class="label mt-1 cursor-pointer gap-2">
              <input v-model="form.isActive" type="checkbox" class="checkbox checkbox-sm" /> Active
            </label>
          </fieldset>
        </div>
        <div class="modal-action">
          <button type="button" class="btn btn-sm" @click="dialog?.close()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="saving">Save</button>
        </div>
      </form>
      <div class="modal-backdrop" @click="dialog?.close()" />
    </dialog>
  </div>
</template>
