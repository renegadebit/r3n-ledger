<script setup lang="ts">
import { onMounted, ref } from 'vue'
import AppShell from './layouts/AppShell.vue'
import { useAppStore } from './stores/app'
import { useReferenceStore } from './stores/reference'
import { errorMessage } from './api'

const app = useAppStore()
const reference = useReferenceStore()
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')

async function boot() {
  state.value = 'loading'
  try {
    await Promise.all([app.load(), reference.loadAll()])
    state.value = 'ready'
  } catch (err) {
    error.value = errorMessage(err)
    state.value = 'error'
  }
}

onMounted(boot)
</script>

<template>
  <AppShell v-if="state === 'ready'" />
  <div v-else-if="state === 'error'" class="flex h-screen items-center justify-center p-8">
    <div role="alert" class="alert alert-error max-w-xl">
      <div>
        <div class="font-semibold">R3N Ledger failed to start</div>
        <div class="text-sm">{{ error }}</div>
      </div>
      <button class="btn btn-sm" @click="boot">Retry</button>
    </div>
  </div>
  <div v-else class="flex h-screen items-center justify-center">
    <span class="loading loading-spinner" />
  </div>
</template>
