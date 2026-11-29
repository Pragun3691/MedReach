export const MAX_MONEY_PAISE = 9_999_999_999n // 99999999.99 (PostgreSQL numeric(10,2) max)

const decimalMoneyPattern = /^(0|[1-9]\d{0,7})(?:\.(\d{1,2}))?$/

export class MarketplaceMoneyError extends RangeError {
  constructor(message) {
    super(message)
    this.name = 'MarketplaceMoneyError'
  }
}

/**
 * Parses a non-negative canonical decimal money string (up to 2 decimals) into exact BigInt paise.
 * Rejects numbers, NaN, Infinity, negative strings, scientific notation, and out-of-range values.
 */
export function parseMoneyToPaise(value) {
  if (typeof value !== 'string') {
    throw new MarketplaceMoneyError('Monetary value must be a decimal string')
  }

  const trimmed = value.trim()
  if (trimmed !== value) {
    throw new MarketplaceMoneyError('Monetary value must not contain leading or trailing whitespace')
  }

  const match = decimalMoneyPattern.exec(value)
  if (!match) {
    throw new MarketplaceMoneyError('Monetary value must be a finite non-negative decimal with up to two fractional digits')
  }

  const [, wholePart, fractionPart = ''] = match
  const paddedFraction = fractionPart.padEnd(2, '0')
  const paise = BigInt(wholePart) * 100n + BigInt(paddedFraction)

  if (paise > MAX_MONEY_PAISE) {
    throw new MarketplaceMoneyError('Monetary value exceeds PostgreSQL numeric(10,2) range')
  }

  return paise
}

/**
 * Formats an exact BigInt paise amount as a canonical two-decimal money string (e.g. "125.50").
 */
export function formatPaiseToMoney(paise) {
  if (typeof paise !== 'bigint') {
    throw new MarketplaceMoneyError('Paise amount must be a BigInt')
  }
  if (paise < 0n || paise > MAX_MONEY_PAISE) {
    throw new MarketplaceMoneyError('Paise amount is outside PostgreSQL numeric(10,2) range')
  }

  const whole = paise / 100n
  const fractional = (paise % 100n).toString().padStart(2, '0')
  return `${whole.toString()}.${fractional}`
}

/**
 * Multiplies an exact BigInt unit price in paise by a positive integer quantity.
 */
export function calculateLineTotalPaise(unitPricePaise, quantity) {
  if (typeof unitPricePaise !== 'bigint' || unitPricePaise < 0n || unitPricePaise > MAX_MONEY_PAISE) {
    throw new MarketplaceMoneyError('Unit price must be a valid non-negative BigInt paise amount')
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new MarketplaceMoneyError('Quantity must be a positive safe integer')
  }

  const total = unitPricePaise * BigInt(quantity)
  if (total > MAX_MONEY_PAISE) {
    throw new MarketplaceMoneyError('Line total exceeds PostgreSQL numeric(10,2) range')
  }

  return total
}

/**
 * Sums an iterable of exact BigInt paise amounts within the PostgreSQL numeric(10,2) limit.
 */
export function sumPaise(amounts) {
  let total = 0n

  for (const amount of amounts) {
    if (typeof amount !== 'bigint' || amount < 0n || amount > MAX_MONEY_PAISE) {
      throw new MarketplaceMoneyError('Each monetary amount must be a valid non-negative BigInt paise amount')
    }
    total += amount
    if (total > MAX_MONEY_PAISE) {
      throw new MarketplaceMoneyError('Total amount exceeds PostgreSQL numeric(10,2) range')
    }
  }

  return total
}
