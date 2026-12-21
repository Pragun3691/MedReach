import { describe, expect, it, vi } from 'vitest'
import { assertDemoDatabase, seedMarketplaceDemo } from '../scripts/seed-marketplace-demo.js'
import { medicineFixtures } from '../src/seed/marketplace-data.js'

const environment = { TEST_DATABASE_URL: ['postgresql:', '', 'medreach_tester@127.0.0.1:55459', 'medreach_test'].join('/') }
function database({ approved = true, failInsert = false } = {}) {
  const rows = [], statements = []
  const client = { release: vi.fn(), query: vi.fn(async (sql, values) => {
    statements.push(sql)
    if (sql.includes('pg_catalog.pg_roles')) return { rows: [{
      db: approved ? 'medreach_test' : 'postgres', addr: '127.0.0.1', port: 55459,
      effective_role: 'medreach_tester', login_role: 'medreach_tester', has_membership: false,
      rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false,
    }] }
    if (sql.includes('current_database()')) return { rows: [{ approved }] }
    if (sql.startsWith('SELECT id FROM medicines')) return { rows: rows.filter(row => row.imagePath === values[0] || (row.name.toLowerCase() === values[1].toLowerCase() && row.manufacturer === values[2])).slice(0, 1) }
    if (sql.startsWith('INSERT INTO medicines')) {
      if (failInsert) throw new Error('synthetic rejected insert')
      const row = { id: String(rows.length+1), name: values[0], manufacturer: values[2], stock: values[11], imagePath: values[12], active: values[13] }
      rows.push(row); return { rows: [row] }
    }
    return { rows: [] }
  }) }
  return { rows, statements, client, provider: () => ({ connect: async () => client }) }
}
describe('explicit disposable-local marketplace demo seed', () => {
  it('requires explicit opt-in for the fixed development endpoint and role', async () => {
    const development = { DATABASE_URL: 'postgresql://medreach_dev@127.0.0.1:55459/postgres', MARKETPLACE_DEMO_TARGET: 'local-development' }
    expect(() => assertDemoDatabase({ DATABASE_URL: development.DATABASE_URL })).toThrow()
    expect(() => assertDemoDatabase({ ...development, DATABASE_URL: development.DATABASE_URL.replace('medreach_dev', 'medreach_tester') })).toThrow()
    const db = database()
    expect((await seedMarketplaceDemo(development, db.provider)).inserted).toBe(medicineFixtures.length)
    const identity = db.client.query.mock.calls.find(([sql]) => sql.includes('current_database()'))
    expect(identity[1]).toEqual(['postgres', 55459])
  })
  it.each([
    {}, { DATABASE_URL: 'postgresql://remote.example/medreach_test' },
    { DATABASE_URL: 'postgresql://127.0.0.1:5432/other' },
    { DATABASE_URL: 'postgresql://127.0.0.1:5433/medreach_test' },
    { ...environment, NODE_ENV: 'production' }, { ...environment, PGOPTIONS: 'override' },
    { TEST_DATABASE_URL: environment.TEST_DATABASE_URL+'?host=remote.example' },
  ])('refuses unsafe configuration before obtaining any connection (#%#)', async input => {
    const provider = vi.fn()
    expect(()=>assertDemoDatabase(input)).toThrow()
    await expect(seedMarketplaceDemo(input,provider)).rejects.toThrow()
    expect(provider).not.toHaveBeenCalled()
  })
  it('inserts missing fixtures then preserves edited stock, activation and renamed demo records on repeat',async()=>{
    const db=database()
    expect((await seedMarketplaceDemo(environment,db.provider)).inserted).toBe(medicineFixtures.length)
    db.rows[0].stock=2;db.rows[0].active=false;db.rows[0].name='Locally renamed fictional product'
    const snapshot=structuredClone(db.rows)
    const again=await seedMarketplaceDemo(environment,db.provider)
    expect(again).toMatchObject({inserted:0,skipped:medicineFixtures.length})
    expect(db.rows).toEqual(snapshot)
    expect(db.statements.some(sql=>/UPDATE|DELETE|TRUNCATE|DROP/.test(sql))).toBe(false)
    expect(db.statements).toContain("SELECT pg_advisory_xact_lock(hashtext('medreach-fictional-marketplace-demo-v1'))")
    expect(db.client.release).toHaveBeenCalledTimes(2)
  })
  it('refuses a mismatched actual database identity before starting a transaction',async()=>{
    const db=database({approved:false})
    await expect(seedMarketplaceDemo(environment,db.provider)).rejects.toThrow()
    expect(db.statements).not.toContain('BEGIN');expect(db.rows).toEqual([])
    expect(db.client.release).toHaveBeenCalledOnce()
  })
  it('rolls back a rejected insert and releases its connection without weakening constraints',async()=>{
    const db=database({failInsert:true})
    await expect(seedMarketplaceDemo(environment,db.provider)).rejects.toThrow('synthetic rejected insert')
    expect(db.statements).toContain('ROLLBACK');expect(db.statements).not.toContain('COMMIT')
    expect(db.client.release).toHaveBeenCalledOnce()
  })
})
