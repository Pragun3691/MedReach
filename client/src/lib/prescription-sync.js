import { isMarketplaceId, validCartItems } from './marketplace-cart.js'
import { groupPrescriptionMedicines } from './prescription-cart.js'

export const MAX_PROCESSED_PRESCRIPTIONS = 5000
const markerValid = value => typeof value === 'string' && value.split(':').length === 2 && value.split(':').every(isMarketplaceId)
const quantityString = value => typeof value === 'string' && /^\d{1,30}$/.test(value)
export function readCartEnvelope(raw) {
  const empty = { version: 1, items: [], processed: [], automatic: {}, autoBlocked: false, settledCheckouts: [] }
  if (raw === null) return empty
  try {
    if (raw.length > 1_000_000) return { ...empty, version:2, autoBlocked:true }
    const value = JSON.parse(raw)
    if (validCartItems(value)) return { ...empty, items:value }
    const items = validCartItems(value?.items) ? value.items : []
    const blocked = () => ({ ...empty, version:2, items, autoBlocked:true })
    if (value?.version !== 2 || !validCartItems(value.items) || !Array.isArray(value.processed)
      || value.processed.length > MAX_PROCESSED_PRESCRIPTIONS || !value.processed.every(markerValid)
      || new Set(value.processed).size !== value.processed.length || !value.automatic || typeof value.automatic !== 'object' || Array.isArray(value.automatic)
      || (value.autoBlocked !== undefined && typeof value.autoBlocked !== 'boolean')) return blocked()
    const settled = value.settledCheckouts ?? []
    if (!Array.isArray(settled) || settled.length > 1000 || !settled.every(key => typeof key === 'string' && key.length >= 16 && key.length <= 100) || new Set(settled).size !== settled.length) return blocked()
    for (const [id,count] of Object.entries(value.automatic)) {
      if (!isMarketplaceId(id) || !Number.isInteger(count) || count < 1 || count > (items.find(item=>item.medicineId===id)?.quantity ?? 0)) return blocked()
    }
    return { version:2, items, processed:value.processed, automatic:value.automatic, autoBlocked:Boolean(value.autoBlocked), settledCheckouts:settled }
  } catch { return { ...empty, version:2, autoBlocked:true } }
}
export function serializeCartEnvelope(state) {
  return JSON.stringify(state.version===2 ? {version:2,items:state.items,processed:state.processed,automatic:state.automatic,autoBlocked:state.autoBlocked,...(state.settledCheckouts?.length ? {settledCheckouts:state.settledCheckouts} : {})} : state.items)
}
export function sourceAfterMutation(state, items, operation) {
  const automatic={}
  for(const item of items){
    const previous=state.items.find(value=>value.medicineId===item.medicineId)?.quantity ?? 0
    // Ordinary edits remove manual units first; purchases consume automatic units first.
    const count=operation==='consume' ? Math.max(0,(state.automatic[item.medicineId]??0)-Math.max(0,previous-item.quantity)) : Math.min(state.automatic[item.medicineId]??0,item.quantity)
    if(count)automatic[item.medicineId]=count
  }
  return automatic
}
export function validSyncCandidate(row) {
  return row && ['consultationId','appointmentId','prescriptionItemId','medicineId'].every(key=>isMarketplaceId(row[key]))
    && Number.isInteger(row.authorizedQuantity) && row.authorizedQuantity>=1 && row.authorizedQuantity<=1000
    && typeof row.available==='boolean' && Number.isInteger(row.stockQuantity) && row.stockQuantity>=0
    && [true,false,null].includes(row.requiresPrescription) && quantityString(row.remainingQuantity)
    && (row.aggregateRemainingQuantity===null || quantityString(row.aggregateRemainingQuantity))
    && Number.isFinite(Date.parse(row.completedAt)) && Number.isFinite(Date.parse(row.expiresAt))
}
export function mergePrescriptionSync(state, candidates, now) {
  if(state.autoBlocked)return {ok:false,code:'syncMetadataBlocked'}
  if(!Number.isFinite(now))return {ok:false,code:'syncFailed'}
  if(!Array.isArray(candidates)||!candidates.every(validSyncCandidate))return {ok:false,code:'syncFailed'}
  const processed=new Set(state.processed), seen=new Set(), fresh=[]
  for(const row of candidates){const key=`${row.consultationId}:${row.prescriptionItemId}`;if(Date.parse(row.completedAt)>now)continue;if(!processed.has(key)&&!seen.has(row.prescriptionItemId)){seen.add(row.prescriptionItemId);fresh.push(row)}}
  if(processed.size+fresh.length>MAX_PROCESSED_PRESCRIPTIONS)return {ok:false,code:'syncMetadataBlocked'}
  const items=state.items.map(item=>({...item})),automatic={...state.automatic}
  let addedProducts=0, addedUnits=0, skipped=0
  const groups=groupPrescriptionMedicines(fresh.map(row=>({...row,id:row.prescriptionItemId})))
  for(const group of groups){
    const rows=fresh.filter(row=>row.medicineId===group.medicineId)
    const usable=rows.filter(row=>row.available && Date.parse(row.completedAt)<=now && Date.parse(row.expiresAt)>now)
    const existing=items.find(item=>item.medicineId===group.medicineId),quantity=existing?.quantity??0
    let prescribed=0n
    for(const row of usable)prescribed+=row.requiresPrescription ? (BigInt(row.remainingQuantity)<BigInt(row.authorizedQuantity)?BigInt(row.remainingQuantity):BigInt(row.authorizedQuantity)) : BigInt(row.authorizedQuantity)
    let maximum=Math.min(1000, (automatic[group.medicineId]??0)+Number(prescribed>1000n?1000n:prescribed),...rows.map(row=>row.stockQuantity))
    if(rows.some(row=>!row.available || row.requiresPrescription===null))maximum=0
    for(const row of rows.filter(row=>row.requiresPrescription)){
      const aggregate=BigInt(row.aggregateRemainingQuantity??'0');maximum=Math.min(maximum,Number(aggregate>1000n?1000n:aggregate))
    }
    const addition=(!existing&&items.length>=50)?0:Math.max(0,maximum-quantity)
    if(addition){if(existing)existing.quantity+=addition;else items.push({medicineId:group.medicineId,quantity:addition});automatic[group.medicineId]=(automatic[group.medicineId]??0)+addition;addedProducts++;addedUnits+=addition}
    if(addition<Number(prescribed)||usable.length<rows.length||!prescribed)skipped++
  }
  for(const row of fresh)processed.add(`${row.consultationId}:${row.prescriptionItemId}`)
  return {ok:true, state:{version:2,items,automatic,processed:[...processed],autoBlocked:false,settledCheckouts:state.settledCheckouts??[]},addedProducts,addedUnits,skipped,newPrescriptions:fresh.length}
}
