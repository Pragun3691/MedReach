import { useMemo, useState } from 'react'
import { useLanguage } from '../hooks/useLanguage.js'
import { inputClassName } from './FormField.jsx'

function pad2(value) {
  return String(value).padStart(2, '0')
}

function parseIsoParts(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { day: '', month: '', year: '' }
  }
  const [year, month, day] = value.split('-')
  return {
    year,
    month: String(Number(month)),
    day: String(Number(day)),
  }
}

export function DateOfBirthField({
  id,
  label,
  value = '',
  onChange,
  onBlur,
  onStateChange,
  error,
  hint,
  disabled = false,
  required = false,
}) {
  const { locale, t } = useLanguage()
  const [parts, setParts] = useState(() => parseIsoParts(value))
  const [syncedValue, setSyncedValue] = useState(value)

  if (value !== syncedValue) {
    setSyncedValue(value)
    const hasPartial = !value && (parts.year || parts.month || parts.day)
    if (!hasPartial) {
      setParts(parseIsoParts(value))
    }
  }

  const currentYear = new Date().getUTCFullYear()
  const years = useMemo(() => {
    const list = []
    for (let y = currentYear; y >= 1900; y -= 1) list.push(String(y))
    return list
  }, [currentYear])

  const months = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' })
    return Array.from({ length: 12 }, (_, index) => ({
      value: String(index + 1),
      label: formatter.format(new Date(Date.UTC(2024, index, 1))),
    }))
  }, [locale])

  const days = useMemo(
    () => Array.from({ length: 31 }, (_, index) => String(index + 1)),
    [],
  )

  function handlePartChange(fieldKey, nextVal) {
    const nextParts = { ...parts, [fieldKey]: nextVal }

    setParts(nextParts)

    const filledCount = [nextParts.day, nextParts.month, nextParts.year].filter(Boolean).length
    const complete = filledCount === 3
    const incomplete = filledCount > 0 && filledCount < 3

    onStateChange?.({ complete, incomplete })
    if (complete) {
      const nextIso = `${nextParts.year}-${pad2(nextParts.month)}-${pad2(nextParts.day)}`
      setSyncedValue(nextIso)
      onChange?.(nextIso, { complete: true, incomplete: false })
    } else {
      setSyncedValue('')
      onChange?.('', { complete: false, incomplete })
    }
  }

  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  const selectClass = `${inputClassName} min-h-11 bg-white px-2.5 text-sm`

  return (
    <fieldset
      aria-describedby={describedBy}
      aria-invalid={Boolean(error)}
      className="min-w-0"
      id={id}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          onBlur?.()
        }
      }}
    >
      <legend className="mb-2 block text-sm font-semibold text-[#0F2747]">
        {label}
        {required && <span aria-hidden="true" className="ml-0.5 text-[#9E2A2B]">*</span>}
      </legend>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="sr-only" htmlFor={`${id}-day`}>{t('accountProfile.dobDay')}</label>
          <select
            aria-label={t('accountProfile.dobDay')}
            className={selectClass}
            disabled={disabled}
            id={`${id}-day`}
            onChange={event => handlePartChange('day', event.target.value)}
            value={parts.day}
          >
            <option value="">{t('accountProfile.dobDay')}</option>
            {days.map(day => (
              <option key={day} value={day}>{day}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="sr-only" htmlFor={`${id}-month`}>{t('accountProfile.dobMonth')}</label>
          <select
            aria-label={t('accountProfile.dobMonth')}
            className={selectClass}
            disabled={disabled}
            id={`${id}-month`}
            onChange={event => handlePartChange('month', event.target.value)}
            value={parts.month}
          >
            <option value="">{t('accountProfile.dobMonth')}</option>
            {months.map(month => (
              <option key={month.value} value={month.value}>{month.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="sr-only" htmlFor={`${id}-year`}>{t('accountProfile.dobYear')}</label>
          <select
            aria-label={t('accountProfile.dobYear')}
            className={selectClass}
            disabled={disabled}
            id={`${id}-year`}
            onChange={event => handlePartChange('year', event.target.value)}
            value={parts.year}
          >
            <option value="">{t('accountProfile.dobYear')}</option>
            {years.map(year => (
              <option key={year} value={year}>{year}</option>
            ))}
          </select>
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {hint && !error && <p className="mt-1.5 text-xs leading-5 text-slate-500" id={`${id}-hint`}>{hint}</p>}
        {error && <p className="form-field-error" id={`${id}-error`}><span aria-hidden="true">!</span>{error}</p>}
      </div>
    </fieldset>
  )
}
