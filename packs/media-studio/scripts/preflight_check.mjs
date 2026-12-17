import { mergeDirectorPacks, readStdin } from './gateway_client.mjs'
import { estimateShotTiming, extractDialogueLines, extractPictureRefs, stripDialogueTags } from './speech_timing.mjs'

const VALID_ROLES = new Set(['character', 'location', 'prop', 'still'])
const VALID_CUT_MODES = new Set(['hard_cut', 'multi_shot', 'long_take_continue'])
const CN_STYLE_RE = /[\u4e00-\u9fff].*(画质|质感|虚幻引擎|电影级|国漫|无水印|无字幕)/
const COLLAGE_SHEET_RE = /\b(character\s+sheet|casting\s+sheet|reference\s+sheet|model\s+sheet|turnaround\s+sheet|character\s+casting\s+sheet)\b/i
const QUOTED_CN_RE = /[“"「][^”"」\n]*[\u4e00-\u9fff][^”"」\n]*[”"」]/
const HAN_RE = /[\u4e00-\u9fff]/
const POCKET_CLIP_RE = /\b(tucks?|slips?|stuffs?|slides?)\b[^.\n]{0,45}\b(inside|into)\b[^.\n]{0,25}\b(inner|breast|suit|coat|jacket)\s+pocket\b/i
const PROP_SUMMON_RE = /\b(pulls?|draws?|reaches?)\b[^.\n]{0,45}\b(from|out\s+of)\b[^.\n]{0,25}\b(pocket|drawer|off-screen|box)\b/i
const NIGHT_WORD_RE = /\b(night|midnight|nighttime|late\s+evening)\b/i
const EXTERIOR_VIEW_RE = /\b(deck|harbor|street|courtyard|rooftop|window|balcony|exterior|outside|sky|gangway)\b/i
const DARK_SKY_LOCK_RE = /\b(pitch-black|dark\s+sky|night\s+sky|midnight\s+sky|zero\s+daylight|no\s+daylight)\b/i

async function main() {
  const raw = await readStdin()
  let payload = {}
  try { payload = JSON.parse(raw || '{}') } catch {}
  const node = payload.node && typeof payload.node === 'object' ? payload.node : {}
  const data = node.data && typeof node.data === 'object' ? node.data : {}
  const inputs = Array.isArray(payload.inputs) ? payload.inputs : []
  const merged = mergeDirectorPacks(inputs)
  const scriptDraft = inputs.find((item) => item?.type === 'script-draft') || null
  const epPlan = inputs.find((item) => item?.type === 'episode-plan') || null

  const errors = [...merged.parseErrors]
  const warnings = []

  if (merged.packCount === 0) {
    errors.push('Missing upstream director-pack node.')
  }
  for (const dup of merged.duplicateShots) {
    errors.push(`Duplicate shot ID "${dup}" across merged director-pack cards.`)
  }

  const assets = merged.assets
  const shots = merged.shots
  const cues = merged.cues

  const requireStructured = data.requireStructured !== false
  if (merged.packCount > 0 && requireStructured && !Object.keys(assets).length) {
    errors.push('director-pack.data.assetsJson must be a non-empty JSON object keyed by asset node ID.')
  }
  if (merged.packCount > 0 && requireStructured && !Object.keys(shots).length) {
    errors.push('director-pack.data.shotsJson must be a non-empty JSON object keyed by shot node ID.')
  }

  const assetIds = new Set()
  for (const [id, spec] of Object.entries(assets)) {
    assetIds.add(id)
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      errors.push(`Asset ${id} must be an object.`)
      continue
    }
    if (typeof spec.prompt !== 'string' || spec.prompt.trim().length < 12) {
      errors.push(`Asset ${id} prompt is missing or too short.`)
    } else if (COLLAGE_SHEET_RE.test(spec.prompt)) {
      errors.push(`Asset ${id} prompt contains multi-panel collage trigger ("casting/character/reference sheet"); describe a single centered studio portrait of one subject instead.`)
    }
    if (spec.assetRole && !VALID_ROLES.has(spec.assetRole)) {
      errors.push(`Asset ${id} has invalid assetRole "${spec.assetRole}".`)
    }
  }

  const shotIds = new Set(Object.keys(shots))
  let continuationCount = 0
  const durations = []
  let totalDurationSec = 0
  let hasDialogue = false
  const dialogueShots = new Set()
  const shotTimingEstimates = {}

  for (const [id, spec] of Object.entries(shots)) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      errors.push(`Shot ${id} must be an object.`)
      continue
    }
    const prompt = typeof spec.prompt === 'string' ? spec.prompt.trim() : ''
    if (prompt.length < 16) errors.push(`Shot ${id} prompt is missing or too short.`)

    const dialogueLines = extractDialogueLines(prompt)
    const nonDialogue = stripDialogueTags(prompt)
    if (dialogueLines.length > 0) {
      hasDialogue = true
      dialogueShots.add(id)
    }

    if (CN_STYLE_RE.test(prompt.slice(0, 64))) {
      errors.push(`Shot ${id} starts with Chinese visual-style boilerplate; write visual directions in English and wrap spoken Mandarin strictly in <d>[Chinese] ... </d> tags.`)
    } else if (QUOTED_CN_RE.test(nonDialogue)) {
      errors.push(`Shot ${id} places Chinese dialogue in quotation marks instead of <d>[Chinese] ... </d> tags; MiniMax H3 renders quoted text as burned-in captions.`)
    } else if (HAN_RE.test(nonDialogue)) {
      errors.push(`Shot ${id} contains non-dialogue Chinese text outside <d>...</d> tags; write all visual action and camera directions in English so MiniMax H3 does not read stage directions aloud as gibberish.`)
    }

    const cutMode = typeof spec.cutMode === 'string' ? spec.cutMode : 'hard_cut'
    if (!VALID_CUT_MODES.has(cutMode)) {
      errors.push(`Shot ${id} has invalid cutMode "${cutMode}".`)
    }

    const timing = estimateShotTiming(dialogueLines, cutMode)
    const duration = Number(spec.duration)
    if (!Number.isFinite(duration) || duration < 1 || duration > 15) {
      errors.push(`Shot ${id} duration (${spec.duration}) must be within 1..15 seconds.`)
    } else {
      durations.push(duration)
      totalDurationSec += duration
      if (cutMode === 'multi_shot' && duration < 5) {
        errors.push(`Shot ${id} uses multi_shot with duration ${duration}s (< 5s).`)
      }
      if (timing.spokenChars > 38) {
        errors.push(`Shot ${id} packs ${timing.spokenChars} spoken characters into one clip (max 38); split across two shots for natural pacing.`)
      }
      if (timing.dialogueTurns > 2) {
        errors.push(`Shot ${id} has ${timing.dialogueTurns} dialogue turns (max 2 per clip); use shot-reverse-shot hard cuts instead.`)
      }
      if (timing.spokenChars > 0) {
        if (duration < timing.minSec) {
          errors.push(`Shot ${id} duration ${duration}s is too short for ${timing.spokenChars} spoken characters (need >= ${timing.minSec}s; recommended ${timing.recommendedSec}s).`)
        } else if (duration > timing.maxSec) {
          errors.push(`Shot ${id} duration ${duration}s is too long for ${timing.spokenChars} spoken characters (max ${timing.maxSec}s; recommended ${timing.recommendedSec}s) and risks dead air or hallucinated speech.`)
        }
      }
    }

    shotTimingEstimates[id] = {
      spokenChars: timing.spokenChars,
      dialogueTurns: timing.dialogueTurns,
      declaredSec: Number.isFinite(duration) ? duration : 0,
      minSec: timing.minSec,
      recommendedSec: timing.recommendedSec,
      maxSec: timing.maxSec,
    }

    const refs = Array.isArray(spec.refs) ? spec.refs : []
    if (refs.length > 3) {
      errors.push(`Shot ${id} binds ${refs.length} reference images (max 3).`)
    }
    for (const ref of refs) {
      if (assetIds.size && !assetIds.has(ref)) {
        errors.push(`Shot ${id} references unknown asset "${ref}".`)
      }
    }

    const picRefs = extractPictureRefs(prompt)
    for (const picIndex of picRefs) {
      if (picIndex < 1 || picIndex > refs.length) {
        errors.push(`Shot ${id} references <Picture ${picIndex}> but only binds ${refs.length} reference image(s).`)
      }
    }
    if (cutMode !== 'long_take_continue' && refs.length > 0 && picRefs.length === 0) {
      warnings.push(`Shot ${id} binds ${refs.length} reference image(s) without mentioning <Picture 1>; bind subjects explicitly to prevent identity swaps.`)
    }
    if (!/overall_soundscape\s*:/i.test(prompt) || !/non_diegetic_music\s*:/i.test(prompt)) {
      warnings.push(`Shot ${id} omits overall_soundscape or non_diegetic_music section; explicit Context IR audio boundaries reduce hallucinated narration.`)
    }
    if (POCKET_CLIP_RE.test(nonDialogue)) {
      warnings.push(`Shot ${id} tucks an object into a jacket/coat pocket mid-shot, which often clips through fabric in video diffusion; stage the prop visibly on a table or already held in hand instead.`)
    }
    if (PROP_SUMMON_RE.test(nonDialogue)) {
      warnings.push(`Shot ${id} pulls a prop from a pocket, drawer, or off-screen container mid-shot, which can cause props to pop into hands out of thin air; start with the prop visible on a surface/in hand or use a macro insert cut.`)
    }
    if (NIGHT_WORD_RE.test(nonDialogue) && EXTERIOR_VIEW_RE.test(nonDialogue) && !DARK_SKY_LOCK_RE.test(nonDialogue)) {
      warnings.push(`Shot ${id} depicts a night exterior/window view without an explicit dark-sky lock; add "pitch-black midnight sky, strictly zero daylight" to prevent day/night sky flips.`)
    }

    if (cutMode === 'long_take_continue') {
      continuationCount += 1
      const src = typeof spec.continueFrom === 'string' ? spec.continueFrom.trim() : ''
      if (!src || !shotIds.has(src) || src === id) {
        errors.push(`Shot ${id} uses long_take_continue without a valid upstream continueFrom shot ID.`)
      }
    }
  }

  const maxContinuations = Math.max(2, merged.packCount * 2)
  if (continuationCount > maxContinuations) {
    errors.push(`Episode declares ${continuationCount} long_take_continue shots (max ${maxContinuations}); use native multi_shot or hard_cut instead of static tail-frame chaining.`)
  }

  const productionScope = merged.productionScope || epPlan?.data?.productionScope || ''
  if (productionScope === 'full_episode' && totalDurationSec > 0 && totalDurationSec < 180) {
    warnings.push(`productionScope is full_episode but total planned duration is only ${totalDurationSec.toFixed(1)}s (< 180s / 3 min); expand into a complete 3-10+ min multi-scene episode or switch scope to scene_demo.`)
  }

  const dialogueCharCounts = Object.values(shotTimingEstimates).filter((t) => t.spokenChars > 0).map((t) => t.spokenChars)
  if (dialogueCharCounts.length >= 3) {
    const avgSpoken = dialogueCharCounts.reduce((a, b) => a + b, 0) / dialogueCharCounts.length
    if (avgSpoken < 9) {
      warnings.push(`Dialogue shots average only ${avgSpoken.toFixed(1)} spoken chars (< 9); expand lines into complete natural exchanges so viewers follow story context and cause-and-effect clearly.`)
    }
  }
  if (shotIds.size >= 8 && (dialogueShots.size / shotIds.size) > 0.88) {
    warnings.push(`${dialogueShots.size}/${shotIds.size} shots are talking-head dialogue clips (>88%); include 12-20% punchy silent shock, reaction, and clue-insert shots for short-drama pacing.`)
  }
  const orderedShotIds = [...shotIds]
  if (orderedShotIds.length >= 8) {
    const firstSilent = !dialogueShots.has(orderedShotIds[0])
    const secondSilent = !dialogueShots.has(orderedShotIds[1])
    const firstDur = Number(shots[orderedShotIds[0]]?.duration || 0)
    if ((firstSilent && secondSilent) || (firstSilent && firstDur > 4.5)) {
      warnings.push(`Opening shots (${orderedShotIds[0]}, ${orderedShotIds[1]}) open slowly without an immediate 0-3s dialogue/crisis hook; drop directly into active conflict or threat in Shot 1 for short-drama retention.`)
    }
  }

  if (durations.length >= 4) {
    const freq = new Map()
    for (const d of durations) freq.set(d, (freq.get(d) || 0) + 1)
    const maxSame = Math.max(...freq.values())
    if (maxSame / durations.length > 0.75) {
      warnings.push('Over 75% of shots share the same duration; vary clip pacing for stronger editorial rhythm.')
    }
  }

  const cueCount = cues.length
  const cuedShots = new Set()
  if (cueCount > 0) {
    for (let i = 0; i < cues.length; i += 1) {
      const cue = cues[i]
      const shotId = String(cue?.shot || cue?.shotId || cue?.shot_id || '')
      if (!shotIds.has(shotId)) {
        errors.push(`Subtitle cue #${i + 1} references unknown shot "${shotId}".`)
        continue
      }
      cuedShots.add(shotId)
      const relStart = Number(cue?.rel_start ?? cue?.relStart ?? cue?.start ?? cue?.startSec ?? cue?.in)
      const relEnd = Number(cue?.rel_end ?? cue?.relEnd ?? cue?.end ?? cue?.endSec ?? cue?.out)
      const shotDur = Number(shots[shotId]?.duration || 0)
      if (!Number.isFinite(relStart) || !Number.isFinite(relEnd) || relStart < 0 || relEnd <= relStart) {
        errors.push(`Subtitle cue #${i + 1} on ${shotId} has invalid timing (${relStart}..${relEnd}); use numeric rel_start and rel_end in seconds.`)
      } else if (shotDur > 0 && relEnd > shotDur + 0.5) {
        errors.push(`Subtitle cue #${i + 1} on ${shotId} ends at ${relEnd}s beyond shot duration ${shotDur}s.`)
      }
    }
    for (const shotId of dialogueShots) {
      if (!cuedShots.has(shotId)) {
        warnings.push(`Dialogue shot ${shotId} has <d> spoken lines but no matching entry in cuesJson.`)
      }
    }
  } else if (hasDialogue) {
    warnings.push('Shots contain spoken dialogue but director-pack.data.cuesJson has no subtitle cues.')
  }

  if (scriptDraft && Number(scriptDraft.data?.aiClicheHits || 0) > 0) {
    warnings.push(`Upstream script-draft reports ${scriptDraft.data.aiClicheHits} AI cliche hits.`)
  }

  const verdict = errors.length === 0 ? 'pass' : 'fail'
  const shotTableLines = Object.entries(shots).map(([id, spec]) => {
    const lines = extractDialogueLines(spec?.prompt || '')
    const refs = Array.isArray(spec?.refs) ? spec.refs.join(',') : ''
    const mode = spec?.cutMode || 'hard_cut'
    const text = lines.length ? lines.join(' / ') : '(silent visual)'
    return `| ${id} | ${Number(spec?.duration || 0)}s | ${mode} | ${refs} | ${text} |`
  })
  const summaryLines = [
    `Preflight ${verdict.toUpperCase()}: ${merged.packCount} pack(s), ${assetIds.size} assets, ${shotIds.size} shots (${totalDurationSec.toFixed(1)}s, ${dialogueShots.size} dialogue / ${shotIds.size - dialogueShots.size} silent), ${cueCount} subtitle cues, ${errors.length} errors, ${warnings.length} warnings.`,
    ...(errors.length ? ['', '### Blocking Errors', ...errors.map((e) => `- ${e}`)] : []),
    ...(warnings.length ? ['', '### Advisory Warnings', ...warnings.map((w) => `- ${w}`)] : []),
    ...(shotTableLines.length ? ['', '### Merged Shot Digest', '| Shot | Dur | Mode | Refs | Spoken Line |', '|---|---|---|---|---|', ...shotTableLines] : []),
  ]

  process.stdout.write(`${JSON.stringify({
    ok: true,
    body: summaryLines.join('\n'),
    data: {
      ...data,
      verdict,
      errorCount: errors.length,
      warningCount: warnings.length,
      errors: errors.slice(0, 20),
      warnings: warnings.slice(0, 20),
    },
    output: {
      verdict,
      packCount: merged.packCount,
      assetCount: assetIds.size,
      shotCount: shotIds.size,
      dialogueShotCount: dialogueShots.size,
      silentShotCount: shotIds.size - dialogueShots.size,
      totalDurationSec: Number(totalDurationSec.toFixed(2)),
      cueCount,
      continuationCount,
      errorCount: errors.length,
      warningCount: warnings.length,
      shotTimingEstimates,
      errors,
      warnings,
    },
  })}\n`)
}

await main()
