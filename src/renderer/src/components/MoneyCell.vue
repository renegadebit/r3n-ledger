<script setup lang="ts">
import { computed } from 'vue'
import { formatMinor } from '@shared/money'

const props = withDefaults(defineProps<{ value: number | null | undefined; currency?: string; colour?: boolean }>(), {
  currency: 'GBP',
  colour: false
})
const text = computed(() => (props.value === null || props.value === undefined ? '' : formatMinor(props.value, props.currency)))
</script>

<template>
  <span class="money" :class="colour && value ? (value < 0 ? 'money-neg' : 'money-pos') : ''">{{ text }}</span>
</template>
