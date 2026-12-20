<script setup lang="ts">
import { reactive, ref } from 'vue'
import type { Business } from '@shared/domain'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const reference = useReferenceStore()
const notify = useNotifications()
const dialog = ref<HTMLDialogElement>()
const saving = ref(false)
const form = reactive({ id: undefined as number | undefined, name: '', description: '', isActive: true, sortOrder: 0 })

function open(b?: Business) {
  Object.assign(form, {
    id: b?.id,
    name: b?.name ?? '',
    description: b?.description ?? '',
    isActive: b?.isActive ?? true,
    sortOrder: b?.sortOrder ?? reference.businesses.length
  })
  dialog.value?.showModal()
}

async function save() {
  saving.value = true
  try {
    await call('businesses:save', { ...form })
    await reference.loadBusinesses()
    dialog.value?.close()
    notify.success('Business saved')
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
        <button class="btn btn-primary btn-sm" @click="open()"><AppIcon name="plus" /> Add business</button>
        <span class="text-sm text-base-content/60">Separate trading activities within one set of books.</span>
      </div>
      <div class="page-body">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr><th>Name</th><th>Description</th><th>Status</th><th class="w-10"></th></tr>
          </thead>
          <tbody>
            <tr v-for="b in reference.businesses" :key="b.id" class="hoverable" @dblclick="open(b)">
              <td class="font-medium">{{ b.name }}</td>
              <td class="text-base-content/70">{{ b.description }}</td>
              <td><span class="badge badge-sm" :class="b.isActive ? 'badge-success badge-soft' : 'badge-ghost'">{{ b.isActive ? 'Active' : 'Inactive' }}</span></td>
              <td><button class="btn btn-ghost btn-xs btn-square" title="Edit" @click="open(b)"><AppIcon name="edit" :size="14" /></button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <dialog ref="dialog" class="modal">
      <form class="modal-box max-w-md" @submit.prevent="save">
        <h3 class="mb-3 font-semibold">{{ form.id ? 'Edit business' : 'Add business' }}</h3>
        <fieldset class="fieldset">
          <label class="label" for="b-name">Name</label>
          <input id="b-name" v-model="form.name" class="input input-sm w-full" required maxlength="120" autofocus />
          <label class="label" for="b-desc">Description</label>
          <textarea id="b-desc" v-model="form.description" class="textarea textarea-sm w-full" rows="2" />
          <label class="label mt-2 cursor-pointer gap-2">
            <input v-model="form.isActive" type="checkbox" class="checkbox checkbox-sm" /> Active
          </label>
        </fieldset>
        <div class="modal-action">
          <button type="button" class="btn btn-sm" @click="dialog?.close()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="saving">Save</button>
        </div>
      </form>
      <div class="modal-backdrop" @click="dialog?.close()" />
    </dialog>
  </div>
</template>
