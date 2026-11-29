import { describe, expect, it } from 'vitest'
import { marketplaceMessages, marketplaceText } from './marketplace-messages.js'

describe('marketplace localization fallbacks', () => {
  it.each(['constructor', '__proto__', 'toString'])('renders the unsupported key %s without invoking inherited object properties', key => {
    expect(marketplaceText('en', key)).toBe(key)
    expect(marketplaceText('hi', key)).toBe(key)
  })
  it('retains English fallback, unknown-key fallback and safe text interpolation', () => {
    expect(marketplaceText('unsupported-language', 'adminOrders')).toBe('Medicine orders')
    expect(marketplaceText('en', 'unknown-marketplace-message')).toBe('unknown-marketplace-message')
    expect(marketplaceText('hi', 'cartCount', { count: 3 })).toBe('कार्ट: 3 इकाइयाँ')
    expect(marketplaceText('en', 'orderTitle', { id: '9007199254740993' })).toBe('Medicine order #9007199254740993')
  })
  it('provides equivalent English and Hindi marketplace control/error keys', () => {
    expect(Object.keys(marketplaceMessages.hi).sort()).toEqual(Object.keys(marketplaceMessages.en).sort())
  })
})
