import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  computeContentHash,
  fileSha256,
  fileToDataUrl,
  getGatewayBytes,
  getGatewayJson,
  isHashFresh,
  postGatewayJson,
  readStdin,
  resolveArtifactFile,
  resolveDirectorSpec,
  resolveGateway,
  TINY_PNG_BASE64,
  writeHashSidecar,
} from './gateway_client.mjs'
import { evaluateAudioQa, extractDialogueLines, transcribeMediaFile } from './speech_timing.mjs'
import { applyVisualQaPatch, evaluateShotVisualQa } from './shot_visual_qa.mjs'

function probeVideo(absPath) {
  try {
    const out = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', absPath],
      { encoding: 'utf8', timeout: 20000 },
    )
    const parsed = JSON.parse(out)
    const streams = parsed.streams || []
    const video = streams.find((item) => item.codec_type === 'video') || {}
    const hasAudio = streams.some((item) => item.codec_type === 'audio')
    return {
      duration: Number(parsed.format?.duration) || 0,
      width: Number(video.width) || 0,
      height: Number(video.height) || 0,
      hasAudio,
    }
  } catch {
    return { duration: 0, width: 0, height: 0, hasAudio: false }
  }
}

function extractExactLastFrame(mp4Path, outPng) {
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-sseof', '-0.6', '-i', mp4Path, '-vf', 'reverse', '-frames:v', '1', '-update', '1', outPng],
      { timeout: 30000 },
    )
  } catch {}
  if (!existsSync(outPng)) {
    execFileSync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', mp4Path, '-vf', 'reverse', '-frames:v', '1', '-update', '1', outPng],
      { timeout: 45000 },
    )
  }
  if (!existsSync(outPng)) throw new Error(`Failed to extract last frame from ${mp4Path}`)
  return outPng
}

function makeContactSheet(mp4Path, duration, outPng) {
  try {
    const safeDur = Math.max(1, duration)
    const interval = Math.max(0.25, safeDur / 9)
    execFileSync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', mp4Path, '-vf', `fps=1/${interval.toFixed(3)},scale=426:-2,tile=3x3`, '-frames:v', '1', outPng],
      { timeout: 45000 },
    )
    return existsSync(outPng)
  } catch {
    return false
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isLocationAsset(item) {
  return item?.data?.assetRole === 'location' || /^loc_/i.test(String(item?.id || ''))
}

function findLocationRefPath(cwd, items) {
  for (const item of items) {
    if (!item || item.type === 'media-shot' || !isLocationAsset(item)) continue
    const absRef = resolveArtifactFile(cwd, item)
    if (absRef && /\.(png|jpe?g|webp)$/i.test(absRef)) return absRef
  }
  return ''
}

function collectOrderedRefs(cwd, inputs, declaredRefs) {
  const refImages = []
  const inputHashes = []
  const boundRefIds = []
  let locationRefPath = ''
  const imageInputs = inputs.filter((item) => item?.type !== 'media-shot')
  const byId = new Map()
  for (const item of imageInputs) {
    if (item?.id) byId.set(item.id, item)
  }
  const orderedItems = []
  const used = new Set()
  if (Array.isArray(declaredRefs) && declaredRefs.length) {
    for (const refId of declaredRefs) {
      const hit = byId.get(refId)
      if (hit && !used.has(hit.id)) {
        orderedItems.push(hit)
        used.add(hit.id)
      }
    }
  }
  if (!orderedItems.length) {
    for (const item of imageInputs) {
      orderedItems.push(item)
    }
  }
  for (const item of orderedItems) {
    const absRef = resolveArtifactFile(cwd, item)
    if (absRef && /\.(png|jpe?g|webp)$/i.test(absRef)) {
      refImages.push(fileToDataUrl(absRef))
      inputHashes.push(fileSha256(absRef))
      boundRefIds.push(item.id || path.basename(absRef))
      if (!locationRefPath && isLocationAsset(item)) locationRefPath = absRef
    }
  }
  if (!locationRefPath) locationRefPath = findLocationRefPath(cwd, imageInputs)
  return { refImages, inputHashes, boundRefIds, locationRefPath }
}

async function renderVideoFromGateway(gw, reqBody, absFile, pollIntervalMs) {
  const submitted = await postGatewayJson(gw, '/videos/generations', reqBody, 120000)
  const requestId = submitted?.request_id || submitted?.id
  if (!requestId) {
    return { ok: false, error: 'video-submit-failed', detail: JSON.stringify(submitted).slice(0, 400) }
  }
  const deadline = Date.now() + 1700000
  let finished = false
  let pollFailures = 0
  while (Date.now() < deadline) {
    await sleep(pollIntervalMs)
    let status = null
    try {
      status = await getGatewayJson(gw, `/videos/${encodeURIComponent(requestId)}`, 60000, 4)
      pollFailures = 0
    } catch (error) {
      pollFailures += 1
      if (pollFailures >= 8) {
        return { ok: false, error: 'video-poll-failed', detail: String(error?.message || error).slice(0, 400) }
      }
      continue
    }
    if (status?.status === 'done') {
      finished = true
      break
    }
    if (status?.status === 'failed') {
      return { ok: false, error: 'video-generation-failed', detail: status?.error?.message || JSON.stringify(status).slice(0, 400) }
    }
  }
  if (!finished) {
    return { ok: false, error: 'video-poll-timeout', detail: `Video job ${requestId} did not finish within poll timeout.` }
  }
  const bytes = await getGatewayBytes(gw, `/videos/${encodeURIComponent(requestId)}/content`, 240000)
  writeFileSync(absFile, bytes)
  return { ok: true, requestId }
}

async function inspectRenderedShot({ cwd, safeId, absFile, absQa, absAsr, absVqa, promptText, locationRefPath, data, useCachedQa }) {
  const probed = probeVideo(absFile)
  const hasSheet = makeContactSheet(absFile, probed.duration, absQa)
  const expectedDialogue = extractDialogueLines(promptText)
  let asrResult = null
  if (probed.hasAudio && data.skipAsr !== true && process.env.MEDIA_STUDIO_SKIP_ASR !== '1') {
    if (useCachedQa && existsSync(absAsr)) {
      try { asrResult = JSON.parse(readFileSync(absAsr, 'utf8')) } catch {}
    }
    if (!asrResult || !Array.isArray(asrResult.segments)) {
      asrResult = transcribeMediaFile(absFile, { skipAsr: data.skipAsr === true })
      if (asrResult.ok) {
        try { writeFileSync(absAsr, `${JSON.stringify(asrResult, null, 2)}\n`, 'utf8') } catch {}
      }
    }
  }
  const asrSegments = asrResult?.ok && Array.isArray(asrResult.segments) ? asrResult.segments : []
  const asrText = asrResult?.ok && typeof asrResult.text === 'string' ? asrResult.text : ''
  const audioQa = asrResult?.ok ? evaluateAudioQa(expectedDialogue, asrSegments) : null
  let visualQa = null
  if (useCachedQa && existsSync(absVqa)) {
    try { visualQa = JSON.parse(readFileSync(absVqa, 'utf8')) } catch {}
  }
  if (!visualQa) {
    visualQa = await evaluateShotVisualQa({
      cwd,
      shotId: safeId,
      contactSheetPath: hasSheet ? absQa : '',
      locationRefPath,
      promptText,
      audioQa,
      skipVisualQa: data.skipVisualQa === true,
    })
    if (visualQa && !visualQa.skipped) {
      try { writeFileSync(absVqa, `${JSON.stringify(visualQa, null, 2)}\n`, 'utf8') } catch {}
    }
  }
  return { probed, hasSheet, asrResult, asrSegments, asrText, audioQa, visualQa }
}

async function main() {
  const raw = await readStdin()
  let payload = {}
  try { payload = JSON.parse(raw || '{}') } catch {}
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? path.resolve(payload.cwd) : process.cwd()
  const node = payload.node && typeof payload.node === 'object' ? payload.node : {}
  const data = node.data && typeof node.data === 'object' ? node.data : {}
  const inputs = Array.isArray(payload.inputs) ? payload.inputs : []
  const dirSpec = resolveDirectorSpec(inputs, 'shotsJson', node.id)
  const mode = data.mode === 'external' ? 'external' : 'synthetic'
  const rawCutMode = dirSpec?.cutMode || data.cutMode
  const cutMode = ['multi_shot', 'hard_cut', 'long_take_continue'].includes(rawCutMode) ? rawCutMode : 'hard_cut'
  const styleInput = inputs.find((item) => item?.type === 'style-guide' || item?.edgeType === 'style-ref')
  const rawAspect = dirSpec?.aspectRatio || data.aspectRatio || styleInput?.data?.aspectRatio
  const aspectRatio = ['16:9', '9:16', '1:1'].includes(rawAspect) ? rawAspect : '16:9'
  const rawRes = dirSpec?.resolution || data.resolution
  const resolution = ['480p', '720p', '1080p'].includes(rawRes) ? rawRes : '720p'
  const rawDuration = dirSpec?.duration ?? data.duration
  const duration = Number.isFinite(Number(rawDuration)) ? Math.min(15, Math.max(1, Number(rawDuration))) : 5
  const safeId = String(node.id || 'shot').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'shot'
  const relDir = '.theater-outputs'
  mkdirSync(path.join(cwd, relDir), { recursive: true })

  const promptText = (typeof node.prompt === 'string' && node.prompt.trim())
    || (typeof dirSpec?.prompt === 'string' && dirSpec.prompt.trim())
    || inputs.find((item) => item?.type === 'record' && item?.body?.trim())?.body?.trim()
    || inputs.find((item) => item?.body?.trim())?.body?.trim()
    || node.title
    || safeId

  if (mode === 'synthetic') {
    const relFile = `${relDir}/${safeId}.png`
    const absFile = path.join(cwd, relFile)
    const contentHash = computeContentHash({ mode, cutMode, duration, aspectRatio, resolution, promptText })
    const cacheHit = data.reuseExisting === true && isHashFresh(absFile, contentHash)
    if (!cacheHit) {
      writeFileSync(absFile, Buffer.from(TINY_PNG_BASE64, 'base64'))
      writeHashSidecar(absFile, contentHash)
    }
    process.stdout.write(`${JSON.stringify({
      ok: true,
      body: `Rendered synthetic shot (${aspectRatio}, ${duration}s, ${cutMode}, cache=${cacheHit}): ${promptText.slice(0, 240)}`,
      data: { ...data, mode, cutMode, duration, aspectRatio, resolution, renderState: 'ready', mediaUrl: relFile, measuredSec: duration },
      output: { artifactPath: relFile, aspectRatio, duration, cutMode, inputCount: inputs.length, cacheHit, contentHash: contentHash.slice(0, 12) },
    })}\n`)
    return
  }

  const gw = resolveGateway(cwd)
  if (!gw) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: 'external-provider-not-configured', detail: 'Configure MEDIA_GATEWAY_URL and MEDIA_GATEWAY_KEY or workspace .media-gateway.json before using external mode.' })}\n`)
    return
  }

  const relFile = `${relDir}/${safeId}.mp4`
  const absFile = path.join(cwd, relFile)
  const relQa = `${relDir}/${safeId}_qa.png`
  const absQa = path.join(cwd, relQa)
  const relAsr = `${relDir}/${safeId}.asr.json`
  const absAsr = path.join(cwd, relAsr)
  const relVqa = `${relDir}/${safeId}.vqa.json`
  const absVqa = path.join(cwd, relVqa)

  let firstFrameUrl = ''
  let firstFrameLock = false
  let refImages = []
  let inputHashes = []
  let boundRefIds = []
  let locationRefPath = ''

  if (cutMode === 'long_take_continue') {
    const prevShot = inputs.find((item) => (item?.edgeType === 'long-take-continue' || item?.edgeType === 'prev-frame') && item?.type === 'media-shot')
      || inputs.find((item) => item?.type === 'media-shot')
    const prevAbs = prevShot ? resolveArtifactFile(cwd, prevShot) : ''
    if (!prevAbs || !/\.mp4$/i.test(prevAbs)) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: 'missing-continuation-source', detail: 'long_take_continue requires an upstream rendered .mp4 shot via long-take-continue or prev-frame edge.' })}\n`)
      return
    }
    const anchorPng = path.join(cwd, `${relDir}/${safeId}_exact_anchor.png`)
    extractExactLastFrame(prevAbs, anchorPng)
    firstFrameUrl = fileToDataUrl(anchorPng)
    inputHashes.push(fileSha256(anchorPng))
    firstFrameLock = true
    locationRefPath = findLocationRefPath(cwd, inputs)
  } else {
    const collected = collectOrderedRefs(cwd, inputs, dirSpec?.refs)
    refImages = collected.refImages
    inputHashes = collected.inputHashes
    boundRefIds = collected.boundRefIds
    locationRefPath = collected.locationRefPath
  }

  const shotModel = typeof data.shotModel === 'string' && data.shotModel.trim() ? data.shotModel.trim() : 'minimax-h3-hybrid'
  const rawSteps = Number.isInteger(dirSpec?.steps) ? dirSpec.steps : data.steps
  const steps = Number.isInteger(rawSteps) ? Math.min(24, Math.max(8, rawSteps)) : 12
  const useTst = (typeof dirSpec?.useTst === 'boolean' ? dirSpec.useTst : data.useTst) === true
  const rawTau = dirSpec?.sparseTau ?? data.sparseTau
  const sparseTau = (rawTau === undefined || rawTau === null || rawTau === '')
    ? 1.3
    : (Number.isFinite(Number(rawTau)) ? Number(rawTau) : 1.3)
  const rawSeed = Number.isInteger(dirSpec?.seed) && dirSpec.seed > 0 ? dirSpec.seed : data.seed
  const seed = Number.isInteger(rawSeed) && rawSeed > 0 ? rawSeed : undefined
  const rawMaxRegen = dirSpec?.maxAutoRegen ?? data.maxAutoRegen
  const parsedMaxRegen = (rawMaxRegen === undefined || rawMaxRegen === null || rawMaxRegen === '') ? 1 : Number(rawMaxRegen)
  const maxAutoRegen = Number.isInteger(parsedMaxRegen) ? Math.min(1, Math.max(0, parsedMaxRegen)) : 1
  const pollIntervalMs = Number.isFinite(Number(process.env.MEDIA_STUDIO_POLL_MS)) ? Math.max(10, Number(process.env.MEDIA_STUDIO_POLL_MS)) : 4000
  const contentHash = computeContentHash({ mode, shotModel, cutMode, duration, aspectRatio, resolution, steps, useTst, sparseTau, seed: seed || 0, firstFrameLock, promptText, boundRefIds, inputHashes })
  const cacheHit = data.reuseExisting === true && isHashFresh(absFile, contentHash)
  const started = Date.now()

  let activePrompt = promptText
  let activeSeed = seed
  let autoRegenCount = 0
  const qaAttempts = []
  let inspected = null

  if (!cacheHit) {
    for (let attempt = 0; attempt <= maxAutoRegen; attempt += 1) {
      const reqBody = {
        model: shotModel,
        prompt: activePrompt,
        aspect_ratio: aspectRatio,
        resolution,
        duration,
        steps,
        use_tst: useTst,
        sparse_tau: sparseTau,
        first_frame_lock: firstFrameLock,
        ...(activeSeed ? { seed: activeSeed } : {}),
        ...(firstFrameUrl ? { first_frame: firstFrameUrl } : {}),
        ...(refImages.length ? { reference_images: refImages } : {}),
      }
      const rendered = await renderVideoFromGateway(gw, reqBody, absFile, pollIntervalMs)
      if (!rendered.ok) {
        process.stdout.write(`${JSON.stringify({ ok: false, error: rendered.error, detail: rendered.detail })}\n`)
        return
      }
      inspected = await inspectRenderedShot({
        cwd,
        safeId,
        absFile,
        absQa,
        absAsr,
        absVqa,
        promptText: activePrompt,
        locationRefPath,
        data,
        useCachedQa: false,
      })
      const audioFailed = inspected.audioQa?.status === 'fail'
      const visualFailed = inspected.visualQa?.ok === true && !inspected.visualQa?.skipped && inspected.visualQa?.verdict === 'retry'
      qaAttempts.push({
        attempt,
        seed: activeSeed || 0,
        audioStatus: inspected.audioQa?.status || 'skipped',
        visualVerdict: inspected.visualQa?.skipped ? 'skipped' : (inspected.visualQa?.verdict || 'pass'),
        defects: inspected.visualQa?.defects || [],
        promptPatch: inspected.visualQa?.promptPatch || '',
      })
      if ((!audioFailed && !visualFailed) || attempt >= maxAutoRegen) break
      const patchParts = []
      if (inspected.visualQa?.promptPatch) patchParts.push(inspected.visualQa.promptPatch)
      if (audioFailed && !patchParts.length) {
        patchParts.push('clear crisp spoken dialogue audio synchronized with natural lip movement, zero muffled speech')
      }
      activePrompt = applyVisualQaPatch(activePrompt, patchParts.join(' '))
      activeSeed = (activeSeed || 1000) + 1009
      autoRegenCount += 1
    }
    writeHashSidecar(absFile, contentHash)
    await postGatewayJson(gw, '/admin/unload', {}, 30000, 1).catch(() => {})
  } else {
    inspected = await inspectRenderedShot({
      cwd,
      safeId,
      absFile,
      absQa,
      absAsr,
      absVqa,
      promptText,
      locationRefPath,
      data,
      useCachedQa: true,
    })
  }

  const elapsedSec = Number(((Date.now() - started) / 1000).toFixed(1))
  const { probed, hasSheet, asrResult, asrSegments, asrText, audioQa, visualQa } = inspected
  const measuredSec = Number(probed.duration.toFixed(3))
  const qaNoteParts = []
  if (audioQa) qaNoteParts.push(`audioQa=${audioQa.status}`)
  if (visualQa && !visualQa.skipped) qaNoteParts.push(`visualQa=${visualQa.verdict}`)
  if (autoRegenCount > 0) qaNoteParts.push(`regen=${autoRegenCount}`)
  const qaNote = qaNoteParts.length ? `, ${qaNoteParts.join(', ')}` : ''

  process.stdout.write(`${JSON.stringify({
    ok: true,
    body: `Rendered ${cutMode} shot (${measuredSec}s, ${probed.width}x${probed.height}, lock=${firstFrameLock}, ${elapsedSec}s, cache=${cacheHit}${qaNote}): ${node.title || safeId}`,
    data: { ...data, mode, cutMode, duration, aspectRatio, resolution, shotModel, steps, renderState: 'ready', mediaUrl: relFile, measuredSec },
    output: {
      artifactPath: relFile,
      ...(hasSheet ? { contactSheetPath: relQa } : {}),
      ...(asrResult?.ok ? { asrPath: relAsr, asrText, asrSegments, audioQa } : {}),
      ...(visualQa && !visualQa.skipped ? { visualQaPath: relVqa, visualQa } : {}),
      cutMode,
      firstFrameLock,
      aspectRatio,
      steps,
      useTst,
      sparseTau,
      autoRegenCount,
      qaAttempts,
      measuredSec,
      width: probed.width,
      height: probed.height,
      hasAudio: probed.hasAudio,
      elapsedSec,
      refCount: refImages.length,
      boundRefIds,
      cacheHit,
      contentHash: contentHash.slice(0, 12),
    },
  })}\n`)
}

await main()
