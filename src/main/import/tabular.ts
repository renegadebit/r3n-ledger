import Papa from 'papaparse'
import ExcelJS from 'exceljs'
import { toIsoDate } from '@shared/dates'

/** A cell after reading: text, a number (XLSX numeric cells) or empty. */
export type Cell = string | number | null

export interface RawTable {
  /** All rows including the header row(s), as read from the file. */
  rows: Cell[][]
}

/**
 * Parse CSV text. Handles quoted fields, embedded newlines, a BOM and CRLF line endings.
 * Blank lines are kept (as empty rows) so row numbers match the file's line numbers;
 * the normaliser skips them.
 */
export function readCsv(text: string, delimiter?: string): RawTable {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const result = Papa.parse<string[]>(clean, {
    header: false,
    skipEmptyLines: false,
    delimiter: delimiter || '' // '' = auto-detect
  })
  const fatal = result.errors.find((e) => e.type === 'Delimiter' && result.data.length === 0)
  if (fatal) throw new Error(`Could not read CSV: ${fatal.message}`)
  const rows = result.data.map((row) => row.map((c) => (c.trim() === '' ? null : c)))
  while (rows.length > 0 && rows[rows.length - 1]!.every((c) => c === null)) rows.pop() // trailing newline(s)
  return { rows }
}

function cellValue(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    // ExcelJS returns date cells as UTC midnight.
    return toIsoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate())
  }
  if (typeof value === 'number') return value
  if (typeof value === 'string') return value === '' ? null : value
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'object') {
    if ('result' in value) return cellValue(value.result as ExcelJS.CellValue) // formula
    if ('richText' in value) return value.richText.map((r) => r.text).join('')
    if ('text' in value) return String(value.text) // hyperlink
    if ('error' in value) return null
  }
  return String(value)
}

/** Read the first worksheet of an XLSX file. */
export async function readXlsx(buffer: Buffer, sheetIndex = 0): Promise<RawTable> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer)
  const sheet = workbook.worksheets[sheetIndex]
  if (!sheet) throw new Error('The workbook has no worksheets')
  const rows: Cell[][] = []
  const width = sheet.columnCount
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: Cell[] = []
    for (let c = 1; c <= width; c++) cells.push(cellValue(row.getCell(c).value))
    if (cells.some((v) => v !== null)) rows.push(cells)
  })
  return { rows }
}

export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return ''
  return typeof cell === 'number' ? String(cell) : cell.trim()
}
