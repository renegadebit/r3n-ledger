import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { UpdateState } from '@shared/updates'
import { call } from '../api'
import { useNotifications } from './notifications'

export const useUpdatesStore = defineStore('updates', () => {
  const state = ref<UpdateState>({ status: 'idle', version: null, percent: 0, message: null })
  const dismissedVersion = ref<string | null>(null)
  const notify = useNotifications()
  let refreshing = false
  const busy = computed(() => ['checking', 'downloading', 'installing'].includes(state.value.status))
  const description = computed(() => {
    if (state.value.message) return state.value.message
    switch (state.value.status) {
      case 'disabled': return 'Update checks are available in the installed Windows app.'
      case 'checking': return 'Checking GitHub for updates…'
      case 'current': return 'You have the latest version.'
      case 'available': return `Version ${state.value.version} is available.`
      case 'downloading': return `Downloading ${state.value.version}… ${Math.floor(state.value.percent)}%`
      case 'downloaded': return `Version ${state.value.version} is ready. Restart when you have finished your work.`
      case 'installing': return 'Saving a safety backup and restarting to install…'
      default: return 'Check for a newer version on GitHub.'
    }
  })
  async function refresh() {
    if (refreshing) return
    refreshing = true
    try { state.value = await call('updates:state') }
    catch { /* A failed background poll must not interrupt bookkeeping. */ }
    finally { refreshing = false }
  }
  async function act(action: 'check' | 'download' | 'install') {
    try {
      dismissedVersion.value = null
      state.value = await call(`updates:${action}`)
    } catch (error) { notify.error(error) }
  }
  return { state, dismissedVersion, busy, description, refresh, act }
})
