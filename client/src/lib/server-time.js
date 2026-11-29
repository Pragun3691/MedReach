// Evaluation timestamps come from the API, never the browser wall clock.
export function serverEvaluationClock(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null
  const time = Date.parse(value)
  if (!Number.isFinite(time) || new Date(time).toISOString() !== (value.includes('.')?value:value.replace('Z','.000Z'))) return null
  const received = performance.now()
  return () => time + Math.max(0, performance.now() - received)
}
