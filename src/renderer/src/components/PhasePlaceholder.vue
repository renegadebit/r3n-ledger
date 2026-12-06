<script setup lang="ts">
/** Compact note for sections that arrive in a later implementation phase. */
defineProps<{ phase: number; features: string[] }>()
</script>

<template>
  <div class="p-4">
    <div class="max-w-2xl rounded-box border border-base-300 p-4">
      <div class="mb-2 text-sm font-semibold">Coming in Phase {{ phase }}</div>
      <ul class="list-inside list-disc text-sm text-base-content/70">
        <li v-for="f in features" :key="f">{{ f }}</li>
      </ul>
      <slot />
    </div>
  </div>
</template>
