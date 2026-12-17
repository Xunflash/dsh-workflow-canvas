import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))

export const MINIMAX_H3_GRID = Array.from({ length: 16 }, (_, idx) => Number((((17 * (idx + 5)) + 5) / 24).toFixed(2)))

export function extractDialogueLines(prompt) {
  if (typeof prompt !== 'string' || !prompt) return []
  const lines = []
  const re = /<d>([\s\S]*?)<\/d>/gi
  let match = re.exec(prompt)
  while (match) {
    const cleaned = String(match[1] || '').replace(/^\s*\[[^\]]+\]\s*/, '').trim()
    if (cleaned) lines.push(cleaned)
    match = re.exec(prompt)
  }
  return lines
}

export function stripDialogueTags(prompt) {
  if (typeof prompt !== 'string' || !prompt) return ''
  return prompt.replace(/<d>[\s\S]*?<\/d>/gi, ' ')
}

export function extractPictureRefs(prompt) {
  if (typeof prompt !== 'string' || !prompt) return []
  const refs = new Set()
  const re = /<Picture\s+(\d+)\s*>/gi
  let match = re.exec(prompt)
  while (match) {
    const n = Number(match[1])
    if (Number.isInteger(n)) refs.add(n)
    match = re.exec(prompt)
  }
  return [...refs].sort((a, b) => a - b)
}

export function normalizeSpeechText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fffa-z0-9]/g, '')
}

export function countSpokenUnits(text) {
  const raw = String(text || '')
  const hanCount = (raw.match(/[\u4e00-\u9fff]/g) || []).length
  const latinTokens = raw.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []
  return Math.round(hanCount + (latinTokens.length * 1.5))
}

export function snapToH3Grid(seconds) {
  for (const slot of MINIMAX_H3_GRID) {
    if (slot >= seconds - 0.01) return slot
  }
  return MINIMAX_H3_GRID[MINIMAX_H3_GRID.length - 1]
}

export function estimateShotTiming(dialogueLines, cutMode = 'hard_cut') {
  const lines = Array.isArray(dialogueLines) ? dialogueLines.filter((item) => typeof item === 'string' && item.trim()) : []
  const spokenChars = lines.reduce((sum, line) => sum + countSpokenUnits(line), 0)
  const dialogueTurns = lines.length
  if (spokenChars === 0) {
    return {
      spokenChars: 0,
      dialogueTurns: 0,
      recommendedSec: cutMode === 'multi_shot' ? 6.58 : 4.46,
      minSec: cutMode === 'multi_shot' ? 5.0 : 2.5,
      maxSec: cutMode === 'multi_shot' ? 11.0 : 8.0,
    }
  }
  const speechSec = spokenChars / 3.5
  const turnPauseSec = 0.45 * Math.max(0, dialogueTurns - 1)
  const idealSec = 0.9 + speechSec + turnPauseSec + 0.9
  const recommendedSec = snapToH3Grid(idealSec)
  const minSec = Number(Math.max(3.5, 0.5 + (spokenChars / 4.6) + (0.25 * Math.max(0, dialogueTurns - 1)) + 0.4).toFixed(2))
  const maxSec = Number(Math.min(15.0, Math.max(recommendedSec + 3.2, 1.4 + (spokenChars / 2.3) + (0.7 * Math.max(0, dialogueTurns - 1)) + 2.0)).toFixed(2))
  return {
    spokenChars,
    dialogueTurns,
    recommendedSec,
    minSec,
    maxSec,
  }
}

function lcsLength(a, b) {
  if (!a || !b) return 0
  const m = a.length
  const n = b.length
  let prev = new Array(n + 1).fill(0)
  let curr = new Array(n + 1).fill(0)
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      if (a[i - 1] === b[j - 1]) curr[j] = prev[j - 1] + 1
      else curr[j] = Math.max(prev[j], curr[j - 1])
    }
    const swap = prev
    prev = curr
    curr = swap
    curr.fill(0)
  }
  return prev[n]
}

export function evaluateAudioQa(expectedLines, asrSegments) {
  const lines = Array.isArray(expectedLines) ? expectedLines.filter((item) => typeof item === 'string' && item.trim()) : []
  const segments = Array.isArray(asrSegments) ? asrSegments.filter((seg) => seg && typeof seg.text === 'string' && seg.text.trim()) : []
  const expectedText = lines.join(' ').trim()
  const asrText = segments.map((seg) => seg.text.trim()).join(' ').trim()
  const expNorm = normalizeSpeechText(expectedText)
  const asrNorm = normalizeSpeechText(asrText)
  const speechStart = segments.length ? Number(segments[0].start) : null
  const speechEnd = segments.length ? Number(segments[segments.length - 1].end) : null

  if (!expNorm.length) {
    const status = asrNorm.length <= 2 ? 'pass' : asrNorm.length <= 5 ? 'warn' : 'fail'
    return {
      status,
      expectedText,
      asrText,
      charRecall: 1,
      extraRatio: asrNorm.length,
      speechStart,
      speechEnd,
      segmentCount: segments.length,
    }
  }

  const lcs = lcsLength(expNorm, asrNorm)
  const charRecall = Number((lcs / expNorm.length).toFixed(3))
  const extraRatio = Number((Math.max(0, asrNorm.length - lcs) / expNorm.length).toFixed(3))
  let status = 'warn'
  if (asrNorm.length === 0 || charRecall < 0.35 || extraRatio > 0.85) status = 'fail'
  else if (charRecall >= 0.55 && extraRatio <= 0.6) status = 'pass'

  return {
    status,
    expectedText,
    asrText,
    charRecall,
    extraRatio,
    speechStart,
    speechEnd,
    segmentCount: segments.length,
  }
}

export function resolveAsrPython() {
  const envPy = String(process.env.MEDIA_STUDIO_ASR_PYTHON || '').trim()
  if (envPy && existsSync(envPy)) return envPy
  const cachedPy = path.join(homedir(), '.cache', 'media-studio-asr', 'bin', 'python')
  if (existsSync(cachedPy)) return cachedPy
  return ''
}

export function transcribeMediaFile(mediaPath, options = {}) {
  if (options.skipAsr === true || process.env.MEDIA_STUDIO_SKIP_ASR === '1') {
    return { ok: false, skipped: true, reason: 'skip-asr', text: '', segments: [] }
  }
  const pyBin = resolveAsrPython()
  if (!pyBin) {
    return { ok: false, skipped: true, reason: 'asr-python-not-installed', text: '', segments: [] }
  }
  const modelName = typeof options.model === 'string' && options.model.trim() ? options.model.trim() : (process.env.MEDIA_STUDIO_ASR_MODEL || 'small')
  const scriptPath = path.join(SCRIPT_DIR, 'transcribe_audio.py')
  try {
    const stdout = execFileSync(pyBin, [scriptPath, mediaPath, modelName], {
      encoding: 'utf8',
      timeout: options.timeoutMs || 120000,
    })
    const line = stdout.trim().split('\n').pop() || '{}'
    const parsed = JSON.parse(line)
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'invalid-asr-json', text: '', segments: [] }
    }
    return {
      ok: Boolean(parsed.ok),
      error: parsed.error || '',
      language: parsed.language || 'zh',
      duration: Number(parsed.duration) || 0,
      text: typeof parsed.text === 'string' ? parsed.text : '',
      segments: Array.isArray(parsed.segments) ? parsed.segments : [],
    }
  } catch (error) {
    return {
      ok: false,
      error: String(error?.message || error).slice(0, 300),
      text: '',
      segments: [],
    }
  }
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value))
}

export function alignCuesToAsr(shotSpans, scriptedCues, asrByShot) {
  const cuesByShot = new Map()
  for (const cue of Array.isArray(scriptedCues) ? scriptedCues : []) {
    const shotId = String(cue?.shot || '').trim()
    const text = String(cue?.text || '').trim()
    if (!shotId || !text) continue
    if (!cuesByShot.has(shotId)) cuesByShot.set(shotId, [])
    cuesByShot.get(shotId).push(cue)
  }

  const alignedCues = []
  let asrCount = 0
  let fallbackCount = 0
  let cursor = 0

  for (const span of Array.isArray(shotSpans) ? shotSpans : []) {
    const shotId = String(span?.id || '')
    const dur = Math.max(0.2, Number(span?.duration) || 0.2)
    const shotStart = cursor
    const shotEnd = cursor + dur
    cursor = shotEnd

    const shotCues = cuesByShot.get(shotId) || []
    if (!shotCues.length) continue

    const rawSegs = asrByShot instanceof Map ? (asrByShot.get(shotId) || []) : (asrByShot?.[shotId] || [])
    const validSegs = (Array.isArray(rawSegs) ? rawSegs : [])
      .filter((seg) => seg && Number.isFinite(Number(seg.start)) && Number.isFinite(Number(seg.end)) && Number(seg.end) > Number(seg.start) && String(seg.text || '').trim())
      .sort((a, b) => Number(a.start) - Number(b.start))

    if (validSegs.length > 0) {
      if (shotCues.length === 1) {
        const relStart = clamp(Number(validSegs[0].start) - 0.04, 0.04, Math.max(0.04, dur - 0.35))
        const relEnd = clamp(Number(validSegs[validSegs.length - 1].end) + 0.08, Math.min(dur - 0.04, relStart + 0.35), dur - 0.04)
        alignedCues.push({
          shot: shotId,
          start: Number((shotStart + relStart).toFixed(3)),
          end: Number((shotStart + relEnd).toFixed(3)),
          relStart: Number(relStart.toFixed(3)),
          relEnd: Number(relEnd.toFixed(3)),
          text: String(shotCues[0].text).trim(),
          syncSource: 'asr_aligned',
        })
        asrCount += 1
      } else if (validSegs.length === shotCues.length) {
        let prevEnd = 0.04
        for (let i = 0; i < shotCues.length; i += 1) {
          const seg = validSegs[i]
          const relStart = clamp(Math.max(prevEnd, Number(seg.start) - 0.03), 0.04, Math.max(0.04, dur - 0.25))
          const relEnd = clamp(Number(seg.end) + 0.06, Math.min(dur - 0.04, relStart + 0.25), dur - 0.04)
          prevEnd = relEnd
          alignedCues.push({
            shot: shotId,
            start: Number((shotStart + relStart).toFixed(3)),
            end: Number((shotStart + relEnd).toFixed(3)),
            relStart: Number(relStart.toFixed(3)),
            relEnd: Number(relEnd.toFixed(3)),
            text: String(shotCues[i].text).trim(),
            syncSource: 'asr_aligned',
          })
          asrCount += 1
        }
      } else {
        const winStart = clamp(Number(validSegs[0].start) - 0.03, 0.04, Math.max(0.04, dur - 0.4))
        const winEnd = clamp(Number(validSegs[validSegs.length - 1].end) + 0.06, Math.min(dur - 0.04, winStart + 0.35), dur - 0.04)
        const totalWindow = Math.max(0.3, winEnd - winStart)
        const weights = shotCues.map((cue) => Math.max(1, countSpokenUnits(cue.text)))
        const totalWeight = weights.reduce((a, b) => a + b, 0)
        const allWords = []
        for (const seg of validSegs) {
          if (Array.isArray(seg.words) && seg.words.length) {
            for (const w of seg.words) {
              if (Number.isFinite(Number(w?.start)) && Number.isFinite(Number(w?.end))) {
                allWords.push({ start: Number(w.start), end: Number(w.end) })
              }
            }
          }
        }
        let acc = 0
        let prevEnd = winStart
        for (let i = 0; i < shotCues.length; i += 1) {
          acc += weights[i]
          const frac = acc / totalWeight
          let relEnd = i === shotCues.length - 1 ? winEnd : winStart + (totalWindow * frac)
          if (i < shotCues.length - 1 && allWords.length >= shotCues.length) {
            const wordIdx = Math.min(allWords.length - 1, Math.max(0, Math.round(allWords.length * frac) - 1))
            const snapped = allWords[wordIdx].end
            if (snapped > prevEnd + 0.25 && snapped < winEnd - 0.25) relEnd = snapped
          }
          const relStart = prevEnd
          relEnd = clamp(relEnd, Math.min(dur - 0.04, relStart + 0.25), dur - 0.04)
          prevEnd = relEnd
          alignedCues.push({
            shot: shotId,
            start: Number((shotStart + relStart).toFixed(3)),
            end: Number((shotStart + relEnd).toFixed(3)),
            relStart: Number(relStart.toFixed(3)),
            relEnd: Number(relEnd.toFixed(3)),
            text: String(shotCues[i].text).trim(),
            syncSource: 'asr_aligned',
          })
          asrCount += 1
        }
      }
      continue
    }

    for (const cue of shotCues) {
      const rawStart = cue.rel_start ?? cue.relStart ?? cue.start ?? cue.startSec ?? cue.in
      const rawEnd = cue.rel_end ?? cue.relEnd ?? cue.end ?? cue.endSec ?? cue.out
      const relStart = clamp(Number(rawStart ?? 0.2), 0, Math.max(0, dur - 0.25))
      const parsedEnd = Number(rawEnd ?? Math.max(relStart + 1, dur - 0.15))
      const relEnd = clamp(parsedEnd, Math.min(dur - 0.04, relStart + 0.35), dur - 0.04)
      alignedCues.push({
        shot: shotId,
        start: Number((shotStart + relStart).toFixed(3)),
        end: Number((shotStart + relEnd).toFixed(3)),
        relStart: Number(relStart.toFixed(3)),
        relEnd: Number(relEnd.toFixed(3)),
        text: String(cue.text).trim(),
        syncSource: 'static_fallback',
      })
      fallbackCount += 1
    }
  }

  let speechSyncMode = 'none'
  if (asrCount > 0 && fallbackCount === 0) speechSyncMode = 'asr_aligned'
  else if (asrCount > 0 && fallbackCount > 0) speechSyncMode = 'partial_asr'
  else if (fallbackCount > 0) speechSyncMode = 'static_fallback'

  return { alignedCues, speechSyncMode }
}
