import { describe, expect, it } from 'vitest'
import {
  allocateProportionally,
  applyBasisPoints,
  formatMinor,
  minorToDecimalString,
  MoneyParseError,
  parseMoneyToMinor,
  sumMinor
} from '@shared/money'

describe('parseMoneyToMinor', () => {
  it.each([
    ['12.34', 1234],
    ['-12.34', -1234],
    ['£1,234.56', 123456],
    ['-£5.00', -500],
    ['(12.30)', -1230],
    ['12.30-', -1230],
    ['+5', 500],
    ['0.29', 29],
    ['.5', 50],
    ['7.', 700],
    ['  3.1 ', 310],
    ['1 000.00', 100000],
    ['0.005', 1],
    ['0.004', 0],
    ['-0.00', 0]
  ])('parses %j as %i', (input, expected) => {
    expect(parseMoneyToMinor(input)).toBe(expected)
  })

  it('parses numbers without floating point drift', () => {
    expect(parseMoneyToMinor(0.29)).toBe(29)
    expect(parseMoneyToMinor(1.1)).toBe(110)
    expect(parseMoneyToMinor(-19.99)).toBe(-1999)
    expect(parseMoneyToMinor(1234567.89)).toBe(123456789)
  })

  it('returns null for empty values', () => {
    expect(parseMoneyToMinor('')).toBeNull()
    expect(parseMoneyToMinor('   ')).toBeNull()
    expect(parseMoneyToMinor(null)).toBeNull()
    expect(parseMoneyToMinor(undefined)).toBeNull()
  })

  it.each(['abc', '1.2.3', '£', '--5', '12a', '.'])('rejects %j', (input) => {
    expect(() => parseMoneyToMinor(input)).toThrow(MoneyParseError)
  })

  it('rejects non-finite numbers', () => {
    expect(() => parseMoneyToMinor(Number.NaN)).toThrow(MoneyParseError)
    expect(() => parseMoneyToMinor(Infinity)).toThrow(MoneyParseError)
  })
})

describe('formatting', () => {
  it('formats GBP', () => {
    expect(formatMinor(123456)).toBe('£1,234.56')
    expect(formatMinor(-5)).toBe('-£0.05')
    expect(formatMinor(100, 'GBP', { showSymbol: false })).toBe('1.00')
  })
  it('produces exact decimal strings', () => {
    expect(minorToDecimalString(123456)).toBe('1234.56')
    expect(minorToDecimalString(-5)).toBe('-0.05')
    expect(minorToDecimalString(0)).toBe('0.00')
    expect(minorToDecimalString(900719925474099)).toBe('9007199254740.99')
  })
})

describe('applyBasisPoints', () => {
  it('applies allowable percentages with half-away-from-zero rounding', () => {
    expect(applyBasisPoints(10000, 10000)).toBe(10000)
    expect(applyBasisPoints(10000, 0)).toBe(0)
    expect(applyBasisPoints(999, 5000)).toBe(500) // 499.5 -> 500
    expect(applyBasisPoints(-999, 5000)).toBe(-500)
    expect(applyBasisPoints(3333, 3333)).toBe(1111) // 1110.89
  })
  it('requires integers', () => {
    expect(() => applyBasisPoints(1.5, 100)).toThrow()
  })
})

describe('allocateProportionally', () => {
  it('always sums exactly to the total', () => {
    const parts = allocateProportionally(1000, [1, 1, 1])
    expect(parts).toEqual([334, 333, 333])
    expect(sumMinor(parts)).toBe(1000)
  })
  it('handles negative totals', () => {
    const parts = allocateProportionally(-1001, [70, 30])
    expect(sumMinor(parts)).toBe(-1001)
    expect(parts).toEqual([-701, -300])
  })
  it('handles zero weights', () => {
    expect(allocateProportionally(500, [0, 1])).toEqual([0, 500])
    expect(() => allocateProportionally(500, [0, 0])).toThrow()
  })
  it('stays exact over many random splits', () => {
    for (let i = 0; i < 500; i++) {
      const total = Math.floor(Math.random() * 2_000_000) - 1_000_000
      const weights = Array.from({ length: 1 + Math.floor(Math.random() * 6) }, () => Math.floor(Math.random() * 100) + 1)
      expect(sumMinor(allocateProportionally(total, weights))).toBe(total)
    }
  })
})
