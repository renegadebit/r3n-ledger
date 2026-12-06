import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Account, Business, Category, ImportProfile } from '@shared/domain'
import { call } from '../api'

/** Cached reference data used across many screens (lookups, dropdowns). */
export const useReferenceStore = defineStore('reference', () => {
  const businesses = ref<Business[]>([])
  const accounts = ref<Account[]>([])
  const categories = ref<Category[]>([])
  const importProfiles = ref<ImportProfile[]>([])

  const businessById = computed(() => new Map(businesses.value.map((b) => [b.id, b])))
  const accountById = computed(() => new Map(accounts.value.map((a) => [a.id, a])))
  const categoryById = computed(() => new Map(categories.value.map((c) => [c.id, c])))

  /** Categories in depth-first order with their depth, for tree tables and selects. */
  const categoryTree = computed(() => {
    const children = new Map<number | null, Category[]>()
    for (const c of categories.value) {
      const list = children.get(c.parentId) ?? []
      list.push(c)
      children.set(c.parentId, list)
    }
    const out: { category: Category; depth: number; path: string }[] = []
    const walk = (parentId: number | null, depth: number, prefix: string) => {
      const list = (children.get(parentId) ?? []).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      for (const c of list) {
        const path = prefix ? `${prefix} › ${c.name}` : c.name
        out.push({ category: c, depth, path })
        walk(c.id, depth + 1, path)
      }
    }
    walk(null, 0, '')
    return out
  })

  const loadBusinesses = async () => (businesses.value = await call('businesses:list'))
  const loadAccounts = async () => (accounts.value = await call('accounts:list'))
  const loadCategories = async () => (categories.value = await call('categories:list'))
  const loadImportProfiles = async () => (importProfiles.value = await call('importProfiles:list'))

  async function loadAll() {
    await Promise.all([loadBusinesses(), loadAccounts(), loadCategories(), loadImportProfiles()])
  }

  return {
    businesses,
    accounts,
    categories,
    importProfiles,
    businessById,
    accountById,
    categoryById,
    categoryTree,
    loadAll,
    loadBusinesses,
    loadAccounts,
    loadCategories,
    loadImportProfiles
  }
})
