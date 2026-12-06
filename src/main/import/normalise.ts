import type { ImportRowError, ParsedImportRow } from '@shared/domain'
import type { ImportProfileConfig } from '@shared/importProfile'
import { MoneyParseError, parseMoneyToMinor } from '@shared/money'
import { detectDateFormat, parseDateWithFormat } from './dateParsing'
import { cellText, type Cell, type RawTable } from './tabular'

export interface NormalisedRow extends ParsedImportRow {
  /** Original cells keyed by header, preserved in transactions.raw_data. */
  raw: Record<string, string>
}

export interface NormaliseResult {
  headers: string[]
  rows: NormalisedRow[]
  errors: ImportRowError[]
  /** Number of data rows after the header (excluding blank rows). */
  dataRowCount: number
  dateFormat: string | null
  dateFormatAmbiguous: boolean
}

export function tableHeaders(table: RawTable, headerRow: number): string[] {
  const row = table.rows[headerRow - 1] ?? []
  const seen = new Map<string, number>()
  return row.map((c, i) => {
    let name = cellText(c) || `Column ${i + 1}`
    const n = seen.get(name.toLowerCase()) ?? 0
    seen.set(name.toLowerCase(), n + 1)
    if (n > 0) name = `${name} (${n + 1})`
    return name
  })
}

function columnIndex(headers: string[], name: string | undefined): number {
  if (!name) return -1
  const target = name.trim().toLowerCase()
  return headers.findIndex((h) => h.toLowerCase() === target)
}

/** Columns the config refers to that don't exist in the file. */
export function missingColumns(headers: string[], config: ImportProfileConfig): string[] {
  const required: (string | undefined)[] = [config.dateColumn, ...config.descriptionColumns]
  if (config.amountMode === 'signed') required.push(config.amountColumn)
  else required.push(config.debitColumn, config.creditColumn)
  const optional = [config.referenceColumn, config.counterpartyColumn, config.typeColumn, config.balanceColumn, config.bankCategoryColumn, config.notesColumn]
  const missing: string[] = []
  for (const name of required) {
    if (!name) missing.push('(not mapped)')
    else if (columnIndex(headers, name) < 0) missing.push(name)
  }
  for (const name of optional) if (name && columnIndex(headers, name) < 0) missing.push(name)
  return missing
}

function money(cell: Cell | undefined): number | null {
  if (cell === null || cell === undefined) return null
  return parseMoneyToMinor(typeof cell === 'number' ? cell : cell)
}

/**
 * Turn raw table rows into validated transaction rows using a column mapping.
 * Rows with problems are reported in `errors` and not returned in `rows`.
 * Completely blank rows (and rows with neither date nor amount) are ignored.
 */
export function normaliseTable(table: RawTable, config: ImportProfileConfig): NormaliseResult {
  const headers = tableHeaders(table, config.headerRow)
  const missing = missingColumns(headers, config).filter((m) => m === '(not mapped)' || [config.dateColumn, config.amountColumn, config.debitColumn, config.creditColumn, ...config.descriptionColumns].includes(m))
  const dataRows = table.rows.slice(config.headerRow)
  const idx = {
    date: columnIndex(headers, config.dateColumn),
    amount: columnIndex(headers, config.amountColumn),
    debit: columnIndex(headers, config.debitColumn),
    credit: columnIndex(headers, config.creditColumn),
    reference: columnIndex(headers, config.referenceColumn),
    counterparty: columnIndex(headers, config.counterpartyColumn),
    type: columnIndex(headers, config.typeColumn),
    balance: columnIndex(headers, config.balanceColumn),
    bankCategory: columnIndex(headers, config.bankCategoryColumn),
    notes: columnIndex(headers, config.notesColumn),
    description: config.descriptionColumns.map((c) => columnIndex(headers, c))
  }

  let dateFormat: string | null = config.dateFormat === 'auto' ? null : config.dateFormat
  let ambiguous = false
  if (config.dateFormat === 'auto' && idx.date >= 0) {
    const detection = detectDateFormat(dataRows.map((r) => cellText(r[idx.date])))
    dateFormat = detection.format
    ambiguous = detection.ambiguous
  }

  const result: NormaliseResult = { headers, rows: [], errors: [], dataRowCount: 0, dateFormat, dateFormatAmbiguous: ambiguous }
  if (missing.length > 0) {
    result.errors.push({ rowNumber: config.headerRow, message: `Missing columns: ${missing.join(', ')}` })
    result.dataRowCount = dataRows.length
    return result
  }

  dataRows.forEach((cells, i) => {
    const rowNumber = config.headerRow + i + 1
    if (cells.every((c) => c === null || cellText(c) === '')) return
    result.dataRowCount++
    const text = (index: number) => (index >= 0 ? cellText(cells[index]) : '')
    const orNull = (index: number) => text(index) || null

    const dateText = text(idx.date)
    let amountMinor: number | null
    let balanceMinor: number | null = null
    try {
      if (config.amountMode === 'signed') {
        amountMinor = money(cells[idx.amount])
        if (amountMinor !== null && config.invertSign) amountMinor = -amountMinor
      } else {
        const debit = money(cells[idx.debit])
        const credit = money(cells[idx.credit])
        amountMinor = debit === null && credit === null ? null : Math.abs(credit ?? 0) - Math.abs(debit ?? 0)
      }
      if (idx.balance >= 0) balanceMinor = money(cells[idx.balance])
    } catch (err) {
      result.errors.push({ rowNumber, message: err instanceof MoneyParseError ? err.message : String(err) })
      return
    }

    if (!dateText && amountMinor === null) return // footer / spacer row
    if (!dateText) return void result.errors.push({ rowNumber, message: 'Missing date' })
    if (!dateFormat) return void result.errors.push({ rowNumber, message: `Unrecognised date format: "${dateText}"` })
    const date = parseDateWithFormat(dateText, dateFormat as Exclude<typeof config.dateFormat, 'auto'>)
    if (!date) return void result.errors.push({ rowNumber, message: `Invalid date "${dateText}" for format ${dateFormat}` })
    if (amountMinor === null) return void result.errors.push({ rowNumber, message: 'Missing amount' })

    const description = idx.description.map((d) => text(d)).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
    const raw: Record<string, string> = {}
    headers.forEach((h, c) => {
      const v = cellText(cells[c])
      if (v) raw[h] = v
    })

    result.rows.push({
      rowNumber,
      date,
      amountMinor,
      balanceMinor,
      description: description || orNull(idx.reference) || '(no description)',
      reference: orNull(idx.reference),
      counterparty: orNull(idx.counterparty),
      transactionType: orNull(idx.type),
      bankCategory: orNull(idx.bankCategory),
      notes: orNull(idx.notes),
      raw
    })
  })
  return result
}

/** Normalise text for duplicate comparison: case, whitespace and punctuation-insensitive. */
export function normaliseForKey(text: string | null): string {
  return (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

/**
 * Fingerprint used for duplicate detection. Balance is deliberately excluded: banks
 * sometimes recompute running balances between exports (e.g. pending items settling).
 */
export function dedupeKey(row: Pick<ParsedImportRow, 'date' | 'amountMinor' | 'description' | 'reference'>): string {
  return `${row.date}|${row.amountMinor}|${normaliseForKey(row.description)}|${normaliseForKey(row.reference)}`
}

/**
 * Give each row its occurrence number among identical fingerprints in the same file.
 * Two genuine identical transactions get seq 0 and 1; re-importing an overlapping file
 * produces the same (key, seq) pairs and so collides with the existing rows.
 */
export function assignDedupeSeq<T extends Pick<ParsedImportRow, 'date' | 'amountMinor' | 'description' | 'reference'>>(
  rows: T[]
): (T & { dedupeKey: string; dedupeSeq: number })[] {
  const counts = new Map<string, number>()
  return rows.map((row) => {
    const key = dedupeKey(row)
    const seq = counts.get(key) ?? 0
    counts.set(key, seq + 1)
    return { ...row, dedupeKey: key, dedupeSeq: seq }
  })
}

/** Choose the profile whose mapped columns best match the file's headers. */
export function detectProfile<P extends { id: number; config: ImportProfileConfig }>(headers: string[], profiles: P[]): P | null {
  let best: { profile: P; score: number } | null = null
  for (const profile of profiles) {
    if (missingColumns(headers, profile.config).length > 0) continue
    const c = profile.config
    const score = [c.dateColumn, c.amountColumn, c.debitColumn, c.creditColumn, c.referenceColumn, c.counterpartyColumn, c.typeColumn, c.balanceColumn, c.bankCategoryColumn, c.notesColumn, ...c.descriptionColumns].filter(Boolean).length
    if (!best || score > best.score) best = { profile, score }
  }
  return best?.profile ?? null
}
