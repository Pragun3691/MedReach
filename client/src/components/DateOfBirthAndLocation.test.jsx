// @vitest-environment jsdom

import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { validateDateOfBirthValue } from '../lib/dateOfBirth.js'
import { DateOfBirthField } from './DateOfBirthField.jsx'
import { IndianLocationFields } from './IndianLocationFields.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const roots = []

function DobHarness({ initial = '' }) {
  const [value, setValue] = useState(initial)
  const [incomplete, setIncomplete] = useState(false)
  const error = validateDateOfBirthValue(value, {
    incomplete,
    today: '2026-11-28',
    t: key => key,
  })
  return (
    <DateOfBirthField
      error={error}
      id="test-dob"
      label="Date of birth"
      onChange={(next, state) => {
        setIncomplete(Boolean(state?.incomplete))
        setValue(next)
      }}
      value={value}
    />
  )
}

function LocationHarness({ initial = { state: '', district: '', city: '' } }) {
  const [loc, setLoc] = useState(initial)
  return (
    <div>
      <IndianLocationFields
        cityLabel="City"
        cityValue={loc.city}
        districtLabel="District"
        districtValue={loc.district}
        idPrefix="loc"
        onChange={setLoc}
        stateValue={loc.state}
      />
      <output data-testid="loc-state">{JSON.stringify(loc)}</output>
    </div>
  )
}

async function mount(node) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(<LanguageProvider>{node}</LanguageProvider>)
  })
  return host
}

async function selectVal(el, val) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, val)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

async function inputVal(el, val) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, val)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
})

describe('DateOfBirthField', () => {
  it('starts blank for new users, handles leap years, rejects future/incomplete dates, and allows today (no min-age)', async () => {
    const onChange = vi.fn()
    const host = await mount(<DobHarness />)
    const day = document.getElementById('test-dob-day')
    const month = document.getElementById('test-dob-month')
    const year = document.getElementById('test-dob-year')

    expect(day.value).toBe('')
    expect(month.value).toBe('')
    expect(year.value).toBe('')

    // Incomplete selection triggers dobIncomplete
    await selectVal(year, '2024')
    await selectVal(month, '2')
    expect(host.textContent).toContain('accountProfile.dobIncomplete')

    // Leap year 2024 allows Feb 29
    await selectVal(day, '29')
    expect(document.getElementById('test-dob-error')).toBeNull()

    // Switching to non-leap year 2025 preserves selected day 29 and flags invalid calendar date
    await selectVal(year, '2025')
    expect(day.value).toBe('29')
    expect(host.textContent).toContain('accountProfile.invalidDob')

    // Today (2026-11-28) is allowed (no minimum age restriction)
    await selectVal(year, '2026')
    await selectVal(month, '11')
    await selectVal(day, '28')
    expect(document.getElementById('test-dob-error')).toBeNull()

    // Future date (2026-12-01) is rejected
    await selectVal(month, '12')
    await selectVal(day, '1')
    expect(host.textContent).toContain('accountProfile.invalidDob')
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('IndianLocationFields', () => {
  it('filters districts by State/UT, resets dependent fields on parent change, and supports manual fallback', async () => {
    const host = await mount(<LocationHarness />)
    const stateEl = document.getElementById('loc-state')
    const districtEl = document.getElementById('loc-district')
    const cityEl = document.getElementById('loc-city')

    // 36 States/UTs + placeholder
    expect(stateEl.options.length).toBe(37)

    await selectVal(stateEl, 'Maharashtra')
    const districtOptions = [...document.getElementById('loc-district-options').options].map(o => o.value)
    expect(districtOptions).toContain('Pune')

    await inputVal(districtEl, 'Pune')
    expect(document.getElementById('loc-city-options')).toBeNull()
    await inputVal(cityEl, 'Kothrud')
    expect(host.querySelector('[data-testid="loc-state"]').textContent).toContain('"city":"Kothrud"')

    // Changing district resets city
    await inputVal(districtEl, 'Mumbai')
    expect(cityEl.value).toBe('')

    // Changing state resets both district and city
    await selectVal(stateEl, 'Karnataka')
    expect(districtEl.value).toBe('')
    expect(cityEl.value).toBe('')

    // Manual entry fallback works even without selecting state
    await selectVal(stateEl, '')
    await inputVal(districtEl, 'Custom Township District')
    await inputVal(cityEl, 'Custom Village')
    expect(host.querySelector('[data-testid="loc-state"]').textContent).toContain('Custom Township District')
  })
})
