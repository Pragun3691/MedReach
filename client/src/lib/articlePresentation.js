export const CATEGORY_VISUALS = {
  'general-health': {
    bgClass: 'bg-[#e6efe9]',
    accentClass: 'text-[#1c5c4e]',
  },
  'nutrition-fitness': {
    bgClass: 'bg-[#efe9dd]',
    accentClass: 'text-[#6c4f1d]',
  },
  diabetes: {
    bgClass: 'bg-[#e8edf5]',
    accentClass: 'text-[#173960]',
  },
  'heart-health': {
    bgClass: 'bg-[#f4e7e7]',
    accentClass: 'text-[#7c2d2d]',
  },
  'mental-health': {
    bgClass: 'bg-[#ebe8f3]',
    accentClass: 'text-[#43336e]',
  },
  'womens-health': {
    bgClass: 'bg-[#f3e9ef]',
    accentClass: 'text-[#6b2d52]',
  },
  'child-health': {
    bgClass: 'bg-[#e5f0f3]',
    accentClass: 'text-[#1d5466]',
  },
  'skin-hair': {
    bgClass: 'bg-[#f2ece4]',
    accentClass: 'text-[#5e462d]',
  },
  'preventive-care': {
    bgClass: 'bg-[#e7f0ea]',
    accentClass: 'text-[#21593f]',
  },
  other: {
    bgClass: 'bg-[#eceae4]',
    accentClass: 'text-[#3f4a56]',
  },
}

export function getCategoryVisual(slug) {
  return CATEGORY_VISUALS[slug ?? 'other'] ?? CATEGORY_VISUALS.other
}

export function formatArticleIstDate(value, interfaceLanguage) {
  if (!value) return null
  const locale = interfaceLanguage === 'hi' ? 'hi-IN' : 'en-IN'
  return new Date(value).toLocaleDateString(locale, {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function formatCoverBytes(sizeBytes) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return null
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
}
