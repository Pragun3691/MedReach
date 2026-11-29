import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'

export function MarketplaceNavigation({ inverse = false, workspace = false }) {
  const { status, currentUser } = useAuth()
  const { m } = useMarketplace()
  const { count } = useMarketplaceCart()
  const { pathname } = useLocation()
  if (status !== 'authenticated') return null
  const section = pathname.startsWith('/admin/medicine-orders') ? '/admin/medicine-orders' : pathname.startsWith('/admin/medicines') ? '/admin/medicines' : pathname.startsWith('/orders') ? '/orders' : ['/cart','/checkout'].includes(pathname) ? '/cart' : '/medicines'
  if (!workspace) return <Link className={`rounded px-2 py-2 text-sm font-semibold focus-visible:ring-2 ${inverse ? 'text-white' : 'text-[#173960]'}`} to="/medicines" aria-current={/^\/(medicines|cart|checkout|orders|admin\/medicine)/.test(pathname) ? 'page' : undefined}>{m('medicines')}</Link>
  const entries = [['/medicines','browseMedicines']]
  if (currentUser?.role === 'patient') entries.push(['/cart','cart'],['/orders','history'])
  if (currentUser?.role === 'admin') entries.push(['/admin/medicines','inventory'],['/admin/medicine-orders','adminOrders'],['/admin/doctor-verifications','verificationNavigation'])
  return <nav className="marketplace-tabs" aria-label={m('workspace')}>
    {entries.map(([path,label]) => <Link key={path} to={path} aria-current={section === path ? 'page' : undefined}>
      {m(label)}{path === '/cart' && <span className="marketplace-count" aria-label={m('cartCount',{count})}>{count}</span>}
    </Link>)}
  </nav>
}
