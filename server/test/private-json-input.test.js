import { Readable } from 'node:stream'
import { expect, it } from 'vitest'
import { readPrivateJsonInput } from '../src/seed/private-json-input.js'

it('preserves multibyte private input even when every byte arrives separately', async () => {
  const input = { patient: 'काल्पनिक-केवल-परीक्षण', doctor: 'Fictional-only-医生', admin: 'Fictional-only-नमूना' }
  const encoded = Buffer.from(JSON.stringify(input))
  const chunks = [...encoded].map(byte => Buffer.from([byte]))
  expect(await readPrivateJsonInput(Readable.from(chunks))).toEqual(input)
  expect(chunks.every(chunk => chunk.every(byte => byte === 0))).toBe(true)
})

it('bounds private input before parsing without exposing its contents', async () => {
  await expect(readPrivateJsonInput(Readable.from([Buffer.alloc(16385, 65)]))).rejects.toThrow('supported size')
})

it('rejects malformed JSON and UTF-8 without including submitted content', async () => {
  await expect(readPrivateJsonInput(Readable.from([Buffer.from('private-invalid-json')]))).rejects.toThrow('Private input must be valid JSON.')
  await expect(readPrivateJsonInput(Readable.from([Buffer.from([0xff, 0xfe])]))).rejects.toThrow()
})
