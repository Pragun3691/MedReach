import { useState } from 'react'
import { GoogleSignInButton } from './GoogleSignInButton.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { getGoogleAuthConfig, linkGoogleAccount } from '../lib/api.js'
import { mapGoogleAuthError } from '../lib/googleAuthErrors.js'

export function GoogleLinkingSection({
  googleLinked,
  googleEmail,
  googleConfig,
  onConfigRefresh,
  onLinked,
  inputId = 'google-link-password',
}) {
  const { t } = useLanguage()
  const [linkPassword, setLinkPassword] = useState('')
  const [linkingGoogle, setLinkingGoogle] = useState(false)
  const [linkFeedback, setLinkFeedback] = useState(null)

  if (!googleLinked && !googleConfig?.enabled) {
    return null
  }

  return (
    <div className="mt-6 border-t border-[#EAE5DA] pt-5" data-testid="google-link-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-[#0F2747]">{t('googleAuth.linkHeading')}</h3>
        {googleLinked && (
          <span
            className="rounded-full bg-[#E4EFE9] px-3 py-1 text-xs font-semibold text-[#174E43]"
            data-testid="google-connected-badge"
          >
            {t('googleAuth.connectedBadge')}
          </span>
        )}
      </div>

      {linkFeedback && (
        <p
          className={`mt-2 text-xs font-medium ${linkFeedback.type === 'error' ? 'text-red-700' : 'text-[#174E43]'}`}
          role={linkFeedback.type === 'error' ? 'alert' : 'status'}
        >
          {linkFeedback.text}
        </p>
      )}

      {googleLinked ? (
        <p className="mt-2 text-xs text-[#43545F]">
          {t('googleAuth.connectedCopy')}
          {googleEmail ? ` (${googleEmail})` : ''}
        </p>
      ) : (
        <div className="mt-2 space-y-3">
          <p className="text-xs leading-relaxed text-[#43545F]">{t('googleAuth.linkCopy')}</p>
          <label className="block space-y-1.5" htmlFor={inputId}>
            <span className="text-xs font-semibold text-[#0F2747]">{t('googleAuth.currentPasswordLabel')}</span>
            <input
              autoComplete="current-password"
              className="w-full max-w-sm rounded-lg border border-[#D9D1C5] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none focus:ring-2 focus:ring-[#2C7A68]/20"
              disabled={linkingGoogle}
              id={inputId}
              onChange={event => {
                setLinkPassword(event.target.value)
                setLinkFeedback(null)
              }}
              placeholder={t('googleAuth.currentPasswordPlaceholder')}
              type="password"
              value={linkPassword}
            />
          </label>
          {linkPassword.trim().length > 0 ? (
            <div className="max-w-sm">
              <GoogleSignInButton
                config={googleConfig}
                disabled={linkingGoogle}
                onCredential={async credential => {
                  setLinkingGoogle(true)
                  setLinkFeedback(null)
                  try {
                    await linkGoogleAccount({ credential, currentPassword: linkPassword })
                    setLinkPassword('')
                    setLinkFeedback({ type: 'success', text: t('googleAuth.linkSuccess') })
                    onLinked?.()
                  } catch (error) {
                    setLinkFeedback({ type: 'error', text: mapGoogleAuthError(error, t) })
                    try {
                      const refreshed = await getGoogleAuthConfig?.()
                      if (refreshed?.enabled && refreshed?.clientId) onConfigRefresh?.(refreshed)
                    } catch {
                      // Ignore refresh failure.
                    }
                  } finally {
                    setLinkingGoogle(false)
                  }
                }}
                onError={message => setLinkFeedback({ type: 'error', text: message })}
                testId="google-link-container"
                text="continue_with"
              />
            </div>
          ) : (
            <p className="text-xs text-[#5B6B76]">{t('googleAuth.currentPasswordRequired')}</p>
          )}
        </div>
      )}
    </div>
  )
}
