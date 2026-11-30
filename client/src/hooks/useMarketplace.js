import { useLanguage } from './useLanguage.js'
import { marketplaceText } from '../i18n/marketplace-messages.js'

export function useMarketplace() {
  const { language, locale } = useLanguage()
  return { language, locale, m: (key, values) => marketplaceText(language, key, values),
    medicineName: product => language === 'hi' ? product.nameHi || product.name : product.name }
}
