import { useMemo } from 'react'
import { INDIAN_STATES_AND_DISTRICTS } from '../data/indianLocations.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { getDistrictsForState } from '../lib/indianLocation.js'
import { FormField, inputClassName } from './FormField.jsx'

export function IndianLocationFields({
  idPrefix,
  stateValue = '',
  districtValue = '',
  cityValue = '',
  districtLabel,
  cityLabel,
  districtError,
  cityError,
  onChange,
  onDistrictBlur,
  onCityBlur,
  disabled = false,
}) {
  const { t } = useLanguage()
  const districts = useMemo(() => getDistrictsForState(stateValue), [stateValue])
  const districtListId = `${idPrefix}-district-options`

  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <FormField
        hint={t('accountProfile.stateHint')}
        id={`${idPrefix}-state`}
        label={t('accountProfile.stateUt')}
      >
        <select
          className={inputClassName}
          disabled={disabled}
          id={`${idPrefix}-state`}
          onChange={event => {
            const nextState = event.target.value
            onChange({ state: nextState, district: '', city: '' })
          }}
          value={stateValue}
        >
          <option value="">{t('accountProfile.selectState')}</option>
          {INDIAN_STATES_AND_DISTRICTS.map(entry => (
            <option key={entry.state} value={entry.state}>{entry.state}</option>
          ))}
        </select>
      </FormField>

      <FormField
        error={districtError}
        hint={districts.length > 0 ? t('accountProfile.districtFilteredHint') : t('accountProfile.districtManualHint')}
        id={`${idPrefix}-district`}
        label={districtLabel}
      >
        <input
          aria-describedby={districtError ? `${idPrefix}-district-error` : `${idPrefix}-district-hint`}
          aria-invalid={Boolean(districtError)}
          autoComplete="address-level2"
          className={inputClassName}
          disabled={disabled}
          id={`${idPrefix}-district`}
          list={districtListId}
          maxLength={100}
          onBlur={onDistrictBlur}
          onChange={event => {
            const nextDistrict = event.target.value
            onChange({ state: stateValue, district: nextDistrict, city: '' })
          }}
          placeholder={t('accountProfile.districtPlaceholder')}
          type="text"
          value={districtValue}
        />
        <datalist id={districtListId}>
          {districts.map(district => (
            <option key={district} value={district} />
          ))}
        </datalist>
      </FormField>

      <FormField
        error={cityError}
        hint={t('accountProfile.cityHint')}
        id={`${idPrefix}-city`}
        label={cityLabel}
      >
        <input
          aria-describedby={cityError ? `${idPrefix}-city-error` : `${idPrefix}-city-hint`}
          aria-invalid={Boolean(cityError)}
          autoComplete="address-level3"
          className={inputClassName}
          disabled={disabled}
          id={`${idPrefix}-city`}
          maxLength={100}
          onBlur={onCityBlur}
          onChange={event => onChange({ state: stateValue, district: districtValue, city: event.target.value })}
          placeholder={t('accountProfile.cityPlaceholder')}
          type="text"
          value={cityValue}
        />
      </FormField>
    </div>
  )
}
