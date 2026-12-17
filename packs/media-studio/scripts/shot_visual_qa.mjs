import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileToDataUrl } from './gateway_client.mjs'

export function resolveVisualQaConfig(cwd) {
  let baseUrl = String(process.env.SHOT_QA_BASE_URL || process.env.MEDIA_STUDIO_QA_BASE_URL || '').trim().replace(/\/+$/, '')
  let apiKey = String(process.env.SHOT_QA_API_KEY || process.env.MEDIA_STUDIO_QA_API_KEY || '').trim()
  let model = String(process.env.SHOT_QA_MODEL || process.env.MEDIA_STUDIO_QA_MODEL || '').trim()
  if ((!baseUrl || !apiKey || !model) && cwd) {
    const cfgPath = path.join(cwd, '.shot-qa.json')
    if (existsSync(cfgPath)) {
      try {
        const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'))
        if (!baseUrl && typeof parsed.baseUrl === 'string') baseUrl = parsed.baseUrl.trim().replace(/\/+$/, '')
        if (!apiKey && typeof parsed.apiKey === 'string') apiKey = parsed.apiKey.trim()
        if (!model && typeof parsed.model === 'string') model = parsed.model.trim()
      } catch {}
    }
  }
  if (!baseUrl || !apiKey || !model) return null
  return {
    baseUrl,
    apiKey,
    model,
  }
}

export function applyVisualQaPatch(promptText, promptPatch) {
  const base = String(promptText || '').trim()
  const patch = String(promptPatch || '').replace(/<d>[\s\S]*?<\/d>/gi, '').replace(/\s+/g, ' ').trim()
  if (!patch) return base
  if (base.toLowerCase().includes(patch.toLowerCase())) return base
  const idx = base.search(/\noverall_soundscape:/i)
  if (idx > 0) {
    return `${base.slice(0, idx).trim()} ${patch}\n${base.slice(idx + 1)}`
  }
  return `${base} ${patch}`.trim()
}

function parseLooseQaJson(text) {
  const raw = String(text || '').trim()
  if (!raw) return null
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : raw
  try { return JSON.parse(candidate) } catch {}
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(candidate.slice(start, end + 1)) } catch {}
  }
  return null
}

export async function evaluateShotVisualQa({
  cwd,
  shotId,
  contactSheetPath,
  locationRefPath = '',
  promptText = '',
  audioQa = null,
  skipVisualQa = false,
  timeoutMs = 90000,
}) {
  if (skipVisualQa || process.env.MEDIA_STUDIO_SKIP_VISUAL_QA === '1') {
    return { ok: true, skipped: true, reason: 'skip-visual-qa', verdict: 'pass', defects: [], promptPatch: '' }
  }
  const cfg = resolveVisualQaConfig(cwd)
  if (!cfg) {
    return { ok: true, skipped: true, reason: 'visual-qa-not-configured', verdict: 'pass', defects: [], promptPatch: '' }
  }
  if (!contactSheetPath || !existsSync(contactSheetPath)) {
    return { ok: false, skipped: true, reason: 'missing-contact-sheet', verdict: 'pass', defects: [], promptPatch: '' }
  }

  const content = [
    {
      type: 'text',
      text: [
        `Inspect this rendered 3x3 temporal contact sheet (9 frames start-to-end) for shot "${shotId}".`,
        locationRefPath && existsSync(locationRefPath)
          ? 'Image 1 is the rendered 3x3 shot contact sheet. Image 2 is the approved location lighting/time-of-day reference plate.'
          : 'Image 1 is the rendered 3x3 shot contact sheet.',
        'Fail and set verdict="retry" ONLY for severe defects that ruin viewer immersion:',
        '1. Day/night or sky lighting flip (e.g. a night scene turning bright daylight or overcast grey sky compared to the prompt or location reference).',
        '2. Severe object clipping or teleportation (e.g. an object passing straight through solid clothing fabric, or a handheld prop popping into empty hands out of thin air).',
        '3. Stray burned-in subtitles, captions, or watermarks at the bottom/edges of the frame.',
        '4. Plain grey studio portrait backdrop leaking into a narrative location shot.',
        '5. Severe spatial/staging error (e.g. two characters supposed to be on opposite sides of a locked door standing on the same side).',
        'Return STRICT JSON ONLY with keys:',
        '{"verdict":"pass"|"retry","lightingMatch":true|false,"physicsOk":true|false,"captionsClean":true|false,"defects":["..."],"promptPatch":"short English visual/staging fix without any <d> dialogue tags"}',
        '',
        `Shot prompt:\n${String(promptText || '').slice(0, 1600)}`,
        audioQa ? `Audio QA: status=${audioQa.status}, charRecall=${audioQa.charRecall}` : '',
      ].filter(Boolean).join('\n'),
    },
    {
      type: 'image_url',
      image_url: { url: fileToDataUrl(contactSheetPath) },
    },
  ]
  if (locationRefPath && existsSync(locationRefPath)) {
    content.push({
      type: 'image_url',
      image_url: { url: fileToDataUrl(locationRefPath) },
    })
  }

  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const endpoint = cfg.baseUrl.endsWith('/chat/completions') ? cfg.baseUrl : `${cfg.baseUrl}/chat/completions`
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.1,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: 'You are a strict film-continuity visual QC supervisor. Output strict JSON only.' },
          { role: 'user', content },
        ],
      }),
      signal: controller.signal,
    })
    const text = await resp.text()
    if (!resp.ok) {
      return { ok: false, skipped: false, error: `HTTP ${resp.status}: ${text.slice(0, 240)}`, verdict: 'pass', defects: [], promptPatch: '' }
    }
    const payload = JSON.parse(text)
    const msgContent = payload?.choices?.[0]?.message?.content
    const rawReply = typeof msgContent === 'string'
      ? msgContent
      : Array.isArray(msgContent)
        ? msgContent.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
        : ''
    const parsed = parseLooseQaJson(rawReply)
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, skipped: false, error: 'unparseable-visual-qa-json', verdict: 'pass', defects: [], promptPatch: '' }
    }
    const verdict = parsed.verdict === 'retry' ? 'retry' : 'pass'
    const defects = Array.isArray(parsed.defects) ? parsed.defects.map((item) => String(item).trim()).filter(Boolean).slice(0, 8) : []
    const promptPatch = typeof parsed.promptPatch === 'string' ? parsed.promptPatch.trim().slice(0, 400) : ''
    return {
      ok: true,
      skipped: false,
      verdict,
      lightingMatch: parsed.lightingMatch !== false,
      physicsOk: parsed.physicsOk !== false,
      captionsClean: parsed.captionsClean !== false,
      defects,
      promptPatch,
      model: cfg.model,
      elapsedSec: Number(((Date.now() - started) / 1000).toFixed(2)),
    }
  } catch (error) {
    return { ok: false, skipped: false, error: String(error?.message || error).slice(0, 240), verdict: 'pass', defects: [], promptPatch: '' }
  } finally {
    clearTimeout(timer)
  }
}
