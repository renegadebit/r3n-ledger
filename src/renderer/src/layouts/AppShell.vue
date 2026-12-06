<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '../components/AppIcon.vue'
import ToastHost from '../components/ToastHost.vue'
import ShortcutsDialog from '../components/ShortcutsDialog.vue'
import UpdateNotice from '../components/UpdateNotice.vue'
import { isTypingTarget, modalOpen } from '../utils/keys'
import { NAV_ITEMS } from '../router'
import { useAppStore } from '../stores/app'
import { taxYearLabel } from '@shared/taxYear'

const app = useAppStore()
const router = useRouter()
const shortcuts = ref<InstanceType<typeof ShortcutsDialog>>()

function onPeriodChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value === 'custom') app.setCustomRange({ ...app.range })
  else void app.setTaxYear(Number(value))
}

function onCustomDate(which: 'start' | 'end', event: Event) {
  const value = (event.target as HTMLInputElement).value
  if (!value || !app.customRange) return
  const next = { ...app.customRange, [which]: value }
  if (next.start > next.end) {
    // Keep the range valid: move the other end along.
    if (which === 'start') next.end = value
    else next.start = value
  }
  app.setCustomRange(next)
}

function cycleTheme() {
  const order = ['system', 'light', 'dark'] as const
  void app.setTheme(order[(order.indexOf(app.theme) + 1) % order.length]!)
}

/** Global shortcuts: Ctrl+B toggles the sidebar, Alt+1…0 jumps to a section. */
function onKeydown(e: KeyboardEvent) {
  if (e.key === '?' && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target) && !modalOpen()) {
    e.preventDefault()
    shortcuts.value?.open()
    return
  }
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
    e.preventDefault()
    void app.toggleSidebar()
    return
  }
  if (e.altKey && !e.ctrlKey && /^[0-9]$/.test(e.key)) {
    const index = e.key === '0' ? 9 : Number(e.key) - 1
    const item = NAV_ITEMS[index]
    if (item) {
      e.preventDefault()
      void router.push(item.path)
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="flex h-screen w-screen overflow-hidden" data-testid="app-shell">
    <aside
      class="sidebar flex shrink-0 flex-col border-r transition-[width] duration-150"
      :class="app.sidebarCollapsed ? 'w-14' : 'w-56'"
    >
      <div class="flex h-12 items-center gap-2 border-b border-white/10 px-2">
        <button class="btn btn-ghost btn-sm btn-square" title="Toggle sidebar (Ctrl+B)" @click="app.toggleSidebar()">
          <AppIcon name="menu" />
        </button>
        <span v-if="!app.sidebarCollapsed" class="truncate font-bold tracking-tight">R3N <span class="text-primary">Ledger</span></span>
      </div>
      <nav class="flex-1 overflow-y-auto py-1">
        <ul class="menu w-full gap-0.5 px-1.5">
          <li v-for="(item, i) in NAV_ITEMS" :key="item.name">
            <RouterLink
              :to="item.path"
              active-class="menu-active"
              exact-active-class="menu-active"
              :class="{ 'justify-center px-0': app.sidebarCollapsed }"
              :title="`${item.title} (Alt+${(i + 1) % 10})`"
            >
              <AppIcon :name="item.icon" :size="18" />
              <span v-if="!app.sidebarCollapsed">{{ item.title }}</span>
            </RouterLink>
          </li>
        </ul>
      </nav>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <header class="flex h-12 shrink-0 items-center gap-3 border-b border-base-300 bg-base-100 px-4">
        <h1 class="truncate text-base font-semibold">{{ $route.meta.title }}</h1>
        <div class="flex-1" />
        <label class="flex items-center gap-2 text-sm text-base-content/70">
          {{ app.customRange ? 'Period' : 'Tax year' }}
          <select
            class="select select-sm w-36 text-sm"
            :value="app.customRange ? 'custom' : app.taxYear"
            data-testid="tax-year-select"
            @change="onPeriodChange"
          >
            <option v-for="y in app.availableTaxYears" :key="y" :value="y">{{ taxYearLabel(y) }}</option>
            <option value="custom">Custom range…</option>
          </select>
        </label>
        <template v-if="app.customRange">
          <input type="date" class="input input-sm w-36" :value="app.customRange.start" aria-label="From" @change="onCustomDate('start', $event)" />
          <span class="text-sm text-base-content/60">to</span>
          <input type="date" class="input input-sm w-36" :value="app.customRange.end" aria-label="To" @change="onCustomDate('end', $event)" />
        </template>
        <span v-else class="hidden text-sm text-base-content/60 tabular-nums lg:inline">
          {{ app.range.start }} → {{ app.range.end }}
        </span>
        <button class="btn btn-ghost btn-sm btn-square" title="Keyboard shortcuts (?)" @click="shortcuts?.open()">
          <span class="text-base font-semibold">?</span>
        </button>
        <button class="btn btn-ghost btn-sm btn-square" :title="`Theme: ${app.theme}`" @click="cycleTheme">
          <AppIcon :name="app.theme === 'dark' ? 'moon' : 'sun'" />
        </button>
      </header>
      <UpdateNotice />
      <main class="min-h-0 flex-1 overflow-hidden">
        <RouterView />
      </main>
    </div>
    <ToastHost />
    <ShortcutsDialog ref="shortcuts" />
  </div>
</template>
