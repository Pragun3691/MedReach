export function decimalPaise(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,7})\.\d{2}$/.test(value)) throw new RangeError('Invalid money')
  return BigInt(value.replace('.',''))
}
export function formatPaise(value) {
  if (value < 0n || value > 9999999999n) throw new RangeError('Money overflow')
  return `${value / 100n}.${String(value % 100n).padStart(2,'0')}`
}
