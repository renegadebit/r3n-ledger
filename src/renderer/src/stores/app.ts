import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { AppInfo, AppSettings, ThemePreference } from '@shared/domain'
import type { SettingsUpdate } from '@shared/schemas'
import { currentTaxYear, listTaxYears, taxYearLabel, taxYearRange, type DateRange } from '@shared/taxYear'
import { call } from '../api'
import { useNotifications } from './notifications'

const formatShortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** daisyUI theme names for each explicit preference ('system' follows the OS). */
const THEME_NAMES = { light: 'r3n-light', dark: 'r3n-dark' } as const

/** Global application state: persisted settings, selected tax year, theme. */
export const useAppStore = defineStore('app', () => {
  const settings = ref<AppSettings | null>(null)
  const info = ref<AppInfo | null>(null)
  const notify = useNotifications()

  const taxYear = computed(() => settings.value?.selectedTaxYear ?? currentTaxYear())
  const taxYearRangeValue = computed(() => taxYearRange(taxYear.value))
  const taxYearText = computed(() => taxYearLabel(taxYear.value))

  /**
   * The period most screens work on: the selected tax year, or a custom range chosen in
   * the header. The custom range lasts for the session; choosing a tax year clears it.
   */
  const customRange = ref<DateRange | null>(null)
  const range = computed<DateRange>(() => customRange.value ?? taxYearRangeValue.value)
  const rangeText = computed(() => (customRange.value ? `${formatShortDate(customRange.value.start)} – ${formatShortDate(customRange.value.end)}` : taxYearText.value))
  const availableTaxYears = computed(() => {
    const now = currentTaxYear()
    const years = new Set(listTaxYears(now - 8, now + 1))
    years.add(taxYear.value)
    return [...years].sort((a, b) => b - a)
  })
  const sidebarCollapsed = computed(() => settings.value?.sidebarCollapsed ?? false)
  const theme = computed<ThemePreference>(() => settings.value?.theme ?? 'system')

  function applyTheme(pref: ThemePreference) {
    const root = document.documentElement
    if (pref === 'system') {
      delete root.dataset.theme
      localStorage.removeItem('r3n.theme')
    } else {
      root.dataset.theme = THEME_NAMES[pref]
      localStorage.setItem('r3n.theme', pref)
    }
  }

  async function load() {
    const [s, i] = await Promise.all([call('settings:get'), call('app:getInfo')])
    settings.value = s
    info.value = i
    applyTheme(s.theme)
  }

  async function update(patch: SettingsUpdate) {
    const previous = settings.value
    if (previous) settings.value = { ...previous, ...patch } // optimistic
    if (patch.theme) applyTheme(patch.theme)
    try {
      settings.value = await call('settings:update', patch)
    } catch (err) {
      settings.value = previous
      if (previous) applyTheme(previous.theme)
      notify.error(err)
    }
  }

  return {
    settings,
    info,
    taxYear,
    taxYearRange: taxYearRangeValue,
    taxYearText,
    customRange,
    range,
    rangeText,
    setCustomRange: (r: DateRange | null) => (customRange.value = r),
    availableTaxYears,
    sidebarCollapsed,
    theme,
    load,
    update,
    setTaxYear: (year: number) => {
      customRange.value = null
      return update({ selectedTaxYear: year })
    },
    toggleSidebar: () => update({ sidebarCollapsed: !sidebarCollapsed.value }),
    setTheme: (t: ThemePreference) => update({ theme: t })
  }
})
