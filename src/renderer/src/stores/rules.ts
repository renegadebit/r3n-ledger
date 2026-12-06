import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Rule, RuleSaveInput } from '@shared/rules'
import { call } from '../api'

/** Rules list plus a hand-off slot for "create rule from these transactions". */
export const useRulesStore = defineStore('rules', () => {
  const rules = ref<Rule[]>([])
  const byId = computed(() => new Map(rules.value.map((r) => [r.id, r])))
  /** A draft prepared elsewhere (transactions grid) for the Rules page to open. */
  const pendingDraft = ref<RuleSaveInput | null>(null)

  async function load() {
    rules.value = await call('rules:list')
  }
  return { rules, byId, pendingDraft, load }
})
