export const MAX_UPLOAD_BYTES = 80 * 1024 * 1024

export function sniffMedia(buffer, header = '') {
  const mime = String(header || '').split(';')[0].trim().toLowerCase()
  if (/^(?:image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm)|audio\/(?:mpeg|wav|ogg|mp4))$/.test(mime)) return mime
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return ''
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 6 && buffer.toString('ascii', 0, 6) === 'GIF89a' || buffer.length >= 6 && buffer.toString('ascii', 0, 6) === 'GIF87a') return 'image/gif'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav'
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'video/webm'
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4'
  if (buffer.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg'
  if (buffer.toString('ascii', 0, 3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return 'audio/mpeg'
  return ''
}

export function uploadedMediaType(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_UPLOAD_BYTES) return ''
  return sniffMedia(buffer)
}

export function createUploadHandler(theater) {
  return async (req, res) => {
    const send = (status, body) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      res.end(JSON.stringify(body))
    }
    if (req.method !== 'POST') return send(405, { ok: false, error: 'method' })
    if (Number(req.headers['content-length']) > MAX_UPLOAD_BYTES) {
      req.resume()
      return send(413, { ok: false, error: 'media-size-limit' })
    }
    let timer
    try {
      const buffer = await new Promise((resolve, reject) => {
        const chunks = []
        let size = 0
        let failed = false
        const fail = (error) => { if (!failed) { failed = true; chunks.length = 0; reject(error) } }
        timer = setTimeout(() => fail(new Error('upload-timeout')), 120000)
        req.on('data', (chunk) => {
          if (failed) return
          size += chunk.length
          if (size > MAX_UPLOAD_BYTES) fail(new Error('media-size-limit'))
          else chunks.push(chunk)
        })
        req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks)) })
        req.on('error', fail)
        req.on('aborted', () => fail(new Error('upload-aborted')))
      })
      const params = new URL(req.url, 'http://localhost').searchParams
      const sessionId = params.get('sessionId') || ''
      const projectId = params.get('projectId') || ''
      const result = projectId ? await theater.importCanvasMedia(buffer, { projectId, name: params.get('name') || '' }, sessionId) : await theater.importMedia(buffer, sessionId)
      send(result.ok ? 200 : 400, result)
    } catch (error) { send(error.message === 'media-size-limit' ? 413 : 400, { ok: false, error: error.message || 'upload-failed' }) }
    finally { clearTimeout(timer) }
  }
}
