import { createContext } from 'react'

export const MarketplaceCartContext = createContext({ items: [], automatic: {}, count: 0, storageAvailable: true,
  syncFeedback:null, dismissSyncFeedback:()=>{}, setSyncFeedback:()=>{}, synchronize:()=>({ok:false}), flush:async()=>{},
  add: () => ({ ok: false, code: 'patientOnly' }), update: () => ({ ok: false }), remove: () => ({ ok: false }), clear: () => ({ ok: false }), consume: () => ({ ok: false }), snapshot: () => [] })
