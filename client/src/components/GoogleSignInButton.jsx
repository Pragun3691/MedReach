import { useEffect, useRef, useState } from 'react'
import { useLanguage } from '../hooks/useLanguage.js'

export function GoogleSignInButton({
  config,
  onCredential,
  onError,
  disabled = false,
  testId = 'google-signin-container',
  text = 'signin_with',
}) {
  const { t } = useLanguage()
  const wrapperRef = useRef(null)
  const containerRef = useRef(null)
  const onCredentialRef = useRef(onCredential)
  const onErrorRef = useRef(onError)
  const [buttonWidth, setButtonWidth] = useState(320)

  useEffect(() => {
    onCredentialRef.current = onCredential
    onErrorRef.current = onError
  }, [onCredential, onError])

  useEffect(() => {
    const el = wrapperRef.current
    if (!el || typeof ResizeObserver !== 'function') return undefined

    const updateWidth = () => {
      const available = Math.floor(el.clientWidth || 320)
      const clamped = Math.min(360, Math.max(220, available))
      setButtonWidth(prev => (prev === clamped ? prev : clamped))
    }

    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!config?.enabled || !config?.clientId || !containerRef.current || disabled) {
      return undefined
    }

    let cancelled = false

    function renderButton() {
      if (cancelled || !window.google?.accounts?.id || !containerRef.current) return
      window.google.accounts.id.initialize({
        client_id: config.clientId,
        nonce: config.nonce ?? undefined,
        callback: response => {
          if (cancelled) return
          if (!response?.credential) {
            onErrorRef.current?.(t('googleAuth.cancelled'))
            return
          }
          onCredentialRef.current?.(response.credential)
        },
      })
      containerRef.current.replaceChildren()
      window.google.accounts.id.renderButton(containerRef.current, {
        theme: 'outline',
        size: 'large',
        text,
        width: buttonWidth,
        logo_alignment: 'center',
      })
    }

    if (window.google?.accounts?.id) {
      renderButton()
      return () => { cancelled = true }
    }

    const existingScript = document.querySelector('script[src="https://accounts.google.com/gsi/client"]')
    if (existingScript) {
      existingScript.addEventListener('load', renderButton)
      return () => {
        cancelled = true
        existingScript.removeEventListener('load', renderButton)
      }
    }

    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.defer = true
    script.onload = renderButton
    script.onerror = () => {
      if (!cancelled) onErrorRef.current?.(t('googleAuth.unavailable'))
    }
    document.head.append(script)

    return () => {
      cancelled = true
    }
  }, [buttonWidth, config?.clientId, config?.enabled, config?.nonce, disabled, t, text])

  if (!config?.enabled || !config?.clientId) {
    return null
  }

  return (
    <div className="flex w-full justify-center overflow-hidden" ref={wrapperRef}>
      <div
        className={`inline-flex justify-center ${disabled ? 'pointer-events-none opacity-60' : ''}`}
        data-testid={testId}
        ref={containerRef}
      />
    </div>
  )
}
