import { NavLink } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'

export function MarketplaceNavigation({ inverse = false }) {
  const { status, currentUser } = useAuth()
  const { m } = useMarketplace()
  const { count } = useMarketplaceCart()
  if (status !== 'authenticated') return null
  return <div className={`flex shrink-0 items-center gap-2 text-sm font-semibold ${inverse ? 'text-white' : 'text-[#173960]'}`}>
    <NavLink className="rounded px-1 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700" to="/medicines">{m('medicines')}</NavLink>
    {currentUser?.role === 'admin' && <NavLink className="rounded px-1 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700" to="/admin/medicines">{m('inventory')}</NavLink>}
    {currentUser?.role === 'admin' && <NavLink className="rounded px-1 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700" to="/admin/medicine-orders">{m('adminOrders')}</NavLink>}
    {currentUser?.role === 'patient' && <><NavLink to="/cart" className="rounded-full border px-2 py-1 text-xs" aria-label={m('cartCount', { count })}>{m('cartCount', { count })}</NavLink><NavLink className="rounded px-1 py-2" to="/orders">{m('history')}</NavLink></>}
  </div>
}
