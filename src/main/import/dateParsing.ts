import { isValidYmd, toIsoDate, type IsoDate } from '@shared/dates'
import type { DateFormat } from '@shared/importProfile'

type ConcreteFormat = Exclude<DateFormat, 'auto'>

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12
}

const ISO_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/

function build(y: number, m: number, d: number): IsoDate | null {
  return isValidYmd(y, m, d) ? toIsoDate(y, m, d) : null
}

/** Two-digit years: 00–69 → 2000s, 70–99 → 1900s. */
function expandYear(yy: string): number {
  const n = Number(yy)
  return yy.length === 2 ? (n < 70 ? 2000 + n : 1900 + n) : n
}

/**
 * Parse a date cell using a specific format. ISO dates (including those produced
 * from Excel date cells) are always accepted because they are unambiguous.
 * A trailing time component ("01/05/2025 14:32") is ignored.
 */
export function parseDateWithFormat(input: string, format: ConcreteFormat): IsoDate | null {
  const text = input.trim()
  if (!text) return null
  const iso = ISO_RE.exec(text)
  if (iso) return build(Number(iso[1]), Number(iso[2]), Number(iso[3]))

  const datePart = text.split(/\s+(?=\d{1,2}:\d{2})/)[0]!.trim()
  let m: RegExpExecArray | null
  switch (format) {
    case 'DD/MM/YYYY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(datePart)
      return m ? build(Number(m[3]), Number(m[2]), Number(m[1])) : null
    case 'DD/MM/YY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/.exec(datePart)
      return m ? build(expandYear(m[3]!), Number(m[2]), Number(m[1])) : null
    case 'MM/DD/YYYY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(datePart)
      return m ? build(Number(m[3]), Number(m[1]), Number(m[2])) : null
    case 'YYYY-MM-DD':
      return null // handled by the ISO branch above
    case 'DD-MM-YYYY':
      m = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(datePart)
      return m ? build(Number(m[3]), Number(m[2]), Number(m[1])) : null
    case 'DD.MM.YYYY':
      m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(datePart)
      return m ? build(Number(m[3]), Number(m[2]), Number(m[1])) : null
    case 'DD MMM YYYY': {
      m = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-]+(\d{2}|\d{4})$/.exec(datePart)
      if (!m) return null
      const month = MONTHS[m[2]!.toLowerCase().slice(0, m[2]!.toLowerCase().startsWith('sept') ? 4 : 3)]
      return month ? build(expandYear(m[3]!), month, Number(m[1])) : null
    }
  }
}

const CANDIDATES: ConcreteFormat[] = ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD/MM/YY', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD MMM YYYY']

export interface DateFormatDetection {
  format: ConcreteFormat | null
  /** True when the samples fit both DD/MM and MM/DD; we default to the UK order. */
  ambiguous: boolean
}

/**
 * Pick the format that parses the most samples, so a stray footer ("Closing balance")
 * or a single corrupt date doesn't defeat detection; those rows are reported as errors.
 * When DD/MM/YYYY and MM/DD/YYYY fit equally well (all days ≤ 12) the UK order wins
 * and the result is flagged ambiguous.
 */
export function detectDateFormat(samples: string[]): DateFormatDetection {
  const values = samples.map((s) => s.trim()).filter(Boolean)
  if (values.length === 0) return { format: null, ambiguous: false }
  // ISO parses under every format, so score formats on the non-ISO values only.
  const others = values.filter((v) => !ISO_RE.test(v))
  if (others.length === 0) return { format: 'YYYY-MM-DD', ambiguous: false }
  const scores = CANDIDATES.filter((f) => f !== 'YYYY-MM-DD').map((f) => ({
    f,
    n: others.filter((v) => parseDateWithFormat(v, f) !== null).length
  }))
  const best = Math.max(...scores.map((s) => s.n))
  if (best === 0) return { format: null, ambiguous: false }
  const winners = scores.filter((s) => s.n === best).map((s) => s.f)
  return { format: winners[0]!, ambiguous: winners.includes('DD/MM/YYYY') && winners.includes('MM/DD/YYYY') }
}
