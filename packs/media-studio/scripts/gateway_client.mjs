import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAA+ElEQVR42u3Zx3ECAAADQRVDjsImm2g+6r8i1AQPDWpg5/6HATWkRtSYmlBTakbNqQW1pFbUmiK1oX6oX2pL7ag9daCO1Ik6U3/UhbpSN+pOPagn9U+9qE/7iK63j+h6+4iut4/oevuIrreP6Hr7iK63j+h6+4iut4/oevuIrreP6Hr7iK63j+h6+4iut4/oevuIrreP6Hr7iK63j+h6+4iut4/oevuIrreP6Hr7iK63j/6B/oH+gf6B/oH+gf6B/oH+gf6B/oH+gf6B/oH+gf6B/oH+gf6B/oH+gf6B/oGv+wNvD+u4l8tVOZEAAAAASUVORK5CYII='

export function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitGatewayIdle(gw, maxWaitMs = 240000) {
  const healthUrl = `${gw.baseUrl.replace(/\/v1\/?$/, '')}/health`
  const deadline = Date.now() + maxWaitMs
  let deadHits = 0
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 12000)
      try {
        const resp = await fetch(healthUrl, { signal: controller.signal })
        if (resp.ok) {
          deadHits = 0
          const info = await resp.json()
          if (!info?.gpu_busy) return info
        } else if (resp.status === 530 || resp.status === 404) {
          deadHits += 1
          if (deadHits >= 3) throw new Error(`Gateway tunnel unreachable (HTTP ${resp.status})`)
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      if (String(error?.message || '').includes('Gateway tunnel unreachable')) throw error
    }
    await sleepMs(3000)
  }
  return null
}

export async function withGatewayLock(cwd, fn, lockName = '.gateway-sync.lock', maxWaitMs = 600000) {
  const lockDir = path.join(cwd, '.theater-outputs', lockName)
  mkdirSync(path.join(cwd, '.theater-outputs'), { recursive: true })
  const deadline = Date.now() + maxWaitMs
  let acquired = false
  while (!acquired) {
    try {
      mkdirSync(lockDir)
      acquired = true
    } catch {
      try {
        const ageMs = Date.now() - statSync(lockDir).mtimeMs
        if (ageMs > 300000) rmSync(lockDir, { recursive: true, force: true })
      } catch {}
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for local gateway lock ${lockName}`)
      await sleepMs(1000)
    }
  }
  try {
    return await fn()
  } finally {
    rmSync(lockDir, { recursive: true, force: true })
  }
}

export function readStdin() {
  return new Promise((resolve) => {
    let raw = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { raw += chunk })
    process.stdin.on('end', () => resolve(raw))
    process.stdin.on('error', () => resolve(raw))
  })
}

export function resolveGateway(cwd) {
  let baseUrl = String(process.env.MEDIA_GATEWAY_URL || '').trim().replace(/\/+$/, '')
  let apiKey = String(process.env.MEDIA_GATEWAY_KEY || '').trim()
  if ((!baseUrl || !apiKey) && cwd) {
    const cfgPath = path.join(cwd, '.media-gateway.json')
    if (existsSync(cfgPath)) {
      try {
        const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'))
        if (!baseUrl && typeof parsed.baseUrl === 'string') baseUrl = parsed.baseUrl.trim().replace(/\/+$/, '')
        if (!apiKey && typeof parsed.apiKey === 'string') apiKey = parsed.apiKey.trim()
      } catch {}
    }
  }
  if (!baseUrl || !apiKey) return null
  return { baseUrl, apiKey }
}

export function fileToDataUrl(absPath) {
  const ext = path.extname(absPath).toLowerCase()
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
  const b64 = readFileSync(absPath).toString('base64')
  return `data:${mime};base64,${b64}`
}

export async function postGatewayJson(gw, endpoint, payload, timeoutMs = 420000, maxAttempts = 3) {
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`${gw.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${gw.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const text = await response.text()
      if (response.ok) return JSON.parse(text)
      lastError = new Error(`HTTP ${response.status}: ${text.slice(0, 400)}`)
      if (![429, 502, 503, 504, 524].includes(response.status) || attempt >= maxAttempts) throw lastError
    } catch (error) {
      lastError = error
      if (attempt >= maxAttempts) throw lastError
    } finally {
      clearTimeout(timer)
    }
    await waitGatewayIdle(gw, 180000)
    await sleepMs(2000)
  }
  throw lastError || new Error('Gateway request failed')
}

export async function getGatewayJson(gw, endpoint, timeoutMs = 60000, maxAttempts = 5) {
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`${gw.baseUrl}${endpoint}`, {
        headers: { authorization: `Bearer ${gw.apiKey}` },
        signal: controller.signal,
      })
      const text = await response.text()
      if (response.ok) return JSON.parse(text)
      lastError = new Error(`HTTP ${response.status}: ${text.slice(0, 400)}`)
      if (![429, 502, 503, 504, 520, 522, 524].includes(response.status) || attempt >= maxAttempts) throw lastError
    } catch (error) {
      lastError = error
      if (attempt >= maxAttempts) throw lastError
    } finally {
      clearTimeout(timer)
    }
    await sleepMs(3000 * attempt)
  }
  throw lastError || new Error('Gateway GET failed')
}

export async function getGatewayBytes(gw, endpoint, timeoutMs = 240000, maxAttempts = 4) {
  let lastError = null
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(`${gw.baseUrl}${endpoint}`, {
        headers: { authorization: `Bearer ${gw.apiKey}` },
        signal: controller.signal,
      })
      if (response.ok) return Buffer.from(await response.arrayBuffer())
      lastError = new Error(`HTTP ${response.status}: download failed`)
      if (![429, 502, 503, 504, 520, 522, 524].includes(response.status) || attempt >= maxAttempts) throw lastError
    } catch (error) {
      lastError = error
      if (attempt >= maxAttempts) throw lastError
    } finally {
      clearTimeout(timer)
    }
    await sleepMs(3000 * attempt)
  }
  throw lastError || new Error('Gateway download failed')
}

export function resolveArtifactFile(cwd, entry) {
  let candidate = entry?.output?.artifactPath
    || (typeof entry?.data?.assetUrl === 'string' && !entry.data.assetUrl.startsWith('/ai-theater/') && !entry.data.assetUrl.startsWith('http') ? entry.data.assetUrl : '')
    || (typeof entry?.data?.mediaUrl === 'string' && !entry.data.mediaUrl.startsWith('/ai-theater/') && !entry.data.mediaUrl.startsWith('http') ? entry.data.mediaUrl : '')
  if (!candidate && typeof entry?.id === 'string' && entry.id.trim()) {
    const safeId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60)
    if (safeId && entry?.type === 'media-shot' && typeof entry?.data?.mediaUrl === 'string' && entry.data.mediaUrl.startsWith('/ai-theater/media/')) {
      candidate = `.theater-outputs/${safeId}.mp4`
    } else if (safeId && entry?.type === 'asset-frame' && typeof entry?.data?.assetUrl === 'string' && entry.data.assetUrl.startsWith('/ai-theater/media/')) {
      candidate = `.theater-outputs/${safeId}.png`
    }
  }
  if (!candidate) return ''
  const abs = path.resolve(cwd, candidate)
  const rel = path.relative(cwd, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return ''
  return existsSync(abs) ? abs : ''
}

export function fileSha256(absPath) {
  try {
    return createHash('sha256').update(readFileSync(absPath)).digest('hex')
  } catch {
    return ''
  }
}

export function computeContentHash(spec) {
  return createHash('sha256').update(JSON.stringify(spec)).digest('hex')
}

export function isHashFresh(absArtifact, contentHash) {
  if (!existsSync(absArtifact)) return false
  const sidecar = `${absArtifact}.hash`
  if (!existsSync(sidecar)) return true
  try {
    return readFileSync(sidecar, 'utf8').trim() === contentHash
  } catch {
    return false
  }
}

export function writeHashSidecar(absArtifact, contentHash) {
  try {
    writeFileSync(`${absArtifact}.hash`, `${contentHash}\n`, 'utf8')
  } catch {}
}

function escapeRawControlCharsInJsonStrings(raw) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (!inString) {
      if (ch === '"') inString = true
      out += ch
      continue
    }
    if (escaped) {
      out += ch
      escaped = false
      continue
    }
    if (ch === '\\') {
      out += ch
      escaped = true
      continue
    }
    if (ch === '"') {
      inString = false
      out += ch
      continue
    }
    const code = ch.charCodeAt(0)
    if (code === 10) out += '\\n'
    else if (code === 13) out += '\\r'
    else if (code === 9) out += '\\t'
    else if (code < 32) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += ch
  }
  return out
}

function parseLooseJson(raw) {
  try {
    return JSON.parse(raw)
  } catch (firstError) {
    try {
      return JSON.parse(escapeRawControlCharsInJsonStrings(raw))
    } catch {
      throw firstError
    }
  }
}

function normalizeKeyedMap(parsed, idKeys) {
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return { ok: true, entries: Object.entries(parsed) }
  }
  if (Array.isArray(parsed)) {
    const entries = []
    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) return { ok: false, entries: [] }
      let key = ''
      for (const field of idKeys) {
        if (typeof item[field] === 'string' && item[field].trim()) {
          key = item[field].trim()
          break
        }
      }
      if (!key) return { ok: false, entries: [] }
      entries.push([key, item])
    }
    return { ok: true, entries }
  }
  return { ok: false, entries: [] }
}

export function mergeDirectorPacks(inputs) {
  const dirPacks = Array.isArray(inputs)
    ? inputs.filter((item) => item?.type === 'director-pack').sort((a, b) => String(a?.id || '').localeCompare(String(b?.id || '')))
    : []
  const assets = {}
  const shots = {}
  const cues = []
  const duplicateShots = []
  const parseErrors = []
  let productionScope = ''

  for (const pack of dirPacks) {
    const label = String(pack?.id || 'director-pack')
    if (!productionScope && typeof pack?.data?.productionScope === 'string' && pack.data.productionScope.trim()) {
      productionScope = pack.data.productionScope.trim()
    }
    const rawAssets = pack?.data?.assetsJson
    if (typeof rawAssets === 'string' && rawAssets.trim()) {
      try {
        const parsed = parseLooseJson(rawAssets)
        const normalized = normalizeKeyedMap(parsed, ['id', 'assetId', 'asset_id', 'key'])
        if (normalized.ok) {
          for (const [assetId, spec] of normalized.entries) assets[assetId] = spec
        } else {
          parseErrors.push(`${label}.data.assetsJson must be a JSON object or array of objects with id.`)
        }
      } catch (error) {
        parseErrors.push(`${label}.data.assetsJson is invalid JSON: ${String(error?.message || error).slice(0, 140)}`)
      }
    }
    const rawShots = pack?.data?.shotsJson
    if (typeof rawShots === 'string' && rawShots.trim()) {
      try {
        const parsed = parseLooseJson(rawShots)
        const normalized = normalizeKeyedMap(parsed, ['id', 'shotId', 'shot_id', 'shot'])
        if (normalized.ok) {
          for (const [shotId, spec] of normalized.entries) {
            if (Object.hasOwn(shots, shotId)) duplicateShots.push(`${shotId} (${label})`)
            shots[shotId] = spec
          }
        } else {
          parseErrors.push(`${label}.data.shotsJson must be a JSON object or array of objects with id.`)
        }
      } catch (error) {
        parseErrors.push(`${label}.data.shotsJson is invalid JSON: ${String(error?.message || error).slice(0, 140)}`)
      }
    }
    const rawCues = pack?.data?.cuesJson
    if (typeof rawCues === 'string' && rawCues.trim()) {
      try {
        const parsed = parseLooseJson(rawCues)
        if (Array.isArray(parsed)) {
          for (const cue of parsed) {
            if (cue && typeof cue === 'object' && !Array.isArray(cue)) {
              const shot = String(cue.shot || cue.shotId || cue.shot_id || '').trim()
              cues.push(shot ? { ...cue, shot } : cue)
            } else {
              cues.push(cue)
            }
          }
        } else {
          parseErrors.push(`${label}.data.cuesJson must be a JSON array.`)
        }
      } catch (error) {
        parseErrors.push(`${label}.data.cuesJson is invalid JSON: ${String(error?.message || error).slice(0, 140)}`)
      }
    }
  }

  return {
    packCount: dirPacks.length,
    productionScope,
    assets,
    shots,
    cues,
    duplicateShots,
    parseErrors,
  }
}

export function resolveDirectorSpec(inputs, sectionKey, nodeId) {
  const merged = mergeDirectorPacks(inputs)
  const map = sectionKey === 'assetsJson' ? merged.assets : sectionKey === 'shotsJson' ? merged.shots : null
  if (!map) return null
  const entry = map[nodeId]
  return entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null
}

export function resolveDirectorCues(inputs) {
  return mergeDirectorPacks(inputs).cues
}
