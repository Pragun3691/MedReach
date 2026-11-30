import { expect, it } from 'vitest'
import { resolveDoctorPortrait } from './doctor-portraits.js'

it('uses distinct fictional portraits for the fourteen marked demonstration Doctors', () => {
  const names = ['Aditi Sharma', 'Rohan Mehta', 'Nandini Rao', 'Arjun Verma', 'Meera Iyer', 'Priya Deshmukh', 'Siddharth Kulkarni', 'Ananya Chatterjee', 'Vikramjit Gill', 'Sneha Menon', 'Rajeev Bansal', 'Farah Siddiqui', 'Harish Chandra', 'Deepika Joshi']
  const paths = names.map(name => resolveDoctorPortrait({ fullName: `Dr. ${name}`, isDemonstration: true }))
  expect(new Set(paths).size).toBe(14)
  for (const path of paths) expect(path).toMatch(/^\/images\/doctors\/demo-\w+\.webp$/)
  expect(resolveDoctorPortrait({ fullName: 'Dr. Rohan Mehta' })).toBe(null)
  expect(resolveDoctorPortrait({ fullName: 'Dr. Rohan Mehta', isDemonstration: true, photoUrl: '/owner-selected.webp' })).toBe('/owner-selected.webp')
})
