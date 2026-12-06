import { describe, expect, it } from 'vitest'
import { isIsoDate, toIsoDate } from '@shared/dates'
import { currentTaxYear, isDateInRange, listTaxYears, taxYearForDate, taxYearLabel, taxYearRange } from '@shared/taxYear'

describe('UK tax year boundaries', () => {
  it.each([
    ['2025-04-05', 2024],
    ['2025-04-06', 2025],
    ['2026-04-05', 2025],
    ['2026-04-06', 2026],
    ['2025-01-01', 2024],
    ['2025-12-31', 2025],
    ['2024-02-29', 2023],
    ['2025-03-31', 2024],
    ['2025-04-01', 2024]
  ])('%s falls in tax year starting %i', (date, year) => {
    expect(taxYearForDate(date)).toBe(year)
  })

  it('computes inclusive ranges', () => {
    expect(taxYearRange(2025)).toEqual({ start: '2025-04-06', end: '2026-04-05' })
    const r = taxYearRange(2024)
    expect(isDateInRange('2024-04-06', r)).toBe(true)
    expect(isDateInRange('2025-04-05', r)).toBe(true)
    expect(isDateInRange('2024-04-05', r)).toBe(false)
    expect(isDateInRange('2025-04-06', r)).toBe(false)
  })

  it('labels tax years', () => {
    expect(taxYearLabel(2025)).toBe('2025/26')
    expect(taxYearLabel(2099)).toBe('2099/00')
  })

  it('derives the current tax year from today', () => {
    expect(currentTaxYear('2026-12-06')).toBe(2026)
    expect(currentTaxYear('2027-04-05')).toBe(2026)
  })

  it('lists tax years newest first', () => {
    expect(listTaxYears(2022, 2025)).toEqual([2025, 2024, 2023, 2022])
  })
})

describe('ISO dates', () => {
  it('validates calendar dates including leap years', () => {
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2025-02-29')).toBe(false)
    expect(isIsoDate('2000-02-29')).toBe(true)
    expect(isIsoDate('1900-02-29')).toBe(false)
    expect(isIsoDate('2025-13-01')).toBe(false)
    expect(isIsoDate('2025-04-31')).toBe(false)
    expect(isIsoDate('25-04-01')).toBe(false)
    expect(isIsoDate(20250401)).toBe(false)
  })
  it('builds ISO dates', () => {
    expect(toIsoDate(2025, 4, 6)).toBe('2025-04-06')
    expect(() => toIsoDate(2025, 2, 30)).toThrow()
  })
})
