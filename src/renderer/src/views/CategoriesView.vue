<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import type { CategoryUsage } from '@shared/accounts'
import { CATEGORY_KINDS, type Category, type CategoryKind } from '@shared/domain'
import { SA_CATEGORIES, SA_CATEGORY_BY_CODE, effectiveSaCategory as effectiveSa } from '@shared/selfAssessment'
import { basisPointsToPercent, percentToBasisPoints } from '@shared/money'
import { call } from '../api'
import AppIcon from '../components/AppIcon.vue'
import { useNotifications } from '../stores/notifications'
import { useReferenceStore } from '../stores/reference'

const reference = useReferenceStore()
const notify = useNotifications()
const kindBadge = { income: 'badge-success', expense: 'badge-warning', non_business: 'badge-ghost' } as const
const kindLabel = { income: 'Income', expense: 'Expense', non_business: 'Non-business' } as const

const usage = ref(new Map<number, CategoryUsage>())
const showInactive = ref(false)
async function loadUsage() {
  try {
    usage.value = new Map((await call('categories:usage')).map((u) => [u.categoryId, u]))
  } catch (err) {
    notify.error(err)
  }
}
onMounted(loadUsage)

const rows = computed(() => {
  const inactive = new Set<number>()
  return reference.categoryTree.filter(({ category: c }) => {
    // Hide inactive categories and everything below them unless asked.
    if (!c.isActive || (c.parentId !== null && inactive.has(c.parentId))) inactive.add(c.id)
    return showInactive.value || !inactive.has(c.id)
  })
})
const parentIds = computed(() => new Set(reference.categories.map((c) => c.parentId).filter((id): id is number => id !== null)))
const useCount = (id: number) => {
  const u = usage.value.get(id)
  return u ? u.transactions + u.allocations + u.adjustments : 0
}

// ---------------------------------------------------------------- edit dialog
const dialog = ref<HTMLDialogElement>()
const saving = ref(false)
const form = reactive({
  id: undefined as number | undefined,
  parentId: null as number | null,
  name: '',
  kind: 'expense' as CategoryKind,
  saCategory: '' as string,
  allowable: '100',
  description: '',
  isActive: true
})
const parent = computed(() => (form.parentId === null ? undefined : reference.categoryById.get(form.parentId)))
/** Possible parents: anything except the category itself and its descendants. */
const parentOptions = computed(() => {
  if (form.id === undefined) return reference.categoryTree
  const excluded = new Set<number>([form.id])
  for (const { category: c } of reference.categoryTree) if (c.parentId !== null && excluded.has(c.parentId)) excluded.add(c.id)
  return reference.categoryTree.filter(({ category: c }) => !excluded.has(c.id))
})
const saOptions = computed(() => SA_CATEGORIES.filter((s) => s.section === form.kind))
const inheritedSa = computed(() => (form.parentId === null ? null : effectiveSa(form.parentId, reference.categoryById)))
const hasChildren = computed(() => form.id !== undefined && reference.categories.some((c) => c.parentId === form.id))

function onParentChange() {
  if (parent.value) {
    form.kind = parent.value.kind
    if (form.id === undefined) form.allowable = String(basisPointsToPercent(parent.value.defaultAllowableBp))
  }
  if (form.saCategory && SA_CATEGORY_BY_CODE.get(form.saCategory)?.section !== form.kind) form.saCategory = ''
}

function open(c?: Category, parentId: number | null = null) {
  const p = parentId === null ? undefined : reference.categoryById.get(parentId)
  Object.assign(form, {
    id: c?.id,
    parentId: c ? c.parentId : parentId,
    name: c?.name ?? '',
    kind: c?.kind ?? p?.kind ?? 'expense',
    saCategory: c?.saCategory ?? '',
    allowable: String(basisPointsToPercent(c?.defaultAllowableBp ?? p?.defaultAllowableBp ?? 10_000)),
    description: c?.description ?? '',
    isActive: c?.isActive ?? true
  })
  dialog.value?.showModal()
}

async function save() {
  const pct = Number(form.allowable)
  if (!(pct >= 0 && pct <= 100)) return notify.warning('Default allowable % must be between 0 and 100')
  saving.value = true
  try {
    await call('categories:save', {
      id: form.id,
      parentId: form.parentId,
      name: form.name,
      kind: form.kind,
      saCategory: form.kind === 'non_business' ? null : form.saCategory || null,
      defaultAllowableBp: percentToBasisPoints(pct),
      description: form.description,
      isActive: form.isActive
    })
    await Promise.all([reference.loadCategories(), loadUsage()])
    dialog.value?.close()
    notify.success('Category saved')
  } catch (err) {
    notify.error(err)
  } finally {
    saving.value = false
  }
}

async function remove(c: Category) {
  if (!window.confirm(`Delete the category “${c.name}”?`)) return
  try {
    await call('categories:delete', { id: c.id })
    await Promise.all([reference.loadCategories(), loadUsage()])
    notify.success('Category deleted')
  } catch (err) {
    notify.error(err)
  }
}

const saLabel = (c: Category) => {
  const own = c.saCategory
  if (own) return { text: SA_CATEGORY_BY_CODE.get(own)?.label ?? own, inherited: false }
  const inherited = effectiveSa(c.id, reference.categoryById)
  return inherited ? { text: SA_CATEGORY_BY_CODE.get(inherited)?.label ?? inherited, inherited: true } : null
}
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <div class="page-toolbar">
        <button class="btn btn-primary btn-sm" @click="open()"><AppIcon name="plus" /> Add category</button>
        <label class="flex cursor-pointer items-center gap-2 text-sm">
          <input v-model="showInactive" type="checkbox" class="checkbox checkbox-sm" /> Show inactive
        </label>
        <span class="text-sm text-base-content/60">
          Subcategories share their parent's kind and use its Self Assessment line unless they set their own.
        </span>
      </div>
      <div class="page-body">
        <table class="data-table table table-sm table-pin-rows">
          <thead>
            <tr>
              <th>Category</th><th>Kind</th><th>Self Assessment line</th><th class="text-right">Default allowable</th>
              <th class="text-right">Used</th><th>Notes</th><th class="w-32"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ category: c, depth } in rows" :key="c.id" class="hoverable" :class="c.isActive ? '' : 'opacity-50'" @dblclick="open(c)">
              <td :style="{ paddingLeft: `${0.75 + depth * 1.25}rem` }" :class="depth === 0 ? 'font-semibold' : ''">
                {{ c.name }} <span v-if="!c.isActive" class="badge badge-sm badge-ghost ml-1">inactive</span>
              </td>
              <td><span class="badge badge-sm badge-soft" :class="kindBadge[c.kind]">{{ kindLabel[c.kind] }}</span></td>
              <td class="whitespace-nowrap">
                <span v-if="saLabel(c)" :class="saLabel(c)!.inherited ? 'text-base-content/50' : 'text-base-content/80'" :title="saLabel(c)!.inherited ? 'From the parent category' : ''">
                  {{ saLabel(c)!.text }}
                </span>
                <span v-else-if="c.kind !== 'non_business' && !parentIds.has(c.id)" class="text-warning" title="Not mapped: shown separately in Self Assessment totals">Not mapped</span>
              </td>
              <td class="tabular-nums text-right" :class="c.defaultAllowableBp < 10_000 && c.kind === 'expense' ? 'text-warning' : ''">
                <template v-if="c.kind === 'expense'">{{ basisPointsToPercent(c.defaultAllowableBp) }}%</template>
              </td>
              <td class="tabular-nums text-right text-base-content/70">{{ useCount(c.id) || '' }}</td>
              <td class="max-w-80 truncate text-base-content/60" :title="c.description ?? ''">{{ c.description }}</td>
              <td class="whitespace-nowrap text-right">
                <button class="btn btn-ghost btn-xs btn-square" title="Add subcategory" @click="open(undefined, c.id)"><AppIcon name="plus" :size="14" /></button>
                <button class="btn btn-ghost btn-xs btn-square" title="Edit" @click="open(c)"><AppIcon name="edit" :size="14" /></button>
                <button class="btn btn-ghost btn-xs btn-square text-error" title="Delete (only when unused)" @click="remove(c)"><AppIcon name="trash" :size="14" /></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <dialog ref="dialog" class="modal">
      <form class="modal-box max-w-lg" @submit.prevent="save">
        <h3 class="mb-3 font-semibold">{{ form.id ? 'Edit category' : 'Add category' }}</h3>
        <fieldset class="fieldset">
          <label class="label" for="c-name">Name</label>
          <input id="c-name" v-model="form.name" class="input input-sm w-full" required maxlength="120" autofocus />

          <label class="label" for="c-parent">Parent</label>
          <select id="c-parent" v-model="form.parentId" class="select select-sm w-full" @change="onParentChange">
            <option :value="null">None (top level)</option>
            <option v-for="{ category: p, depth } in parentOptions" :key="p.id" :value="p.id">{{ '   '.repeat(depth) + p.name }}</option>
          </select>

          <label class="label" for="c-kind">Kind</label>
          <select id="c-kind" v-model="form.kind" class="select select-sm w-full" :disabled="form.parentId !== null" @change="onParentChange">
            <option v-for="k in CATEGORY_KINDS" :key="k" :value="k">{{ kindLabel[k] }}</option>
          </select>
          <p v-if="form.parentId !== null" class="text-xs text-base-content/60">Set by the parent category.</p>
          <p v-else-if="hasChildren" class="text-xs text-warning">Changing the kind also changes every subcategory and clears their Self Assessment lines.</p>

          <template v-if="form.kind !== 'non_business'">
            <label class="label" for="c-sa">Self Assessment line</label>
            <select id="c-sa" v-model="form.saCategory" class="select select-sm w-full">
              <option value="">{{ inheritedSa ? `Same as parent (${SA_CATEGORY_BY_CODE.get(inheritedSa)?.label})` : 'Not mapped' }}</option>
              <option v-for="s in saOptions" :key="s.code" :value="s.code">{{ s.label }}</option>
            </select>
            <p v-if="form.saCategory && SA_CATEGORY_BY_CODE.get(form.saCategory)?.help" class="text-xs text-base-content/60">
              {{ SA_CATEGORY_BY_CODE.get(form.saCategory)?.help }}
            </p>
          </template>

          <template v-if="form.kind === 'expense'">
            <label class="label" for="c-allow">Default allowable %</label>
            <input id="c-allow" v-model="form.allowable" class="input input-sm w-28 text-right" inputmode="decimal" />
            <p class="text-xs text-base-content/60">
              The share of spending in this category that counts as an allowable expense, unless a transaction says otherwise.
            </p>
          </template>

          <label class="label" for="c-desc">Notes</label>
          <textarea id="c-desc" v-model="form.description" class="textarea textarea-sm w-full" rows="2" />
          <label class="label mt-2 cursor-pointer gap-2">
            <input v-model="form.isActive" type="checkbox" class="checkbox checkbox-sm" /> Active (inactive categories are hidden from pickers)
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
