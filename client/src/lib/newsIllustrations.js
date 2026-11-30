export const NEWS_ILLUSTRATION_THEMES = [
  'public-health',
  'infectious-diseases',
  'food-safety',
  'product-recalls',
  'medical-research',
  'general-healthcare',
]

const KEYWORD_RULES = [
  {
    theme: 'product-recalls',
    pattern: /\b(?:recall|recalled|undeclared|allergen|safety warning|misbranded|contamination|tamper)\b/i,
  },
  {
    theme: 'infectious-diseases',
    pattern: /\b(?:measles|influenza|flu|covid|virus|viral|outbreak|vaccine|vaccination|immunization|infection|mpox|dengue|respiratory|elimination)\b/i,
  },
  {
    theme: 'food-safety',
    pattern: /\b(?:food|salmonella|listeria|e\.?\s*coli|fudge|fish|meat|poultry|dairy|produce|kitchen|eating)\b/i,
  },
  {
    theme: 'medical-research',
    pattern: /\b(?:study|studies|research|report|survey|data|surveillance|mmwr|guidance|statistics|trends|mortality)\b/i,
  },
  {
    theme: 'general-healthcare',
    pattern: /\b(?:care|hospital|clinic|patient|prevention|screening|mental|heart|diabetes|wellness|emergency)\b/i,
  },
]

const PHOTO_KEYWORD_RULES = [
  {
    theme: 'food-safety',
    src: '/images/health-news/sandwiches.webp',
    pattern: /\b(?:sandwich|sandwiches|biscuit sandwich|breakfast biscuit|sausage biscuit|egg and cheese biscuit|hoagie|panini|wrap|sub)\b/i,
  },
  {
    theme: 'food-safety',
    src: '/images/health-news/biscuits.webp',
    pattern: /\b(?:biscuit|biscuits|cookie|cookies|cracker|crackers|shortbread|wafer|wafers)\b/i,
  },
  {
    theme: 'product-recalls',
    src: '/images/health-news/confectionery.webp',
    pattern: /\b(?:chocolate|candy|fudge|cocoa|truffles|sorbetto|sweet|confectionery)\b/i,
  },
  {
    theme: 'food-safety',
    src: '/images/health-news/seafood.webp',
    pattern: /\b(?:fish|seafood|herring|salmon|tuna|shrimp|shellfish|anchov|sprats|cod|tilapia|crab|lobster)\b/i,
  },
  {
    theme: 'food-safety',
    src: '/images/health-news/cheese.webp',
    pattern: /\b(?:cheese|cheddar|ricotta|mozzarella|brie|feta|gouda|queso|reques[oó]n)\b/i,
  },
  {
    theme: 'food-safety',
    src: '/images/health-news/dairy.webp',
    pattern: /\b(?:milk|dairy|yogurt|butter|cream|ice cream|infant formula|powdered.*formula)\b/i,
  },
  {
    theme: 'product-recalls',
    src: '/images/health-news/supplements.webp',
    pattern: /\b(?:supplement|supplements|capsule|capsules|vitamin|vitamins|tablet|tablets|ashwagandha|herbal)\b/i,
  },
  {
    theme: 'food-safety',
    src: '/images/health-news/bakery.webp',
    pattern: /\b(?:bread|loaf|rolls|bagel|muffin|bakery|pastry|cake|flour|soft-baked)\b/i,
  },
  {
    theme: 'food-safety',
    src: '/images/health-news/packaged-food.webp',
    pattern: /\b(?:packaged|canned|jar|jars|pantry|grocery|snack|chips|jerky|beans|tortelloni|salad kit|cinnamon|sprouts|lettuce|blueberries|jalape[nñ]os)\b/i,
  },
  {
    theme: 'infectious-diseases',
    src: '/images/health-news/vaccination.webp',
    pattern: /\b(?:measles|vaccine|vaccines|vaccination|immunization|booster)\b/i,
  },
  {
    theme: 'infectious-diseases',
    src: '/images/health-news/infectious-diseases.webp',
    altSrc: '/images/health-news/infectious-diseases-2.webp',
    pattern: /\b(?:outbreak|infection|infectious|virus|viral|flu|influenza|covid|mpox|dengue|ebola|rabies|hantavirus|cyclospora|cyclosporiasis|listeria|salmonella|e\.?\s*coli|botulism|bacteria|respiratory|elimination)\b/i,
  },
  {
    theme: 'medical-research',
    src: '/images/health-news/medical-research.webp',
    pattern: /\b(?:research|study|studies|laboratory|lab|surveillance|mmwr|survey|data|report|trends|mortality|cancer)\b/i,
  },
  {
    theme: 'general-healthcare',
    src: '/images/health-news/healthcare-professionals.webp',
    pattern: /\b(?:doctor|clinician|nurse|provider|healthcare professional|consultation|hospital|cosmetic procedures)\b/i,
  },
  {
    theme: 'product-recalls',
    src: '/images/health-news/food-safety.webp',
    pattern: /\b(?:recall|recalled|undeclared|allergen|safety warning|misbranded|contamination|food|meat|poultry)\b/i,
  },
]

function extractPrimarySubject(title) {
  if (typeof title !== 'string') return ''
  const trimmed = title.trim()
  const allergyInProduct = trimmed.match(/\bAllergy Alert\b.*\bon\s+Undeclared\b.*?\bin\s+(.+)$/i)
  if (allergyInProduct?.[1]) {
    return allergyInProduct[1].trim()
  }
  const splitIndex = trimmed.search(/\b(?:due to|because of|over possible|for potential|for possible)\b/i)
  return splitIndex > 0 ? trimmed.slice(0, splitIndex).trim() : trimmed
}

export function selectNewsIllustrationTheme({ category = '', title = '' } = {}) {
  const normalizedTitle = typeof title === 'string' ? title : ''
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(normalizedTitle)) {
      return rule.theme
    }
  }

  if (category === 'outbreaks-safety') return 'food-safety'
  if (category === 'public-health') return 'public-health'
  return 'general-healthcare'
}

export function selectNewsPhoto({ category = '', title = '' } = {}, variantIndex = 0) {
  const normalizedTitle = typeof title === 'string' ? title : ''
  const primarySubject = extractPrimarySubject(normalizedTitle)
  const candidates = primarySubject && primarySubject !== normalizedTitle
    ? [primarySubject, normalizedTitle]
    : [normalizedTitle]

  for (const text of candidates) {
    for (const rule of PHOTO_KEYWORD_RULES) {
      if (rule.pattern.test(text)) {
        const src = rule.altSrc && variantIndex % 2 === 1 ? rule.altSrc : rule.src
        return { src, theme: rule.theme }
      }
    }
  }

  if (category === 'outbreaks-safety') {
    return { src: '/images/health-news/food-safety.webp', theme: 'food-safety' }
  }
  if (category === 'public-health') {
    return {
      src: variantIndex % 2 === 1
        ? '/images/health-news/general-healthcare.webp'
        : '/images/health-news/public-health.webp',
      theme: 'public-health',
    }
  }
  return { src: '/images/health-news/general-healthcare.webp', theme: 'general-healthcare' }
}

export function formatConciseNewsHeadline(title, maxLength = 92) {
  const fullTitle = typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : ''
  if (!fullTitle || fullTitle.length <= maxLength) {
    return { displayTitle: fullTitle, isShortened: false, fullTitle }
  }

  let candidate = fullTitle
    .replace(/\bIssues a Voluntary Recall of\b/i, 'Recalls')
    .replace(/\bIssues Nationwide Recall of\b/i, 'Recalls')
    .replace(/\bAnnounces Recall of\b/i, 'Recalls')
    .replace(/\bIs Recalling\b/i, 'Recalls')
    .replace(/\bIssues Recall for\b/i, 'Recalls')
    .replace(/\bIssues Safety Warning Regarding\b/i, 'Safety Warning:')
    .replace(/\bIssues Public Health Alert for\b/i, 'Public Health Alert:')
    .replace(/\bIssues Allergy Alert on\b/i, 'Allergy Alert:')
    .replace(/\b(?:Because of|Due to) (?:Possible|Potential) Health Risk$/i, '(Health Risk)')
    .replace(/\bDue to (?:the Potential )?Undeclared ([^,;.]+?)(?: and .*)?$/i, '(Undeclared $1)')
    .replace(/,?\s*\b(?:Co\.?,?\s*LTD\.?|LLC|Inc\.?|Corp\.?)\b\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (candidate.length > maxLength) {
    const cutWindow = candidate.slice(0, maxLength - 1)
    const lastBreak = Math.max(cutWindow.lastIndexOf(' '), cutWindow.lastIndexOf(','))
    if (lastBreak >= 40) {
      candidate = `${cutWindow.slice(0, lastBreak).replace(/[,;:\s]+$/, '')}…`
    } else {
      return { displayTitle: fullTitle, isShortened: false, fullTitle }
    }
  }

  if (fullTitle.length - candidate.length < 10) {
    return { displayTitle: fullTitle, isShortened: false, fullTitle }
  }

  return {
    displayTitle: candidate,
    isShortened: candidate !== fullTitle,
    fullTitle,
  }
}

export function selectFeaturedNewsItems(items, { isUnfilteredFirstPage }) {
  if (!isUnfilteredFirstPage || !Array.isArray(items) || items.length < 2) {
    return {
      leadItem: null,
      supportingItems: [],
      remainingItems: Array.isArray(items) ? items : [],
    }
  }

  const leadIndex = items.findIndex(item => item.category === 'public-health')
  const resolvedLeadIndex = leadIndex >= 0 ? leadIndex : 0
  const leadItem = items[resolvedLeadIndex]

  const others = items.filter((_, idx) => idx !== resolvedLeadIndex)
  const supportingItems = others.slice(0, 3)
  const remainingItems = others.slice(3)

  return {
    leadItem,
    supportingItems,
    remainingItems,
  }
}
