<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue'
import { useUpdatesStore } from '../stores/updates'

const updates = useUpdatesStore()
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void updates.refresh()
  timer = setInterval(() => void updates.refresh(), 2000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div
    v-if="['available', 'downloading', 'downloaded', 'installing'].includes(updates.state.status) && updates.dismissedVersion !== updates.state.version"
    class="flex shrink-0 items-center gap-3 border-b border-base-300 bg-base-200 px-4 py-2 text-sm"
    role="status"
  >
    <span class="flex-1">{{ updates.description }}</span>
    <button v-if="updates.state.status === 'available'" class="btn btn-primary btn-sm" @click="updates.act('download')">Download update</button>
    <button v-if="updates.state.status === 'downloaded'" class="btn btn-primary btn-sm" @click="updates.act('install')">Restart and install</button>
    <button v-if="['available', 'downloaded'].includes(updates.state.status)" class="btn btn-ghost btn-sm" @click="updates.dismissedVersion = updates.state.version">Later</button>
  </div>
</template>
