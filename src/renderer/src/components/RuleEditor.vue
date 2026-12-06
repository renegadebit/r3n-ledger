<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ACTION_LABELS,
  FIELD_KIND,
  OPERATOR_LABELS,
  OPERATORS_FOR_KIND,
  RULE_ACTIONS,
  RULE_FIELD_LABELS,
  RULE_FIELDS,
  type RuleActionType,
  type RuleField,
  type RulePreviewResult,
  type RuleSaveInput
} from '@shared/rules'
import { TREATMENT_LABELS, TREATMENTS } from '@shared/domain'
import { minorToDecimalString, parseMoneyToMinor } from '@shared/money'
import { call, errorMessage } from '../api'
import AppIcon from './AppIcon.vue'
import CategorySelect from './CategorySelect.vue'
import MoneyCell from './MoneyCell.vue'
import { useAppStore } from '../stores/app'
import { useReferenceStore } from '../stores/reference'

/**
 * Rule editor with a live match preview. Amount conditions are edited in pounds and
 * converted to integer pennies; allowable % is edited as a percentage and stored as
 * basis points.
 */
const props = defineProps<{ initial: RuleSaveInput }>()
const emit = defineEmits<{ save: [rule: RuleSaveInput]; cancel: [] }>()
const reference = useReferenceStore()
const app = useAppStore()

interface EditCondition { field: RuleField; operator: string; value: string; value2: string; caseSensitive: boolean }
interface EditAction { action: RuleActionType; value: string }

const isMoney = (f: RuleField) => FIELD_KIND[f] === 'number'
function toEdit(input: RuleSaveInput) {
  return {
    id: input.id,
    name: input.name ?? '',
    description: input.description ?? '',
    priority: input.priority ?? 100,
    matchMode: input.matchMode ?? 'all',
    isEnabled: input.isEnabled ?? true,
    stopProcessing: input.stopProcessing ?? true,
    conditions: input.conditions.map<EditCondition>((c) => ({
      field: c.field,
      operator: c.operator,
      value: isMoney(c.field) && c.value !== '' ? minorToDecimalString(Number(c.value)) : c.value,
      value2: c.value2 ? (isMoney(c.field) ? minorToDecimalString(Number(c.value2)) : c.value2) : '',
      caseSensitive: c.caseSensitive ?? false
    })),
    actions: input.actions.map<EditAction>((a) => ({
      action: a.action,
      value: a.action === 'set_allowable' && a.value ? String(Number(a.value) / 100) : (a.value ?? '')
    }))
  }
}
const form = ref(toEdit(props.initial))
watch(() => props.initial, (v) => (form.value = toEdit(v)))

const error = ref('')
const previewScope = ref<'year' | 'all'>('all')
const preview = ref<RulePreviewResult | null>(null)
const previewError = ref('')

/** Convert the editable form back to the IPC shape; throws with a friendly message. */
function toInput(): RuleSaveInput {
  const f = form.value
  return {
    id: f.id,
    name: f.name || autoName(),
    description: f.description || null,
    priority: Number(f.priority) || 0,
    matchMode: f.matchMode,
    isEnabled: f.isEnabled,
    stopProcessing: f.stopProcessing,
    conditions: f.conditions.map((c) => {
      if (isMoney(c.field)) {
        const a = parseMoneyToMinor(c.value)
        const b = c.operator === 'between' ? parseMoneyToMinor(c.value2) : null
        if (a === null) throw new Error(`${RULE_FIELD_LABELS[c.field]}: enter an amount`)
        return { field: c.field, operator: c.operator as never, value: String(a), value2: b === null ? null : String(b), caseSensitive: false }
      }
      return { field: c.field, operator: c.operator as never, value: c.value, value2: null, caseSensitive: c.caseSensitive }
    }),
    actions: f.actions.map((a) => {
      if (a.action === 'set_allowable') {
        const pct = Number(a.value)
        if (a.value === '' || !Number.isFinite(pct) || pct < 0 || pct > 100) throw new Error('Allowable % must be between 0 and 100')
        return { action: a.action, value: String(Math.round(pct * 100)) }
      }
      return { action: a.action, value: a.action === 'flag_review' ? null : a.value }
    })
  }
}

function autoName(): string {
  const c = form.value.conditions[0]
  return c ? `${RULE_FIELD_LABELS[c.field]} ${OPERATOR_LABELS[c.operator as keyof typeof OPERATOR_LABELS] ?? ''} ${c.value}`.trim() : 'New rule'
}

let timer: ReturnType<typeof setTimeout> | undefined
async function runPreview() {
  previewError.value = ''
  let input: RuleSaveInput
  try {
    input = toInput()
  } catch (err) {
    previewError.value = errorMessage(err)
    preview.value = null
    return
  }
  try {
    const scope = previewScope.value === 'year' ? { start: app.range.start, end: app.range.end } : {}
    preview.value = await call('rules:preview', { rule: input, scope })
  } catch (err) {
    previewError.value = errorMessage(err)
    preview.value = null
  }
}
watch([form, previewScope], () => {
  clearTimeout(timer)
  timer = setTimeout(runPreview, 300)
}, { deep: true, immediate: true })

function addCondition() {
  form.value.conditions.push({ field: 'merchant', operator: 'contains', value: '', value2: '', caseSensitive: false })
}
function addAction() {
  const used = new Set(form.value.actions.map((a) => a.action))
  const next = RULE_ACTIONS.find((a) => !used.has(a))
  if (next) form.value.actions.push({ action: next, value: '' })
}
function onFieldChange(c: EditCondition) {
  const ops = OPERATORS_FOR_KIND[FIELD_KIND[c.field]]
  if (!ops.includes(c.operator as never)) c.operator = ops[0]!
  if (FIELD_KIND[c.field] === 'direction') c.value = 'out'
  if (FIELD_KIND[c.field] === 'account') c.value = String(reference.accounts[0]?.id ?? '')
}
const operatorsFor = (f: RuleField) => OPERATORS_FOR_KIND[FIELD_KIND[f]]

function submit() {
  error.value = ''
  try {
    emit('save', toInput())
  } catch (err) {
    error.value = errorMessage(err)
  }
}
const statusLabel = computed(() => ({ uncategorised: 'To do', auto: 'Auto', flagged: 'Flagged', reviewed: 'Reviewed' }) as Record<string, string>)
</script>

<template>
  <form class="flex flex-col gap-3" @submit.prevent="submit">
    <div class="grid grid-cols-[1fr_8rem] gap-3">
      <fieldset class="fieldset">
        <label class="label">Name</label>
        <input v-model="form.name" class="input input-sm w-full" :placeholder="autoName()" maxlength="200" />
      </fieldset>
      <fieldset class="fieldset">
        <label class="label" title="Lower numbers run first">Priority</label>
        <input v-model.number="form.priority" type="number" min="0" class="input input-sm w-full" />
      </fieldset>
    </div>

    <section>
      <div class="mb-1 flex items-center gap-2 text-sm">
        <b>When</b>
        <select v-model="form.matchMode" class="select select-xs w-auto">
          <option value="all">all conditions match</option>
          <option value="any">any condition matches</option>
        </select>
      </div>
      <div v-for="(c, i) in form.conditions" :key="i" class="mb-1 flex items-center gap-1">
        <select v-model="c.field" class="select select-sm w-40" @change="onFieldChange(c)">
          <option v-for="f in RULE_FIELDS" :key="f" :value="f">{{ RULE_FIELD_LABELS[f] }}</option>
        </select>
        <select v-model="c.operator" class="select select-sm w-40">
          <option v-for="o in operatorsFor(c.field)" :key="o" :value="o">{{ OPERATOR_LABELS[o] }}</option>
        </select>
        <template v-if="FIELD_KIND[c.field] === 'direction'">
          <select v-model="c.value" class="select select-sm flex-1">
            <option value="out">money out</option>
            <option value="in">money in</option>
          </select>
        </template>
        <template v-else-if="FIELD_KIND[c.field] === 'account'">
          <select v-model="c.value" class="select select-sm flex-1">
            <option v-for="a in reference.accounts" :key="a.id" :value="String(a.id)">{{ a.name }}</option>
          </select>
        </template>
        <template v-else-if="FIELD_KIND[c.field] === 'number'">
          <label class="input input-sm flex-1"><span class="text-base-content/50">£</span><input v-model="c.value" inputmode="decimal" class="tabular-nums" /></label>
          <template v-if="c.operator === 'between'">
            <span class="text-sm">and</span>
            <label class="input input-sm flex-1"><span class="text-base-content/50">£</span><input v-model="c.value2" inputmode="decimal" class="tabular-nums" /></label>
          </template>
        </template>
        <template v-else>
          <input v-model="c.value" class="input input-sm flex-1" :class="c.operator === 'regex' ? 'font-mono' : ''" />
          <label class="label cursor-pointer gap-1 text-xs" title="Case sensitive">
            <input v-model="c.caseSensitive" type="checkbox" class="checkbox checkbox-xs" /> Aa
          </label>
        </template>
        <button type="button" class="btn btn-ghost btn-sm btn-square" title="Remove" :disabled="form.conditions.length === 1" @click="form.conditions.splice(i, 1)">
          <AppIcon name="close" :size="14" />
        </button>
      </div>
      <button type="button" class="btn btn-ghost btn-xs" @click="addCondition"><AppIcon name="plus" :size="12" /> Condition</button>
    </section>

    <section>
      <div class="mb-1 text-sm"><b>Then</b></div>
      <div v-for="(a, i) in form.actions" :key="i" class="mb-1 flex items-center gap-1">
        <select v-model="a.action" class="select select-sm w-48" @change="a.value = ''">
          <option v-for="act in RULE_ACTIONS" :key="act" :value="act">{{ ACTION_LABELS[act] }}</option>
        </select>
        <CategorySelect
          v-if="a.action === 'set_category'"
          :model-value="a.value ? Number(a.value) : null"
          class="flex-1"
          placeholder="Choose category…"
          @update:model-value="a.value = $event === null ? '' : String($event)"
        />
        <select v-else-if="a.action === 'set_business'" v-model="a.value" class="select select-sm flex-1">
          <option value="" disabled>Choose business…</option>
          <option v-for="b in reference.businesses" :key="b.id" :value="String(b.id)">{{ b.name }}</option>
        </select>
        <input v-else-if="a.action === 'set_merchant'" v-model="a.value" class="input input-sm flex-1" placeholder="Normalised merchant name" />
        <label v-else-if="a.action === 'set_allowable'" class="input input-sm flex-1"><input v-model="a.value" inputmode="decimal" class="tabular-nums" /><span class="text-base-content/50">%</span></label>
        <select v-else-if="a.action === 'set_treatment'" v-model="a.value" class="select select-sm flex-1">
          <option value="" disabled>Choose treatment…</option>
          <option v-for="t in TREATMENTS" :key="t" :value="t">{{ TREATMENT_LABELS[t] }}</option>
        </select>
        <span v-else class="flex-1 text-sm text-base-content/60">Matching transactions go to the review queue</span>
        <button type="button" class="btn btn-ghost btn-sm btn-square" title="Remove" :disabled="form.actions.length === 1" @click="form.actions.splice(i, 1)">
          <AppIcon name="close" :size="14" />
        </button>
      </div>
      <button type="button" class="btn btn-ghost btn-xs" :disabled="form.actions.length >= RULE_ACTIONS.length" @click="addAction">
        <AppIcon name="plus" :size="12" /> Action
      </button>
    </section>

    <div class="flex flex-wrap gap-4 text-sm">
      <label class="label cursor-pointer gap-2"><input v-model="form.isEnabled" type="checkbox" class="checkbox checkbox-sm" /> Enabled</label>
      <label class="label cursor-pointer gap-2" title="Don't evaluate lower-priority rules after this one matches">
        <input v-model="form.stopProcessing" type="checkbox" class="checkbox checkbox-sm" /> Stop processing further rules
      </label>
    </div>

    <!-- Live preview -->
    <section class="rounded-box border border-base-300">
      <div class="flex items-center gap-2 border-b border-base-300 px-3 py-1.5 text-sm">
        <b>Matches</b>
        <template v-if="preview">
          <span class="tabular-nums">{{ preview.matched }} transaction{{ preview.matched === 1 ? '' : 's' }}</span>
          <span v-if="preview.matchedReviewed" class="text-base-content/60">({{ preview.matchedReviewed }} reviewed — left unchanged)</span>
        </template>
        <span v-if="previewError" class="text-error">{{ previewError }}</span>
        <div class="flex-1" />
        <select v-model="previewScope" class="select select-xs w-auto">
          <option value="all">All years</option>
          <option value="year">{{ app.rangeText }}</option>
        </select>
      </div>
      <div class="max-h-48 overflow-auto">
        <table v-if="preview?.sample.length" class="table table-xs">
          <tbody>
            <tr v-for="s in preview.sample" :key="s.transactionId">
              <td class="tabular-nums whitespace-nowrap">{{ s.date }}</td>
              <td class="max-w-56 truncate">{{ s.merchant }}</td>
              <td class="max-w-56 truncate text-base-content/60">{{ s.description }}</td>
              <td class="text-right"><MoneyCell :value="s.amountMinor" colour /></td>
              <td class="text-base-content/60">{{ statusLabel[s.status] }}</td>
            </tr>
          </tbody>
        </table>
        <div v-else-if="preview" class="p-3 text-sm text-base-content/60">No transactions match.</div>
      </div>
    </section>

    <div v-if="error" role="alert" class="alert alert-error alert-soft py-2 text-sm">{{ error }}</div>
    <div class="flex justify-end gap-2">
      <button type="button" class="btn btn-sm" @click="emit('cancel')">Cancel</button>
      <button type="submit" class="btn btn-primary btn-sm">Save rule</button>
    </div>
  </form>
</template>
