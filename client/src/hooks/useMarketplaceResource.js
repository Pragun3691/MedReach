import { useEffect, useState } from 'react'
import { useAuth } from './useAuth.js'

export function useMarketplaceResource(loader) {
  const { status, currentUser } = useAuth()
  const identity = `${status}:${currentUser?.id}:${currentUser?.role}`
  const [version, setVersion] = useState(0)
  const [state, setState] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    let active = true
    loader(controller.signal).then(data => {
      if (active) setState({ loader, identity, version, data })
    }).catch(error => {
      if (active && error.name !== 'AbortError') setState({ loader, identity, version, error })
    })
    return () => { active = false; controller.abort() }
  }, [loader, identity, version])
  const fresh = state?.loader === loader && state?.identity === identity && state?.version === version
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, loading: !fresh, retry: () => setVersion(value => value + 1) }
}
