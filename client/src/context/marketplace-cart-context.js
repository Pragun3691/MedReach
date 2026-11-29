import { createContext } from 'react'

export const MarketplaceCartContext = createContext({ items: [], count: 0, storageAvailable: true,
  add: () => ({ ok: false, code: 'patientOnly' }), update: () => ({ ok: false }), remove: () => ({ ok: false }), clear: () => ({ ok: false }), consume: () => ({ ok: false }), snapshot: () => [] })
