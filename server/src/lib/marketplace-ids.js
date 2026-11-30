export const MIN_POSTGRES_BIGINT_ID = 1n
export const MAX_POSTGRES_BIGINT_ID = 9_223_372_036_854_775_807n // 2^63 - 1

const positiveIntegerStringPattern = /^[1-9]\d{0,18}$/

export class MarketplaceIdentifierError extends RangeError {
  constructor(message) {
    super(message)
    this.name = 'MarketplaceIdentifierError'
  }
}

/**
 * Validates a positive PostgreSQL bigint identifier and normalizes it to a canonical decimal string.
 * Rejects unsafe JavaScript numbers (e.g. > Number.MAX_SAFE_INTEGER) rather than silently rounding them.
 */
export function parseBigintId(value) {
  let parsed

  if (typeof value === 'bigint') {
    parsed = value
  } else if (typeof value === 'number') {
    if (!Number.isInteger(value) || !Number.isSafeInteger(value) || value < 1) {
      throw new MarketplaceIdentifierError('Numeric identifier must be a positive safe integer')
    }
    parsed = BigInt(value)
  } else if (typeof value === 'string') {
    if (value.trim() !== value || !positiveIntegerStringPattern.test(value)) {
      throw new MarketplaceIdentifierError('String identifier must be a positive canonical integer without leading zeros or whitespace')
    }
    parsed = BigInt(value)
  } else {
    throw new MarketplaceIdentifierError('Identifier must be a positive canonical integer string, BigInt, or safe integer')
  }

  if (parsed < MIN_POSTGRES_BIGINT_ID || parsed > MAX_POSTGRES_BIGINT_ID) {
    throw new MarketplaceIdentifierError('Identifier is outside the positive PostgreSQL bigint range')
  }

  return parsed.toString()
}

export function tryParseBigintId(value) {
  try {
    return parseBigintId(value)
  } catch {
    return null
  }
}

export function sameBigintId(left, right) {
  const leftId = tryParseBigintId(left)
  const rightId = tryParseBigintId(right)
  return leftId !== null && leftId === rightId
}

// Preserve the legacy numeric response contract only where it is lossless.
// Authentication/session identifiers always use parseBigintId instead.
export function serializeLegacyBigintId(value) {
  const id = parseBigintId(value)
  return BigInt(id) <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(id) : id
}

/**
 * Compares two positive PostgreSQL bigint identifiers using exact BigInt ordering.
 */
export function compareBigintIds(left, right) {
  const leftId = BigInt(parseBigintId(left))
  const rightId = BigInt(parseBigintId(right))
  if (leftId < rightId) return -1
  if (leftId > rightId) return 1
  return 0
}

/**
 * Validates, deduplicates, and sorts positive PostgreSQL bigint identifiers in ascending numeric order.
 */
export function sortUniqueBigintIds(ids) {
  const unique = new Set()
  for (const id of ids) {
    unique.add(parseBigintId(id))
  }
  return [...unique].sort(compareBigintIds)
}
