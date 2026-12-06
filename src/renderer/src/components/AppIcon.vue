<script setup lang="ts">
import { computed } from 'vue'

/** Minimal stroke icon set (24×24 viewBox) so the app needs no icon dependency. */
const PATHS = {
  overview: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  transactions: 'M8 6h13 M8 12h13 M8 18h13 M3.5 6h.01 M3.5 12h.01 M3.5 18h.01',
  review: 'M9 11l3 3 9-9 M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  rules: 'M13 2 3 14h9l-1 8 10-12h-9l1-8z',
  categories: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z M7 7h.01',
  businesses: 'M3 7h18v13H3z M8 7V4h8v3 M3 13h18',
  accounts: 'M3 10h18 M5 10v8 M9.5 10v8 M14.5 10v8 M19 10v8 M2 21h20 M12 3l9 5H3z',
  imports: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3',
  reports: 'M3 3v18h18 M8 17v-5 M13 17V8 M18 17v-9',
  settings: 'M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 14h6 M9 8h6 M17 16h6',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z',
  plus: 'M12 5v14 M5 12h14',
  edit: 'M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  close: 'M18 6 6 18 M6 6l12 12',
  adjustments: 'M12 3v8 M8 7h8 M8 17h8 M4 21h16',
  split: 'M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6 M18 3v6a6 6 0 0 1-3 5.2 M6 21v-2',
  trash: 'M3 6h18 M8 6V4h8v2 M19 6l-1 14H6L5 6 M10 11v6 M14 11v6',
  refund: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11'
} as const

export type IconName = keyof typeof PATHS

const props = withDefaults(defineProps<{ name: IconName; size?: number }>(), { size: 16 })
const d = computed(() => PATHS[props.name])
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class="shrink-0"
  >
    <path :d="d" />
  </svg>
</template>
