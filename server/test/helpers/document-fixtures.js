import sharp from 'sharp'

// Harmless valid one-page PDF, with byte-accurate offsets; no patient data.
export function syntheticPdf(extra = '', { catalogEntries = '' } = {}) {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalogEntries} >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]
  let text = '%PDF-1.4\n%Synthetic fixture\n', offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(text,'latin1'))
    text += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  text += extra
  const xref = Buffer.byteLength(text,'latin1')
  text += `xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(text,'latin1')
}
export const pdfBytes = syntheticPdf()
export const jpegBytes = await sharp({create:{width:4,height:4,channels:3,background:'#f0f0f0'}}).jpeg({quality:95}).toBuffer()
export const pngBytes = await sharp({create:{width:4,height:4,channels:3,background:'#f0f0f0'}}).png({compressionLevel:9}).toBuffer()
