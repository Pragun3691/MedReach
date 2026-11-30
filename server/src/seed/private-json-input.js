// Bounded private stdin input. Decode once so chunk boundaries cannot corrupt passwords.
export async function readPrivateJsonInput(stream) {
  const chunks = []
  let bytes = 0
  try {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > 16384) throw new Error('Private input exceeds the supported size.')
      chunks.push(buffer)
    }
    const combined = Buffer.concat(chunks)
    try {
      const input = new TextDecoder('utf-8', { fatal: true }).decode(combined)
      try { return JSON.parse(input) } catch { throw new Error('Private input must be valid JSON.') }
    } finally { combined.fill(0) }
  } finally {
    for (const chunk of chunks) chunk.fill(0)
  }
}
