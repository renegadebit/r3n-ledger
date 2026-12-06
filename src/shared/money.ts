/**
 * Money helpers. All monetary values are stored and calculated as integer
 * minor units (pennies for GBP). Floating point is only ever used for display.
 */

export const SUPPORTED_CURRENCIES = ['GBP'] as const
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number] | (string & {})

const MINOR_UNIT_DIGITS: Record<string, number> = { GBP: 2, EUR: 2, USD: 2, JPY: 0 }

export function minorUnitDigits(currency: CurrencyCode = 'GBP'): number {
  return MINOR_UNIT_DIGITS[currency] ?? 2
}

export class MoneyParseError extends Error {
  constructor(input: unknown) {
    super(`Cannot interpret ${JSON.stringify(input)} as a monetary amount`)
    this.name = 'MoneyParseError'
  }
}

/**
 * Parse a monetary amount into integer minor units without floating-point maths.
 *
 * Accepts: "1234.56", "£1,234.56", "-12.3", "(12.30)", "12.30-", "+5", "1 234,00" is NOT
 * supported (comma is always treated as a thousands separator). Values with more
 * decimal places than the currency allows are rounded half away from zero.
 * Returns null for empty input.
 */
export function parseMoneyToMinor(input: string | number | null | undefined, currency: CurrencyCode = 'GBP'): number | null {
  if (input === null || input === undefined) return null
  const digits = minorUnitDigits(currency)

  let text: string
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new MoneyParseError(input)
    // String(n) gives the shortest round-tripping representation (e.g. 0.29 -> "0.29").
    text = String(input)
    if (/e/i.test(text)) text = input.toFixed(digits + 2)
  } else {
    text = input
  }

  text = text.trim()
  if (text === '') return null

  let negative = false
  if (/^\(.*\)$/.test(text)) {
    negative = true
    text = text.slice(1, -1).trim()
  }
  if (text.endsWith('-')) {
    negative = !negative
    text = text.slice(0, -1).trim()
  }
  // Strip currency symbols/codes and thousands separators.
  text = text.replace(/[£$€]|GBP|EUR|USD/gi, '').replace(/[,\s]/g, '')
  if (text.startsWith('-')) {
    negative = !negative
    text = text.slice(1)
  } else if (text.startsWith('+')) {
    text = text.slice(1)
  }
  // Symbol may follow the sign, e.g. "-£5.00"
  text = text.replace(/^[£$€]/, '')

  const match = /^(\d*)(?:\.(\d*))?$/.exec(text)
  if (!match || (match[1] === '' && (match[2] ?? '') === '')) throw new MoneyParseError(input)

  const whole = match[1] || '0'
  const frac = match[2] ?? ''
  const kept = frac.slice(0, digits).padEnd(digits, '0')
  const rest = frac.slice(digits)

  let minor = Number(whole) * 10 ** digits + Number(kept || '0')
  if (rest.length > 0 && Number(rest[0]) >= 5) minor += 1
  if (!Number.isSafeInteger(minor)) throw new MoneyParseError(input)

  return negative && minor !== 0 ? -minor : minor
}

const formatters = new Map<string, Intl.NumberFormat>()

/** Format minor units for display, e.g. -123456 -> "-£1,234.56". */
export function formatMinor(minor: number, currency: CurrencyCode = 'GBP', opts: { showSymbol?: boolean } = {}): string {
  const showSymbol = opts.showSymbol ?? true
  const key = `${currency}|${showSymbol}`
  let fmt = formatters.get(key)
  if (!fmt) {
    const digits = minorUnitDigits(currency)
    fmt = showSymbol
      ? new Intl.NumberFormat('en-GB', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits })
      : new Intl.NumberFormat('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    formatters.set(key, fmt)
  }
  return fmt.format(minor / 10 ** minorUnitDigits(currency))
}

/** Plain decimal string for exports/inputs, e.g. -123456 -> "-1234.56". Exact (no floats). */
export function minorToDecimalString(minor: number, currency: CurrencyCode = 'GBP'): string {
  const digits = minorUnitDigits(currency)
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor).toString().padStart(digits + 1, '0')
  if (digits === 0) return sign + abs
  return `${sign}${abs.slice(0, -digits)}.${abs.slice(-digits)}`
}

/** Basis points: 10000 = 100%. Used for allowable business percentages. */
export const FULL_BP = 10_000

/** Apply a basis-point percentage to an amount, rounding half away from zero. */
export function applyBasisPoints(minor: number, bp: number): number {
  if (!Number.isInteger(minor) || !Number.isInteger(bp)) throw new Error('applyBasisPoints requires integers')
  const sign = Math.sign(minor)
  return sign * Math.round((Math.abs(minor) * bp) / FULL_BP)
}

export function percentToBasisPoints(percent: number): number {
  return Math.round(percent * 100)
}

export function basisPointsToPercent(bp: number): number {
  return bp / 100
}

/**
 * Split a total into parts proportional to integer weights using the largest
 * remainder method, so that the parts always sum exactly to the total.
 */
export function allocateProportionally(total: number, weights: number[]): number[] {
  if (!Number.isInteger(total)) throw new Error('total must be an integer')
  if (weights.length === 0) throw new Error('at least one weight required')
  if (weights.some((w) => w < 0 || !Number.isFinite(w))) throw new Error('weights must be non-negative')
  const weightSum = weights.reduce((a, b) => a + b, 0)
  if (weightSum === 0) throw new Error('weights must not all be zero')

  const sign = total < 0 ? -1 : 1
  const abs = Math.abs(total)
  const raw = weights.map((w) => (abs * w) / weightSum)
  const parts = raw.map((r) => Math.floor(r))
  let remainder = abs - parts.reduce((a, b) => a + b, 0)
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (const { i } of order) {
    if (remainder <= 0) break
    parts[i] = (parts[i] ?? 0) + 1
    remainder--
  }
  return parts.map((p) => p * sign)
}

export function sumMinor(values: Iterable<number>): number {
  let total = 0
  for (const v of values) total += v
  if (!Number.isSafeInteger(total)) throw new Error('Monetary total overflowed safe integer range')
  return total
}
