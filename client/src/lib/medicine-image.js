// Keep the API imagePath schema aligned with this supported asset grammar.
export function isMedicineImagePath(value) {
  return typeof value === 'string' && value.length<=255
    && /^\/images\/medicines\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(svg|png|webp|jpe?g)$/.test(value)
}
