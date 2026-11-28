import { describe, expect, it } from 'vitest'
import {
  MAX_POSTGRES_BIGINT_ID,
  MIN_POSTGRES_BIGINT_ID,
  MarketplaceIdentifierError,
  compareBigintIds,
  parseBigintId,
  sortUniqueBigintIds,
} from '../src/lib/marketplace-ids.js'
import {
  MAX_MONEY_PAISE,
  MarketplaceMoneyError,
  calculateLineTotalPaise,
  formatPaiseToMoney,
  parseMoneyToPaise,
  sumPaise,
} from '../src/lib/marketplace-money.js'

describe('marketplace money utilities', () => {
  it('converts canonical decimal strings to exact BigInt paise and back', () => {
    expect(parseMoneyToPaise('0')).toBe(0n)
    expect(parseMoneyToPaise('0.00')).toBe(0n)
    expect(parseMoneyToPaise('12.5')).toBe(1250n)
    expect(parseMoneyToPaise('12.75')).toBe(1275n)
    expect(parseMoneyToPaise('99999999.99')).toBe(MAX_MONEY_PAISE)

    expect(formatPaiseToMoney(0n)).toBe('0.00')
    expect(formatPaiseToMoney(1250n)).toBe('12.50')
    expect(formatPaiseToMoney(MAX_MONEY_PAISE)).toBe('99999999.99')
  })

  it('avoids binary floating-point rounding traps in line totals and sums', () => {
    const unitPrice = parseMoneyToPaise('19.99')
    const lineTotal = calculateLineTotalPaise(unitPrice, 3)
    expect(lineTotal).toBe(5997n)
    expect(formatPaiseToMoney(lineTotal)).toBe('59.97')

    const sum = sumPaise([parseMoneyToPaise('0.10'), parseMoneyToPaise('0.20')])
    expect(sum).toBe(30n)
    expect(formatPaiseToMoney(sum)).toBe('0.30')
  })

  it.each([
    12.5,
    0,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    null,
    undefined,
    '',
    ' 10.00',
    '10.00 ',
    '-1.00',
    'NaN',
    'Infinity',
    '-Infinity',
    '1e2',
    '12.345',
    '01.00',
    '100000000.00',
    '99999999.999',
  ])('rejects invalid or non-finite monetary input: %p', invalid => {
    expect(() => parseMoneyToPaise(invalid)).toThrow(MarketplaceMoneyError)
  })

  it('rejects out-of-range paise calculations and negative/non-integer quantities', () => {
    expect(() => formatPaiseToMoney(-1n)).toThrow(MarketplaceMoneyError)
    expect(() => formatPaiseToMoney(MAX_MONEY_PAISE + 1n)).toThrow(MarketplaceMoneyError)
    expect(() => formatPaiseToMoney(100)).toThrow(MarketplaceMoneyError)
    expect(() => calculateLineTotalPaise(100n, 0)).toThrow(MarketplaceMoneyError)
    expect(() => calculateLineTotalPaise(100n, 1.5)).toThrow(MarketplaceMoneyError)
    expect(() => calculateLineTotalPaise(MAX_MONEY_PAISE, 2)).toThrow(MarketplaceMoneyError)
    expect(() => sumPaise([MAX_MONEY_PAISE, 1n])).toThrow(MarketplaceMoneyError)
  })
})

describe('marketplace bigint identifier utilities', () => {
  it('accepts safe integers, bigints, and canonical strings across the PostgreSQL bigint range', () => {
    expect(parseBigintId(1)).toBe('1')
    expect(parseBigintId(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991')
    expect(parseBigintId('1')).toBe('1')
    expect(parseBigintId('9223372036854775807')).toBe('9223372036854775807')
    expect(parseBigintId(MIN_POSTGRES_BIGINT_ID)).toBe('1')
    expect(parseBigintId(MAX_POSTGRES_BIGINT_ID)).toBe('9223372036854775807')
  })

  it.each([
    0,
    -5,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    2 ** 53 + 2,
    '0',
    '01',
    '-1',
    ' 5',
    '5 ',
    '12.34',
    '9223372036854775808',
    0n,
    -1n,
    MAX_POSTGRES_BIGINT_ID + 1n,
    null,
    undefined,
  ])('rejects unsafe or out-of-range identifier: %p', invalid => {
    expect(() => parseBigintId(invalid)).toThrow(MarketplaceIdentifierError)
  })

  it('compares and sorts identifiers numerically via BigInt rather than lexicographically', () => {
    expect(compareBigintIds('2', '10')).toBe(-1)
    expect(compareBigintIds('9223372036854775807', '9007199254740991')).toBe(1)
    expect(sortUniqueBigintIds(['10', '2', '9223372036854775807', 2, '10'])).toEqual([
      '2',
      '10',
      '9223372036854775807',
    ])
  })
})
