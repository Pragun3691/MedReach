import { useContext } from 'react'
import { MarketplaceCartContext } from '../context/marketplace-cart-context.js'

export const useMarketplaceCart = () => useContext(MarketplaceCartContext)
