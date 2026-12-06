<script setup lang="ts">
import { ref } from 'vue'
import { NAV_ITEMS } from '../router'

/** Every keyboard shortcut in one place. Opened with ? from anywhere. */
const dialog = ref<HTMLDialogElement>()
defineExpose({ open: () => dialog.value?.showModal() })

const SECTIONS: { title: string; keys: [string[], string][] }[] = [
  {
    title: 'Anywhere',
    keys: [
      [['?'], 'Show this list'],
      [['Ctrl', 'B'], 'Show or hide the sidebar'],
      [['Alt', '1…0'], `Go to ${NAV_ITEMS.slice(0, 10).map((n) => n.title).join(', ')}`],
      [['Esc'], 'Close a dialog, or leave a text box']
    ]
  },
  {
    title: 'Transactions',
    keys: [
      [['↑', '↓'], 'Move between rows (also K and J)'],
      [['Shift', '↑/↓'], 'Extend the selection'],
      [['PgUp', 'PgDn'], 'Move 15 rows'],
      [['Home', 'End'], 'First or last row'],
      [['Space'], 'Select or deselect the row (also X)'],
      [['Enter'], 'Open the row: original data, history, split, refund'],
      [['C'], 'Change the category'],
      [['B'], 'Change the business'],
      [['T'], 'Change the treatment'],
      [['N'], 'Edit the notes'],
      [['R'], 'Mark reviewed'],
      [['F'], 'Flag or unflag'],
      [['S'], 'Split'],
      [['Ctrl', 'F'], 'Search'],
      [['Ctrl', 'A'], 'Select every row on the page'],
      [['Esc'], 'Clear the selection']
    ]
  },
  {
    title: 'Review Queue',
    keys: [
      [['↑', '↓'], 'Previous or next merchant (also K and J; S skips)'],
      [['B'], 'Business'],
      [['P'], 'Personal'],
      [['T'], 'Internal transfer'],
      [['X'], 'Excluded'],
      [['C'], 'Choose the category'],
      [['R'], 'Toggle “Create rule for future imports”'],
      [['/'], 'Filter merchants'],
      [['Enter'], 'Apply the decision (Ctrl+Enter from a text box)']
    ]
  }
]
</script>

<template>
  <dialog ref="dialog" class="modal">
    <div class="modal-box max-w-3xl">
      <h3 class="mb-3 font-semibold">Keyboard shortcuts</h3>
      <div class="grid gap-x-8 gap-y-4 md:grid-cols-2">
        <section v-for="s in SECTIONS" :key="s.title" :class="s.title === 'Transactions' ? 'md:row-span-2' : ''">
          <h4 class="mb-1 text-sm font-semibold text-primary">{{ s.title }}</h4>
          <table class="table table-xs">
            <tbody>
              <tr v-for="[keys, what] in s.keys" :key="what">
                <td class="w-32 whitespace-nowrap">
                  <template v-for="(k, i) in keys" :key="k"><kbd class="kbd kbd-sm">{{ k }}</kbd><span v-if="i < keys.length - 1" class="px-0.5">+</span></template>
                </td>
                <td class="text-sm">{{ what }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>
      <div class="modal-action">
        <button class="btn btn-sm" @click="dialog?.close()">Close</button>
      </div>
    </div>
    <div class="modal-backdrop" @click="dialog?.close()" />
  </dialog>
</template>
