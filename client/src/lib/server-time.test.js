import { describe,expect,it,vi,afterEach } from 'vitest'
import { serverEvaluationClock } from './server-time.js'
afterEach(()=>vi.restoreAllMocks())
describe('validated server evaluation clock',()=>{
  it.each([undefined,null,0,'bad','2030-02-30T00:00:00.000Z','2030-01-01','2030-01-01T00:00:00+00:00'])('rejects unsupported evaluation timestamps %s',value=>{
    expect(serverEvaluationClock(value)).toBeNull()
  })
  it('advances from the server instant with monotonic elapsed time despite wall-clock changes',()=>{
    const tick=vi.spyOn(performance,'now').mockReturnValue(10)
    const now=serverEvaluationClock('2030-02-01T00:00:00.000Z'),instant=Date.parse('2030-02-01T00:00:00Z')
    vi.spyOn(Date,'now').mockReturnValue(0);tick.mockReturnValue(25)
    expect(now()).toBe(instant+15)
    Date.now.mockReturnValue(9999999999999);tick.mockReturnValue(30);expect(now()).toBe(instant+20)
  })
})
