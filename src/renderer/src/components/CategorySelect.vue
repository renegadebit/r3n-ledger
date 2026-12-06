<script setup lang="ts">
import { computed } from 'vue'
import { useReferenceStore } from '../stores/reference'

/** Hierarchical category dropdown. v-model is the category id or null. */
const props = withDefaults(defineProps<{ modelValue: number | null; size?: 'xs' | 'sm' | 'md'; placeholder?: string; disabled?: boolean }>(), {
  size: 'sm',
  placeholder: 'Uncategorised'
})
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()
const reference = useReferenceStore()
/** Inactive categories (and their subcategories) are hidden unless currently selected. */
const options = computed(() => {
  const hidden = new Set<number>()
  return reference.categoryTree.filter(({ category: c }) => {
    if (!c.isActive || (c.parentId !== null && hidden.has(c.parentId))) hidden.add(c.id)
    return !hidden.has(c.id) || c.id === props.modelValue
  })
})
const sizeClass = computed(() => ({ xs: 'select-xs', sm: 'select-sm', md: '' })[props.size])

function onChange(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  emit('update:modelValue', v === '' ? null : Number(v))
}
</script>

<template>
  <select class="select" :class="sizeClass" :value="modelValue ?? ''" :disabled="disabled" @change="onChange">
    <option value="">{{ placeholder }}</option>
    <option v-for="{ category: c, depth } in options" :key="c.id" :value="c.id" :class="depth === 0 ? 'font-semibold' : ''">
      {{ '   '.repeat(depth) + c.name }}
    </option>
  </select>
</template>
