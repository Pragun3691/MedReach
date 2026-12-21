import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { readReleaseMigrationNames } from '../src/db/migration-history.js'

const script = name => readFile(new URL(`../scripts/${name}`, import.meta.url), 'utf8')

describe('offline migration-24 release wiring', () => {
  it('matches the SQL release inventory to all repository migration names in exact order', async () => {
    const manifest = await script('production-migration-history.psql')
    const inventory = manifest.match(/^\\set release_migrations '([^']+)'$/m)[1].split(',')
    expect(inventory).toEqual(await readReleaseMigrationNames())
    expect(inventory).toHaveLength(24)
  })

  it('guards both finalization and lockdown by exact ordered history and session owner', async () => {
    for (const name of ['production-finalize-database-roles.psql', 'production-lock-provisioner.psql']) {
      const sql = await script(name)
      expect(sql).toContain('\\ir production-migration-history.psql')
      expect(sql).toContain("array_agg(name::text ORDER BY id)")
      expect(sql).toContain("string_to_array(:'release_migrations', ',')")
      expect(sql).toContain('session_user =')
      expect(sql.indexOf('\\if :target_ok')).toBeLessThan(sql.indexOf('ALTER ROLE'))
    }
  })

  it('prepares fresh and upgrade sources without changing the owner membership options', async () => {
    const entry = await script('production-prepare-migration-roles.psql')
    const source = await script('production-check-source-history.psql')
    expect(source).toContain("IN ('0', '10', '23')")
    expect(source).toContain('\\if :fresh_source')
    expect(entry).toContain('\\ir production-check-source-history.psql')
    expect(entry).toContain('GRANT :"migration_role" TO :"expected_owner" WITH ADMIN FALSE, SET TRUE, INHERIT TRUE;')
    expect(entry).toMatch(/\\if :upgrade_source[\s\S]*relowner = to_regrole[\s\S]*ALTER ROLE :"migration_role" LOGIN;/)
    expect(entry).toMatch(/\\if :transfer_legacy\s*ALTER TABLE public\.appointments OWNER TO/)
  })

  it('removes broad default grants and keeps the refund ledger out of shared table DML', async () => {
    const prepare = await script('production-prepare-migration-roles.psql')
    const finalize = await script('production-finalize-database-roles.psql')
    for (const entry of [prepare, finalize]) {
      expect(entry.match(/REVOKE ALL ON (?:TABLES|SEQUENCES) FROM PUBLIC, :"application_role", :"provisioning_role";/g))
        .toHaveLength(4)
      expect(entry).not.toMatch(/ALTER DEFAULT PRIVILEGES[^;]*\bGRANT\b/)
    }
    const sharedDml = finalize.match(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE\s+([\s\S]*?)\s+TO :"application_role", :"provisioning_role";/)[1]
    expect(sharedDml).not.toContain('booking_processed_refunds')
    expect(finalize).toContain('REVOKE ALL PRIVILEGES ON TABLE public.booking_processed_refunds FROM PUBLIC, :"application_role", :"provisioning_role";')
    expect(finalize.match(/^GRANT [^;]*\bpublic\.booking_processed_refunds\b[^;]*;/gm)).toEqual([
      'GRANT SELECT, INSERT ON TABLE public.booking_processed_refunds TO :"application_role";',
    ])
  })
})
