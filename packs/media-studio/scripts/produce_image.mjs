import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  computeContentHash,
  fileSha256,
  fileToDataUrl,
  isHashFresh,
  postGatewayJson,
  readStdin,
  resolveArtifactFile,
  resolveDirectorSpec,
  resolveGateway,
  TINY_PNG_BASE64,
  waitGatewayIdle,
  withGatewayLock,
  writeHashSidecar,
} from './gateway_client.mjs'

function probeImage(absPath) {
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', absPath],
      { encoding: 'utf8', timeout: 15000 },
    )
    const stream = (JSON.parse(out).streams || [])[0] || {}
    return { width: Number(stream.width) || 0, height: Number(stream.height) || 0 }
  } catch {
    return { width: 0, height: 0 }
  }
}

async function main() {
  const raw = await readStdin()
  let payload = {}
  try { payload = JSON.parse(raw || '{}') } catch {}
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? path.resolve(payload.cwd) : process.cwd()
  const node = payload.node && typeof payload.node === 'object' ? payload.node : {}
  const data = node.data && typeof node.data === 'object' ? node.data : {}
  const inputs = Array.isArray(payload.inputs) ? payload.inputs : []
  const dirSpec = resolveDirectorSpec(inputs, 'assetsJson', node.id)
  const mode = data.mode === 'external' ? 'external' : 'synthetic'
  const rawRole = typeof data.assetRole === 'string' && data.assetRole ? data.assetRole : dirSpec?.assetRole
  const assetRole = ['character', 'location', 'prop', 'still'].includes(rawRole) ? rawRole : 'character'
  const styleInput = inputs.find((item) => item?.type === 'style-guide' || item?.edgeType === 'style-ref')
  const rawAspect = dirSpec?.aspectRatio || data.aspectRatio || styleInput?.data?.aspectRatio
  const aspectRatio = ['16:9', '9:16', '1:1', '3:4', '4:3'].includes(rawAspect) ? rawAspect : '1:1'
  const rawRes = dirSpec?.resolution || data.resolution
  const resolution = ['512', '1k', '2k'].includes(rawRes) ? rawRes : '1k'
  const safeId = String(node.id || 'asset').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'asset'
  const relDir = '.theater-outputs'
  const relFile = `${relDir}/${safeId}.png`
  const absFile = path.join(cwd, relFile)
  mkdirSync(path.join(cwd, relDir), { recursive: true })

  const promptParts = [
    typeof node.prompt === 'string' && node.prompt.trim() ? node.prompt.trim() : '',
    typeof dirSpec?.prompt === 'string' && dirSpec.prompt.trim() ? dirSpec.prompt.trim() : '',
    typeof node.body === 'string' && node.body.trim() ? node.body.trim() : '',
  ].filter(Boolean)
  const upstreamText = inputs
    .filter((item) => item?.type !== 'asset-frame' && item?.type !== 'media-shot' && (item?.body?.trim() || item?.prompt?.trim()))
    .map((item) => item.body?.trim() || item.prompt?.trim())
    .filter(Boolean)
  const fullPrompt = (promptParts[0] || upstreamText[0] || node.title || safeId).trim()

  if (mode === 'synthetic') {
    const contentHash = computeContentHash({ mode, assetRole, aspectRatio, resolution, fullPrompt })
    const cacheHit = data.reuseExisting === true && isHashFresh(absFile, contentHash)
    if (!cacheHit) {
      writeFileSync(absFile, Buffer.from(TINY_PNG_BASE64, 'base64'))
      writeHashSidecar(absFile, contentHash)
    }
    process.stdout.write(`${JSON.stringify({
      ok: true,
      body: `Rendered synthetic asset (${assetRole}, ${aspectRatio}, cache=${cacheHit}): ${fullPrompt.slice(0, 200)}`,
      data: { ...data, mode, assetRole, aspectRatio, resolution, renderState: 'ready', assetUrl: relFile, qaPassed: true },
      output: { artifactPath: relFile, assetRole, aspectRatio, resolution, width: 1, height: 1, elapsedSec: 0, cacheHit, contentHash: contentHash.slice(0, 12) },
    })}\n`)
    return
  }

  const gw = resolveGateway(cwd)
  if (!gw) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: 'external-provider-not-configured', detail: 'Set MEDIA_GATEWAY_URL and MEDIA_GATEWAY_KEY or workspace .media-gateway.json.' })}\n`)
    return
  }

  const refImages = []
  const refHashes = []
  for (const item of inputs) {
    if (item?.edgeType !== 'identity-ref' && item?.edgeType !== 'style-ref' && item?.type !== 'asset-frame') continue
    const absRef = resolveArtifactFile(cwd, item)
    if (absRef && /\.(png|jpe?g|webp)$/i.test(absRef)) {
      refImages.push(fileToDataUrl(absRef))
      refHashes.push(fileSha256(absRef))
    }
  }

  const imageModel = typeof data.imageModel === 'string' && data.imageModel.trim() ? data.imageModel.trim() : 'moss-image'
  const rawSteps = Number.isInteger(dirSpec?.steps) ? dirSpec.steps : data.steps
  const steps = Number.isInteger(rawSteps) ? Math.min(50, Math.max(8, rawSteps)) : 25
  const rawSeed = Number.isInteger(dirSpec?.seed) && dirSpec.seed > 0 ? dirSpec.seed : data.seed
  const seed = Number.isInteger(rawSeed) && rawSeed > 0 ? rawSeed : undefined
  const contentHash = computeContentHash({ mode, imageModel, assetRole, aspectRatio, resolution, steps, seed: seed || 0, fullPrompt, refHashes })
  const cacheHit = data.reuseExisting === true && isHashFresh(absFile, contentHash)
  const started = Date.now()
  if (!cacheHit) {
    const endpoint = refImages.length ? '/images/edits' : '/images/generations'
    const reqBody = {
      model: imageModel,
      prompt: fullPrompt,
      aspect_ratio: aspectRatio,
      resolution,
      steps,
      cfg: refImages.length ? 4.0 : 2.5,
      n: 1,
      ...(seed ? { seed } : {}),
      ...(refImages.length ? { images: refImages } : {}),
    }
    const resp = await withGatewayLock(cwd, async () => {
      await waitGatewayIdle(gw, 240000)
      return postGatewayJson(gw, endpoint, reqBody, 400000, 3)
    })
    const b64 = resp?.data?.[0]?.b64_json
    if (!b64) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: 'empty-image-response', detail: 'Gateway returned no b64_json image payload.' })}\n`)
      return
    }
    writeFileSync(absFile, Buffer.from(b64, 'base64'))
    writeHashSidecar(absFile, contentHash)
  }
  const elapsedSec = Number(((Date.now() - started) / 1000).toFixed(2))
  const dims = probeImage(absFile)
  const qaPassed = dims.width >= 256 && dims.height >= 256
  process.stdout.write(`${JSON.stringify({
    ok: true,
    body: `Rendered ${assetRole} (${dims.width}x${dims.height}, ${elapsedSec}s, cache=${cacheHit}): ${node.title || safeId}`,
    data: { ...data, mode, assetRole, aspectRatio, resolution, renderState: qaPassed ? 'ready' : 'failed', assetUrl: relFile, qaPassed },
    output: { artifactPath: relFile, assetRole, aspectRatio, resolution, width: dims.width, height: dims.height, elapsedSec, refCount: refImages.length, cacheHit, contentHash: contentHash.slice(0, 12) },
  })}\n`)
}

await main()
