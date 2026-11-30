import { useState } from 'react'

const THEME_STYLES = {
  'public-health': {
    bg: '#eef4f7',
    primary: '#0f2747',
    accent: '#2c7a68',
    soft: '#d7e8e3',
  },
  'infectious-diseases': {
    bg: '#f0f5f3',
    primary: '#163a5f',
    accent: '#2c7a68',
    soft: '#dcebe6',
  },
  'food-safety': {
    bg: '#f4f6ef',
    primary: '#1f4e3d',
    accent: '#3a826c',
    soft: '#dfece2',
  },
  'product-recalls': {
    bg: '#faf3ed',
    primary: '#0f2747',
    accent: '#b45309',
    soft: '#f5e2cf',
  },
  'medical-research': {
    bg: '#eff3f8',
    primary: '#0f2747',
    accent: '#2563eb',
    soft: '#dbe7f6',
  },
  'general-healthcare': {
    bg: '#f2f6f5',
    primary: '#0f2747',
    accent: '#2c7a68',
    soft: '#d9eae5',
  },
}

function renderMotif(theme, { primary, accent, soft }) {
  switch (theme) {
    case 'product-recalls':
      return (
        <>
          <circle cx="150" cy="100" r="64" fill={soft} />
          <path
            d="M150 52 L198 134 H102 Z"
            fill="#ffffff"
            stroke={primary}
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
          <path d="M150 82 V106" stroke={accent} strokeWidth="5.5" strokeLinecap="round" />
          <circle cx="150" cy="119" r="3.5" fill={accent} />
        </>
      )
    case 'infectious-diseases':
      return (
        <>
          <circle cx="150" cy="100" r="64" fill={soft} />
          <circle cx="150" cy="100" r="34" fill="#ffffff" stroke={primary} strokeWidth="4" />
          <circle cx="150" cy="100" r="14" fill={accent} fillOpacity="0.25" stroke={accent} strokeWidth="3" />
          <path
            d="M150 54 V66 M150 134 V146 M104 100 H116 M184 100 H196 M117 67 L126 76 M174 124 L183 133 M183 67 L174 76 M126 124 L117 133"
            stroke={primary}
            strokeWidth="4"
            strokeLinecap="round"
          />
        </>
      )
    case 'food-safety':
      return (
        <>
          <circle cx="150" cy="100" r="64" fill={soft} />
          <path
            d="M102 104 H198 C196 131 176 148 150 148 C124 148 104 131 102 104 Z"
            fill="#ffffff"
            stroke={primary}
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
          <path
            d="M150 56 C168 56 180 69 180 86 C163 88 150 75 150 56 Z"
            fill={accent}
            fillOpacity="0.85"
          />
          <path d="M132 124 L145 135 L170 112" fill="none" stroke={accent} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )
    case 'medical-research':
      return (
        <>
          <circle cx="150" cy="100" r="64" fill={soft} />
          <path
            d="M136 56 H164 M142 56 V84 L114 134 C111 140 115 146 122 146 H178 C185 146 189 140 186 134 L158 84 V56"
            fill="#ffffff"
            stroke={primary}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M124 122 H176" stroke={accent} strokeWidth="4" strokeLinecap="round" />
          <circle cx="140" cy="133" r="4" fill={accent} />
          <circle cx="160" cy="130" r="3" fill={primary} />
        </>
      )
    case 'general-healthcare':
      return (
        <>
          <circle cx="150" cy="100" r="64" fill={soft} />
          <rect x="100" y="64" width="100" height="72" rx="12" fill="#ffffff" stroke={primary} strokeWidth="4.5" />
          <path
            d="M114 102 H132 L141 82 L152 120 L162 94 L169 102 H186"
            fill="none"
            stroke={accent}
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )
    case 'public-health':
    default:
      return (
        <>
          <circle cx="150" cy="100" r="64" fill={soft} />
          <path
            d="M150 52 L192 68 V100 C192 125 174 142 150 152 C126 142 108 125 108 100 V68 Z"
            fill="#ffffff"
            stroke={primary}
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
          <path d="M150 82 V118 M132 100 H168" stroke={accent} strokeWidth="6" strokeLinecap="round" />
        </>
      )
  }
}

function PhotoWithFallback({ alt, className, lazy, onError, src }) {
  return (
    <img
      alt={alt}
      className={className}
      decoding="async"
      loading={lazy ? 'lazy' : 'eager'}
      onError={onError}
      src={src}
    />
  )
}

export function MedicalNewsIllustration({
  alt = '',
  className = '',
  lazy = true,
  src = null,
  theme = 'public-health',
}) {
  const [failedSrc, setFailedSrc] = useState(null)
  const showPhoto = Boolean(src) && failedSrc !== src

  if (showPhoto) {
    return (
      <PhotoWithFallback
        alt={alt}
        className={className}
        key={src}
        lazy={lazy}
        onError={() => setFailedSrc(src)}
        src={src}
      />
    )
  }

  const palette = THEME_STYLES[theme] ?? THEME_STYLES['public-health']

  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 300 200"
    >
      <rect width="300" height="200" fill={palette.bg} />
      <circle cx="38" cy="34" r="32" fill="#ffffff" fillOpacity="0.6" />
      <circle cx="264" cy="170" r="40" fill="#ffffff" fillOpacity="0.6" />
      {renderMotif(theme, palette)}
    </svg>
  )
}

export function NewsroomHeroIllustration({ className = '' }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 280 180"
    >
      <rect x="16" y="16" width="248" height="148" rx="14" fill="#f8f6f1" stroke="#d9d1c5" strokeWidth="1.5" />
      <rect x="34" y="34" width="116" height="72" rx="8" fill="#e4efe9" />
      <path d="M56 70 H76 L85 52 L96 88 L106 64 L113 70 H130" stroke="#2c7a68" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="166" y="36" width="80" height="10" rx="5" fill="#0f2747" fillOpacity="0.85" />
      <rect x="166" y="56" width="64" height="8" rx="4" fill="#0f2747" fillOpacity="0.25" />
      <rect x="166" y="72" width="72" height="8" rx="4" fill="#0f2747" fillOpacity="0.25" />
      <rect x="166" y="88" width="52" height="8" rx="4" fill="#2c7a68" fillOpacity="0.45" />
      <line x1="34" y1="122" x2="246" y2="122" stroke="#d9d1c5" strokeWidth="1.5" />
      <rect x="34" y="134" width="62" height="12" rx="6" fill="#0f2747" fillOpacity="0.16" />
      <rect x="108" y="134" width="62" height="12" rx="6" fill="#2c7a68" fillOpacity="0.22" />
      <rect x="182" y="134" width="64" height="12" rx="6" fill="#0f2747" fillOpacity="0.12" />
    </svg>
  )
}
