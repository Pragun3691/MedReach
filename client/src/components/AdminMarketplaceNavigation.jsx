import { NavLink } from 'react-router-dom'
import { useMarketplace } from '../hooks/useMarketplace.js'

export function AdminMarketplaceNavigation() {
  const { m } = useMarketplace()
  return <nav className="my-5 flex flex-wrap gap-4" aria-label={m('adminMarketplaceNavigation')}>
    {[['/admin/doctor-verifications', 'verificationNavigation'], ['/admin/medicines', 'inventory'], ['/admin/medicine-orders', 'adminOrders'], ['/medicines', 'medicines']].map(([path, label]) => <NavLink key={path} to={path} className="rounded py-2 underline focus-visible:ring-2 focus-visible:ring-emerald-700">{m(label)}</NavLink>)}
  </nav>
}
