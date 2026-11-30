// Keep the API imagePath schema aligned with this supported asset grammar.
export function isMedicineImagePath(value) {
  return typeof value === 'string' && value.length<=255
    && /^\/images\/medicines\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(svg|png|webp|jpe?g)$/.test(value)
}

// Keep stored fixture identities and insert-only seed matching stable.
export function medicineImageSource(path) {
  return /^\/images\/medicines\/demo-(?:0[1-9]|1[0-3])\.svg$/.test(path)
    ? path.replace('.svg', '-photo.webp') : path
}
