import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { STARLING_PROFILE, importProfileConfigSchema } from '@shared/importProfile'
import { detectDateFormat, parseDateWithFormat } from '../src/main/import/dateParsing'
import { assignDedupeSeq, dedupeKey, detectProfile, normaliseTable } from '../src/main/import/normalise'
import { readCsv, readXlsx } from '../src/main/import/tabular'
import { guessConfig } from '../src/main/services/importService'
import { STARLING_CSV } from './fixtures'

describe('date parsing', () => {
  it.each([
    ['05/04/2025', 'DD/MM/YYYY', '2025-04-05'],
    ['5/4/2025', 'DD/MM/YYYY', '2025-04-05'],
    ['04/05/2025', 'MM/DD/YYYY', '2025-04-05'],
    ['05/04/25', 'DD/MM/YY', '2025-04-05'],
    ['05-04-2025', 'DD-MM-YYYY', '2025-04-05'],
    ['05.04.2025', 'DD.MM.YYYY', '2025-04-05'],
    ['5 Apr 2025', 'DD MMM YYYY', '2025-04-05'],
    ['05-Sept-2025', 'DD MMM YYYY', '2025-09-05'],
    ['2025-04-05', 'DD/MM/YYYY', '2025-04-05'], // ISO accepted regardless of format
    ['2025-04-05T10:00:00Z', 'DD/MM/YYYY', '2025-04-05'],
    ['05/04/2025 14:32', 'DD/MM/YYYY', '2025-04-05']
  ] as const)('%s as %s', (input, format, expected) => {
    expect(parseDateWithFormat(input, format)).toBe(expected)
  })

  it.each([
    ['31/02/2025', 'DD/MM/YYYY'],
    ['13/13/2025', 'DD/MM/YYYY'],
    ['29/02/2025', 'DD/MM/YYYY'],
    ['2025/04/05', 'DD/MM/YYYY'],
    ['yesterday', 'DD/MM/YYYY'],
    ['5 Foo 2025', 'DD MMM YYYY']
  ] as const)('rejects %s as %s', (input, format) => {
    expect(parseDateWithFormat(input, format)).toBeNull()
  })

  it('accepts leap days', () => {
    expect(parseDateWithFormat('29/02/2024', 'DD/MM/YYYY')).toBe('2024-02-29')
  })

  it('detects UK dates and flags ambiguity', () => {
    expect(detectDateFormat(['01/02/2025', '13/02/2025'])).toEqual({ format: 'DD/MM/YYYY', ambiguous: false })
    expect(detectDateFormat(['02/13/2025', '01/01/2025'])).toEqual({ format: 'MM/DD/YYYY', ambiguous: false })
    expect(detectDateFormat(['01/02/2025', '03/04/2025'])).toEqual({ format: 'DD/MM/YYYY', ambiguous: true })
    expect(detectDateFormat(['2025-01-02', '2025-12-31'])).toEqual({ format: 'YYYY-MM-DD', ambiguous: false })
    expect(detectDateFormat(['1 Jan 2025', '15 Mar 2025'])).toEqual({ format: 'DD MMM YYYY', ambiguous: false })
    expect(detectDateFormat(['', ''])).toEqual({ format: null, ambiguous: false })
    expect(detectDateFormat(['banana'])).toEqual({ format: null, ambiguous: false })
  })
})

describe('CSV reading', () => {
  it('handles BOM, CRLF, quoted commas and embedded newlines', () => {
    const csv = '﻿Date,Description,Amount\r\n01/05/2025,"Smith, J ""Art""",-10.00\r\n02/05/2025,"Two\nlines",5\r\n\r\n'
    const t = readCsv(csv)
    expect(t.rows).toEqual([
      ['Date', 'Description', 'Amount'],
      ['01/05/2025', 'Smith, J "Art"', '-10.00'],
      ['02/05/2025', 'Two\nlines', '5']
    ])
  })

  it('auto-detects semicolon and tab delimiters', () => {
    expect(readCsv('a;b\n1;2').rows[1]).toEqual(['1', '2'])
    expect(readCsv('a\tb\n1\t2').rows[1]).toEqual(['1', '2'])
  })
})

describe('normalising a Starling export', () => {
  const table = readCsv(STARLING_CSV)
  const result = normaliseTable(table, STARLING_PROFILE)

  it('parses every row with signed amounts in pennies', () => {
    expect(result.errors).toEqual([])
    expect(result.rows).toHaveLength(6)
    const first = result.rows[0]!
    expect(first).toMatchObject({
      rowNumber: 2,
      date: '2025-04-06',
      amountMinor: 12550,
      balanceMinor: 112550,
      description: 'Etsy Payments',
      reference: 'ETSY PAYOUT 123',
      counterparty: 'Etsy Payments',
      transactionType: 'FASTER PAYMENT',
      bankCategory: 'INCOME',
      notes: null
    })
    expect(first.raw['Spending Category']).toBe('INCOME')
    expect(result.rows[1]!.amountMinor).toBe(-450)
  })

  it('is detected as a Starling file from its headers', () => {
    const generic = { id: 2, config: guessConfig(['Date', 'Description', 'Amount']) }
    const headers = table.rows[0]!.map(String)
    expect(detectProfile(headers, [generic, { id: 1, config: STARLING_PROFILE }])?.id).toBe(1)
  })
})

describe('normalising generic files', () => {
  it('supports separate debit and credit columns', () => {
    const csv = 'Txn Date,Details,Paid out,Paid in,Balance\n06/04/2025,Coffee,3.50,,96.50\n07/04/2025,Refund,,"1,200.00",1296.50\n08/04/2025,Weird,£2.00,,1294.50\n'
    const config = guessConfig(readCsv(csv).rows[0]!.map(String))
    expect(config).toMatchObject({ amountMode: 'debit_credit', debitColumn: 'Paid out', creditColumn: 'Paid in', dateColumn: 'Txn Date', descriptionColumns: ['Details'] })
    const r = normaliseTable(readCsv(csv), config)
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.amountMinor)).toEqual([-350, 120000, -200])
  })

  it('can invert the sign of a signed column', () => {
    const csv = 'Date,Description,Amount\n2025-05-01,Card payment,12.00\n2025-05-02,Payment received,-50.00\n'
    const config = importProfileConfigSchema.parse({ ...guessConfig(['Date', 'Description', 'Amount']), invertSign: true })
    expect(normaliseTable(readCsv(csv), config).rows.map((r) => r.amountMinor)).toEqual([-1200, 5000])
  })

  it('reports bad rows without dropping good ones and ignores blank/footer rows', () => {
    const csv = 'Date,Description,Amount\n01/05/2025,Good,1.00\n31/02/2025,Bad date,2.00\n02/05/2025,Bad amount,abc\n03/05/2025,No amount,\n,,\nClosing balance,,\n04/05/2025,Good too,-3.00\n'
    const r = normaliseTable(readCsv(csv), guessConfig(['Date', 'Description', 'Amount']))
    expect(r.rows.map((x) => x.description)).toEqual(['Good', 'Good too'])
    expect(r.errors.map((e) => e.rowNumber)).toEqual([3, 4, 5, 7]) // line numbers in the file
  })

  it('reports missing mapped columns', () => {
    const r = normaliseTable(readCsv('When,What,How much\n01/05/2025,x,1\n'), STARLING_PROFILE)
    expect(r.rows).toHaveLength(0)
    expect(r.errors[0]!.message).toMatch(/Missing columns/)
  })

  it('honours a header row below a preamble', () => {
    const csv = 'Statement for account 1234\n\nDate,Description,Amount\n01/05/2025,x,1.00\n'
    const config = importProfileConfigSchema.parse({ ...guessConfig(['Date', 'Description', 'Amount']), headerRow: 3 })
    expect(normaliseTable(readCsv(csv), config).rows).toHaveLength(1)
  })
})

describe('XLSX reading', () => {
  it('reads dates, numbers, formulas and text from the first sheet', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Statement')
    ws.addRow(['Date', 'Description', 'Amount'])
    ws.addRow([new Date(Date.UTC(2025, 3, 6)), 'Sale', 19.99])
    ws.addRow(['07/04/2025', 'Postage', -3.2])
    ws.addRow([new Date(Date.UTC(2025, 3, 8)), 'Formula', { formula: '-1-1', result: -2 }])
    const buffer = Buffer.from(await wb.xlsx.writeBuffer())
    const table = await readXlsx(buffer)
    const r = normaliseTable(table, guessConfig(['Date', 'Description', 'Amount']))
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => [x.date, x.amountMinor])).toEqual([
      ['2025-04-06', 1999],
      ['2025-04-07', -320],
      ['2025-04-08', -200]
    ])
  })
})

describe('duplicate fingerprints', () => {
  it('ignores case, whitespace and punctuation but not amount or date', () => {
    const base = { date: '2025-05-01', amountMinor: -350, description: 'COSTA  Coffee', reference: 'Ref-1' }
    expect(dedupeKey(base)).toBe(dedupeKey({ ...base, description: 'costa coffee', reference: 'REF 1' }))
    expect(dedupeKey(base)).not.toBe(dedupeKey({ ...base, amountMinor: -351 }))
    expect(dedupeKey(base)).not.toBe(dedupeKey({ ...base, date: '2025-05-02' }))
  })

  it('numbers identical rows within a file', () => {
    const row = { date: '2025-05-01', amountMinor: -350, description: 'Coffee', reference: null }
    const seqs = assignDedupeSeq([row, { ...row, amountMinor: -400 }, row, row]).map((r) => r.dedupeSeq)
    expect(seqs).toEqual([0, 0, 1, 2])
  })
})
