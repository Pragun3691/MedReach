import { EventEmitter } from 'node:events'
import sharp from 'sharp'
import { describe,expect,it,vi } from 'vitest'
import { validateBinaryDocumentUpload,inspectDocumentPdf,maxBinaryDocumentBytes } from '../src/security/document-validation.js'
import { validateAndNormalizeCoverImage } from '../src/validation/article-cover-image.js'
import { createDocumentUploadConcurrencyGuard } from '../src/middleware/document-upload-concurrency.js'
import { pdfBytes,pngBytes,jpegBytes,syntheticPdf } from './helpers/document-fixtures.js'

const upload=(payload,rawFilename='fixture.pdf',contentType='application/pdf')=>validateBinaryDocumentUpload({payload,rawFilename,contentType})
describe('shared private document validation',()=>{
  it.each([[pdfBytes,'fixture.pdf','application/pdf'],[pngBytes,'fixture.png','image/png'],[jpegBytes,'fixture.jpeg','image/jpeg']])('accepts and normalizes actual valid %s documents',async(bytes,name,mime)=>{
    const result=await upload(bytes,name,mime)
    expect(result).toMatchObject({filename:name,mimeType:mime,byteSize:result.content.length})
    if(mime==='application/pdf')expect(result.content).toEqual(bytes)
    else expect((await sharp(result.content).metadata()).width).toBe(4)
  })
  it.each([Buffer.from('MZ executable'),Buffer.from('<html>not a PDF</html>'),Buffer.from('GIF89a')])('rejects unsupported actual signatures',async bytes=>{
    await expect(upload(bytes)).rejects.toMatchObject({code:'UNSUPPORTED_DOCUMENT_TYPE'})
  })
  it.each([[pdfBytes,'fake.png','image/png','DOCUMENT_TYPE_MISMATCH'],[pngBytes,'fake.jpg','image/png','DOCUMENT_EXTENSION_MISMATCH'],[pdfBytes,'fake.exe','application/pdf','UNSUPPORTED_DOCUMENT_TYPE']])('rejects MIME and extension spoofing',async(bytes,name,mime,code)=>{
    await expect(upload(bytes,name,mime)).rejects.toMatchObject({code})
  })
  it('supports actual signature detection for octet-stream without trusting it',async()=>{
    expect((await upload(pdfBytes,'actual.pdf','application/octet-stream')).mimeType).toBe('application/pdf')
  })
  it('preserves the 2 MiB input limit',async()=>{
    const exact=Buffer.concat([pdfBytes,Buffer.alloc(maxBinaryDocumentBytes-pdfBytes.length,32)])
    expect((await upload(exact)).byteSize).toBe(maxBinaryDocumentBytes)
    await expect(upload(Buffer.concat([exact,Buffer.from(' ')]))).rejects.toMatchObject({status:413,code:'DOCUMENT_TOO_LARGE'})
    await expect(upload(Buffer.alloc(0))).rejects.toMatchObject({code:'DOCUMENT_EMPTY'})
  })
  it.each([Buffer.from('%PDF-1.4\ntruncated'),Buffer.from('%PDF-1.4\nstartxref\n99\n%%EOF\n'),Buffer.concat([pdfBytes,Buffer.from('<script>trailing polyglot</script>')])])('rejects malformed PDF envelopes',async bytes=>{
    await expect(upload(bytes)).rejects.toMatchObject({code:'DOCUMENT_PDF_INVALID'})
  })
  it('rejects inconsistent cross-reference entry counts and bounds name-token work',async()=>{
    await expect(upload(Buffer.from(pdfBytes.toString('latin1').replace('xref\n0 5','xref\n0 9'),'latin1'))).rejects.toMatchObject({code:'DOCUMENT_PDF_INVALID'})
    await expect(upload(syntheticPdf('% '+ '/Ordinary '.repeat(100001)+'\n'))).rejects.toMatchObject({code:'DOCUMENT_PDF_COMPLEXITY_LIMIT'})
  })
  it('accepts a valid cross-reference stream without inflating its contents',async()=>{
    const offset=Number(/startxref\s+(\d+)/.exec(pdfBytes.toString('latin1'))[1])
    const base=Buffer.from(pdfBytes.subarray(0,offset).toString('latin1').replace('%PDF-1.4','%PDF-1.5'),'latin1')
    const entries=Buffer.alloc(6*7);entries[0]=0;entries.writeUInt16BE(65535,5)
    for(let id=1;id<=5;id+=1){const position=id===5?base.length:base.indexOf(Buffer.from(`${id} 0 obj`));entries[id*7]=1;entries.writeUInt32BE(position,id*7+1)}
    const document=Buffer.concat([base,Buffer.from(`5 0 obj\n<< /Type /XRef /Size 6 /Root 1 0 R /W [1 4 2] /Length ${entries.length} >>\nstream\n`),entries,Buffer.from(`\nendstream\nendobj\nstartxref\n${base.length}\n%%EOF\n`)])
    expect((await upload(document)).content).toEqual(document)
  })
  it.each(['JavaScript','JS','OpenAction','AA','Launch','EmbeddedFile','EmbeddedFiles','RichMedia','XFA','SubmitForm','ImportData','GoToR','GoToE','#4A#53'])('blocks selected visible or name-escaped active indicator /%s',async name=>{
    await expect(upload(syntheticPdf('',{catalogEntries:`/${name} 5 0 R`}))).rejects.toMatchObject({code:'DOCUMENT_PDF_ACTIVE_CONTENT'})
  })
  it('rejects visible encryption and avoids prefix collisions with ordinary names',async()=>{
    await expect(upload(syntheticPdf('',{catalogEntries:'/En#63rypt 5 0 R'}))).rejects.toMatchObject({code:'DOCUMENT_PDF_ENCRYPTED'})
    expect(()=>inspectDocumentPdf(syntheticPdf('',{catalogEntries:'/JSomething (ordinary metadata) /URI (https://example.test)'}))).not.toThrow()
  })
  it.each([[pngBytes.subarray(0,12),'broken.png','image/png'],[jpegBytes.subarray(0,20),'broken.jpg','image/jpeg']])('rejects signature-correct malformed image',async(bytes,name,mime)=>{
    await expect(upload(bytes,name,mime)).rejects.toMatchObject({code:'DOCUMENT_IMAGE_INVALID'})
  })
  it('rejects excessive width and decoded pixels before unbounded decode',async()=>{
    const wide=await sharp({create:{width:4097,height:1,channels:3,background:'white'}}).png().toBuffer()
    await expect(upload(wide,'wide.png','image/png')).rejects.toMatchObject({code:'DOCUMENT_IMAGE_DIMENSIONS_EXCEEDED'})
    // Oversized IHDR is rejected at metadata/pixel-limit inspection, without allocating its raster.
    const bomb=Buffer.from(pngBytes);bomb.writeUInt32BE(100000,16);bomb.writeUInt32BE(100000,20)
    await expect(upload(bomb,'pixels.png','image/png')).rejects.toMatchObject({code:'DOCUMENT_IMAGE_DIMENSIONS_EXCEEDED'})
  })
  it('auto-orients images and strips EXIF/ICC and appended foreign payloads',async()=>{
    const original=await sharp({create:{width:8,height:4,channels:3,background:'white'}}).withMetadata({orientation:6}).jpeg().toBuffer()
    const result=await upload(Buffer.concat([original,Buffer.from('<script>SYNTHETIC_TRAILER</script>')]),'oriented.jpg','image/jpeg')
    const metadata=await sharp(result.content).metadata()
    expect(metadata).toMatchObject({width:4,height:8});expect(metadata.exif).toBeUndefined();expect(metadata.icc).toBeUndefined()
    expect(result.content.includes(Buffer.from('SYNTHETIC_TRAILER'))).toBe(false)
  })
  it('shares native decode capacity between covers and private uploads and releases it after completion',async()=>{
    const first=validateAndNormalizeCoverImage(pngBytes),second=upload(pngBytes,'image.png','image/png')
    await expect(upload(pngBytes,'another.png','image/png')).rejects.toMatchObject({status:503,code:'DOCUMENT_IMAGE_BUSY'})
    await Promise.all([first,second]);await expect(upload(pngBytes,'after.png','image/png')).resolves.toMatchObject({mimeType:'image/png'})
  })
})
describe('document upload concurrency across disconnected clients',()=>{
  it('retains capacity until the upload handler settles, then releases exactly once',async()=>{
    const guard=createDocumentUploadConcurrencyGuard(1),res=()=>Object.assign(new EventEmitter(),{set:vi.fn(),writableEnded:false})
    let finish;const firstResponse=res(),first=guard(()=>new Promise(resolve=>{finish=resolve}))({},firstResponse,vi.fn())
    firstResponse.emit('close')
    const blocked=vi.fn();await guard(vi.fn())({},res(),blocked);expect(blocked).toHaveBeenCalledWith(expect.objectContaining({status:429}))
    finish();await first;firstResponse.emit('finish')
    const handler=vi.fn(async(_req,response)=>{response.writableEnded=true});await guard(handler)({},res(),vi.fn());expect(handler).toHaveBeenCalledTimes(1)
  })
})
