import { type IsoDate, parseIsoDate, toIsoDate, todayIso } from './dates'

/**
 * UK tax years run from 6 April to 5 April inclusive. A tax year is identified
 * by the calendar year in which it starts: 2025 = 6 Apr 2025 – 5 Apr 2026 ("2025/26").
 */
export type TaxYear = number

export interface DateRange {
  /** Inclusive start date */
  start: IsoDate
  /** Inclusive end date */
  end: IsoDate
}

export function taxYearRange(taxYear: TaxYear): DateRange {
  return { start: toIsoDate(taxYear, 4, 6), end: toIsoDate(taxYear + 1, 4, 5) }
}

export function taxYearForDate(date: IsoDate): TaxYear {
  const { year, month, day } = parseIsoDate(date)
  return month < 4 || (month === 4 && day <= 5) ? year - 1 : year
}

export function currentTaxYear(today: IsoDate = todayIso()): TaxYear {
  return taxYearForDate(today)
}

/** "2025/26" */
export function taxYearLabel(taxYear: TaxYear): string {
  return `${taxYear}/${String((taxYear + 1) % 100).padStart(2, '0')}`
}

export function isDateInRange(date: IsoDate, range: DateRange): boolean {
  return date >= range.start && date <= range.end
}

/** Tax years from `from` to `to` inclusive, newest first. */
export function listTaxYears(from: TaxYear, to: TaxYear): TaxYear[] {
  const years: TaxYear[] = []
  for (let y = to; y >= from; y--) years.push(y)
  return years
}
