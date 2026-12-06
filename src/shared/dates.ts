/**
 * Calendar dates are represented as ISO "YYYY-MM-DD" strings throughout the app.
 * They have no time or timezone component, sort lexically, and avoid DST bugs.
 */

export type IsoDate = string

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth(year: number, month: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0
}

export function isValidYmd(year: number, month: number, day: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= 1900 &&
    year <= 2999 &&
    Number.isInteger(month) &&
    month >= 1 &&
    month <= 12 &&
    Number.isInteger(day) &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  )
}

export function toIsoDate(year: number, month: number, day: number): IsoDate {
  if (!isValidYmd(year, month, day)) throw new Error(`Invalid date ${year}-${month}-${day}`)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string') return false
  const m = ISO_RE.exec(value)
  return !!m && isValidYmd(Number(m[1]), Number(m[2]), Number(m[3]))
}

export function parseIsoDate(value: IsoDate): { year: number; month: number; day: number } {
  const m = ISO_RE.exec(value)
  if (!m || !isValidYmd(Number(m[1]), Number(m[2]), Number(m[3]))) throw new Error(`Invalid ISO date: ${value}`)
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
}

/** Today's date in the local timezone as an ISO date. */
export function todayIso(now: Date = new Date()): IsoDate {
  return toIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

/** "2025-04" for monthly grouping. */
export function monthKey(date: IsoDate): string {
  return date.slice(0, 7)
}
