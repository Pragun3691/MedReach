import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getCurrentUser, login as loginRequest, logout as logoutRequest } from '../lib/api.js'
import { AuthContext } from './auth-context.js'

export function AuthProvider({ children }) {
  const generation = useRef(0)
  const active = useRef(true)
  const changingSession = useRef(false)
  const [authState, setAuthState] = useState({
    status: 'loading',
    currentUser: null,
    sessionError: null,
  })

  const refresh = useCallback(async () => {
    const request = ++generation.current
    try {
      const { user } = await getCurrentUser()
      if (active.current && request === generation.current) setAuthState({ status: 'authenticated', currentUser: user, sessionError: null })
      return user
    } catch (error) {
      if (!active.current || request !== generation.current) return null
      if (error.status === 401 || error.status === 403) {
        setAuthState({ status: 'anonymous', currentUser: null, sessionError: null })
        return null
      }

      setAuthState({ status: 'anonymous', currentUser: null, sessionError: error })
      return null
    }
  }, [])

  useEffect(() => {
    active.current = true
    // This effect synchronizes with the external cookie-backed session.
    // oxlint-disable-next-line react/set-state-in-effect
    void refresh()
    const resume = () => {
      if (!changingSession.current && document.visibilityState !== 'hidden') void refresh()
    }
    const changed = event => {
      if (event.type === 'storage' && event.key !== 'medreach.auth.changed' && event.key !== null) return
      // Clear account-scoped UI before fetching the identity for the shared cookie.
      setAuthState({ status: 'loading', currentUser: null, sessionError: null })
      void refresh()
    }
    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('storage', changed)
    window.addEventListener('medreach:session-invalid', changed)
    return () => {
      active.current = false
      // Scalar request counter, not a DOM ref: invalidate every pending response.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      generation.current++
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('storage', changed)
      window.removeEventListener('medreach:session-invalid', changed)
    }
  }, [refresh])

  function broadcastChange() {
    // No identity, token or credential is written to cross-tab notifications.
    try { window.localStorage.setItem('medreach.auth.changed', crypto.randomUUID()) } catch { /* Focus/visibility refresh remains available. */ }
  }

  const login = useCallback(async credentials => {
    const request = ++generation.current
    changingSession.current = true
    try {
      const { user } = await loginRequest(credentials)
      if (active.current && request === generation.current) setAuthState({ status: 'authenticated', currentUser: user, sessionError: null })
      broadcastChange()
      return user
    } finally { changingSession.current = false }
  }, [])

  const logout = useCallback(async () => {
    const request = ++generation.current
    changingSession.current = true
    try {
      await logoutRequest()
    } catch (error) {
      if (error.status !== 401 && error.status !== 403) throw error
    } finally {
      changingSession.current = false
    }

    if (active.current && request === generation.current) setAuthState({ status: 'anonymous', currentUser: null, sessionError: null })
    broadcastChange()
  }, [])

  const value = useMemo(() => ({
    ...authState,
    login,
    logout,
    refresh,
  }), [authState, login, logout, refresh])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
