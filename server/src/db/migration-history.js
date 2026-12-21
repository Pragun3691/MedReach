import { readdir } from 'node:fs/promises'

export async function readReleaseMigrationNames() {
  const entries = await readdir(new URL('../../migrations/', import.meta.url), { withFileTypes: true })
  const names = entries.filter(entry => entry.isFile() && /^\d+_.+\.(js|sql)$/.test(entry.name))
    .map(entry => entry.name.replace(/\.(js|sql)$/, '')).sort()
  if (names.length !== 24 || names.at(-1) !== '1792700000000_harden-booking-payments') {
    throw new Error('Repository migration inventory does not match the reviewed migration-24 release.')
  }
  return names
}

export function isExactMigrationHistory(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length &&
    actual.every((name, index) => name === expected[index])
}
