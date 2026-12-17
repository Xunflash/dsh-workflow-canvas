import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { mergeDirectorPacks, readStdin, resolveArtifactFile, resolveDirectorCues, TINY_PNG_BASE64 } from './gateway_client.mjs'
import { alignCuesToAsr, extractDialogueLines, transcribeMediaFile } from './speech_timing.mjs'

function probeDuration(absPath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', absPath],
    { encoding: 'utf8', timeout: 20000 },
  )
  const parsed = JSON.parse(out)
  const streams = parsed.streams || []
  const video = streams.find((item) => item.codec_type === 'video') || {}
  return {
    duration: Number(parsed.format?.duration) || 0,
    hasAudio: streams.some((item) => item.codec_type === 'audio'),
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
  }
}

function fmtSrtTime(seconds) {
  const totalMs = Math.max(0, Math.round(seconds * 1000))
  const h = Math.floor(totalMs / 3600000)
  const m = Math.floor((totalMs % 3600000) / 60000)
  const s = Math.floor((totalMs % 60000) / 1000)
  const ms = totalMs % 1000
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`
}

function formatAlignedSrt(alignedCues) {
  const blocks = []
  let seq = 1
  for (const cue of alignedCues) {
    const text = String(cue?.text || '').trim()
    if (!text) continue
    blocks.push(`${seq}\n${fmtSrtTime(cue.start)} --> ${fmtSrtTime(cue.end)}\n${text}\n`)
    seq += 1
  }
  return blocks.join('\n')
}

function escapeSubPath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

function deriveCuesFromDirectorShots(inputs, shotSpans) {
  const merged = mergeDirectorPacks(inputs)
  const parsed = merged.shots
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const derived = []
  for (const span of shotSpans) {
    const spec = parsed[span.id]
    const lines = extractDialogueLines(spec?.prompt || '')
    if (!lines.length) continue
    const slice = Math.max(0.5, (span.duration - 0.6) / lines.length)
    for (let i = 0; i < lines.length; i += 1) {
      derived.push({
        shot: span.id,
        rel_start: Number((0.3 + (i * slice)).toFixed(2)),
        rel_end: Number((0.3 + ((i + 1) * slice) - 0.1).toFixed(2)),
        text: lines[i],
      })
    }
  }
  return derived
}

function loadShotAsrSegments(shotItem, normPath, skipAsr) {
  if (Array.isArray(shotItem.asrSegments) && shotItem.asrSegments.length) {
    return shotItem.asrSegments
  }
  const sidecarPath = shotItem.file.replace(/\.mp4$/i, '.asr.json')
  if (existsSync(sidecarPath)) {
    try {
      const parsed = JSON.parse(readFileSync(sidecarPath, 'utf8'))
      if (parsed?.ok && Array.isArray(parsed.segments)) return parsed.segments
    } catch {}
  }
  if (!skipAsr) {
    const fresh = transcribeMediaFile(normPath, { skipAsr })
    if (fresh.ok && Array.isArray(fresh.segments)) return fresh.segments
  }
  return []
}

async function main() {
  const raw = await readStdin()
  let payload = {}
  try { payload = JSON.parse(raw || '{}') } catch {}
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? path.resolve(payload.cwd) : process.cwd()
  const node = payload.node && typeof payload.node === 'object' ? payload.node : {}
  const data = node.data && typeof node.data === 'object' ? node.data : {}
  const inputs = Array.isArray(payload.inputs) ? payload.inputs : []
  const mode = data.mode === 'external' ? 'external' : 'synthetic'
  const aspectRatio = data.aspectRatio === '9:16' ? '9:16' : '16:9'
  const safeId = String(node.id || 'episode_master').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'episode_master'
  const relDir = '.theater-outputs'
  mkdirSync(path.join(cwd, relDir), { recursive: true })

  if (mode === 'synthetic') {
    const relPng = `${relDir}/${safeId}.png`
    const shotCount = inputs.filter((item) => item?.type === 'media-shot').length || inputs.length
    writeFileSync(path.join(cwd, relPng), Buffer.from(TINY_PNG_BASE64, 'base64'))
    process.stdout.write(`${JSON.stringify({
      ok: true,
      body: `Assembled synthetic master from ${shotCount} upstream shots.`,
      data: { ...data, mode, aspectRatio, durationSec: 5, masterUrl: relPng, contactSheetUrl: relPng },
      output: { artifactPath: relPng, clipCount: shotCount, speechSyncMode: 'none' },
    })}\n`)
    return
  }

  const shotInputs = inputs
    .filter((item) => item?.type === 'media-shot')
    .map((item) => ({
      id: item.id,
      cutMode: item?.data?.cutMode || item?.output?.cutMode || 'hard_cut',
      file: resolveArtifactFile(cwd, item),
      asrSegments: Array.isArray(item?.output?.asrSegments) ? item.output.asrSegments : null,
      audioQa: item?.output?.audioQa || null,
    }))
    .filter((item) => item.file && /\.mp4$/i.test(item.file))
    .sort((left, right) => left.id.localeCompare(right.id))

  if (!shotInputs.length) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: 'no-upstream-shots', detail: 'episode-master requires at least one rendered upstream media-shot .mp4.' })}\n`)
    return
  }

  const width = aspectRatio === '9:16' ? 1080 : 1920
  const height = aspectRatio === '9:16' ? 1920 : 1080
  const fps = 24
  const workDir = mkdtempSync(path.join(tmpdir(), 'canvas-master-'))

  try {
    const normPaths = []
    const shotSpans = []
    const joinModes = []
    const asrByShot = new Map()
    const audioQaSummary = []
    const skipAsr = data.skipAsr === true || process.env.MEDIA_STUDIO_SKIP_ASR === '1'

    for (let index = 0; index < shotInputs.length; index += 1) {
      const shot = shotInputs[index]
      const isContinuation = index > 0 && shot.cutMode === 'long_take_continue'
      if (index > 0) joinModes.push(isContinuation ? 'continuation' : 'hard_cut')
      const probed = probeDuration(shot.file)
      const normPath = path.join(workDir, `norm_${String(index + 1).padStart(3, '0')}.mp4`)
      const vfParts = [
        `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`,
        `fps=${fps}`,
        'setsar=1',
      ]
      if (isContinuation) vfParts.push('trim=start_frame=1,setpts=PTS-STARTPTS')
      vfParts.push('hqdn3d=1.2:1.2:3:3', 'cas=strength=0.08')

      const dur = Math.max(0.2, probed.duration)
      const fadeOutStart = Math.max(0, dur - 0.03)
      const nextIsContinuation = index + 1 < shotInputs.length && shotInputs[index + 1].cutMode === 'long_take_continue'
      let afChain = 'loudnorm=I=-16:TP=-1.5:LRA=11'
      if (!isContinuation) afChain += ',afade=t=in:st=0:d=0.025'
      if (!nextIsContinuation) afChain += `,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.025`

      const ffArgs = probed.hasAudio
        ? ['-y', '-loglevel', 'error', '-i', shot.file, '-vf', vfParts.join(','), '-af', afChain, '-c:v', 'libx264', '-preset', 'fast', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-movflags', '+faststart', normPath]
        : ['-y', '-loglevel', 'error', '-i', shot.file, '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000', '-shortest', '-map', '0:v:0', '-map', '1:a:0', '-vf', vfParts.join(','), '-c:v', 'libx264', '-preset', 'fast', '-crf', '17', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', '-movflags', '+faststart', normPath]
      execFileSync('ffmpeg', ffArgs, { timeout: 180000 })
      const normInfo = probeDuration(normPath)
      normPaths.push(normPath)
      shotSpans.push({ id: shot.id, cutMode: shot.cutMode, duration: Number(normInfo.duration.toFixed(3)) })
      const segs = loadShotAsrSegments(shot, normPath, skipAsr)
      if (segs.length) asrByShot.set(shot.id, segs)
      if (shot.audioQa) audioQaSummary.push({ shot: shot.id, ...shot.audioQa })
    }

    const relClean = `${relDir}/${safeId}_clean_1080p.mp4`
    const relFinal = `${relDir}/${safeId}_1080p.mp4`
    const relSrt = `${relDir}/${safeId}_subtitles.srt`
    const relSheet = `${relDir}/${safeId}_contact_sheet.png`
    const absClean = path.join(cwd, relClean)
    const absFinal = path.join(cwd, relFinal)
    const absSrt = path.join(cwd, relSrt)
    const absSheet = path.join(cwd, relSheet)

    const hasContinuation = joinModes.includes('continuation')
    const mergedPath = path.join(workDir, 'merged.mp4')
    if (hasContinuation && normPaths.length >= 2) {
      const vList = path.join(workDir, 'vconcat.txt')
      writeFileSync(vList, `${normPaths.map((file) => `file '${file}'`).join('\n')}\n`, 'utf8')
      const vOnly = path.join(workDir, 'v_only.mp4')
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', vList, '-an', '-c:v', 'copy', vOnly], { timeout: 90000 })
      const aInputs = []
      for (const file of normPaths) aInputs.push('-i', file)
      const filters = []
      let prev = '0:a'
      for (let index = 1; index < normPaths.length; index += 1) {
        const label = `a${index}`
        if (joinModes[index - 1] === 'continuation') filters.push(`[${prev}][${index}:a]acrossfade=d=${(1 / fps).toFixed(4)}:c1=tri:c2=tri[${label}]`)
        else filters.push(`[${prev}][${index}:a]concat=n=2:v=0:a=1[${label}]`)
        prev = label
      }
      const aOnly = path.join(workDir, 'a_only.m4a')
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...aInputs, '-filter_complex', filters.join(';'), '-map', `[${prev}]`, '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', aOnly], { timeout: 120000 })
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', vOnly, '-i', aOnly, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', mergedPath], { timeout: 90000 })
    } else {
      const listFile = path.join(workDir, 'concat.txt')
      writeFileSync(listFile, `${normPaths.map((file) => `file '${file}'`).join('\n')}\n`, 'utf8')
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', mergedPath], { timeout: 300000 })
    }
    copyFileSync(mergedPath, absClean)

    let cues = []
    if (typeof data.cuesJson === 'string' && data.cuesJson.trim()) {
      try {
        const parsedCues = JSON.parse(data.cuesJson)
        if (Array.isArray(parsedCues)) cues = parsedCues
      } catch {}
    } else if (existsSync(path.join(cwd, relDir, 'cues.json'))) {
      try {
        const parsedCues = JSON.parse(readFileSync(path.join(cwd, relDir, 'cues.json'), 'utf8'))
        if (Array.isArray(parsedCues)) cues = parsedCues
      } catch {}
    } else {
      cues = resolveDirectorCues(inputs)
    }
    if (!cues.length) {
      cues = deriveCuesFromDirectorShots(inputs, shotSpans)
    }

    const { alignedCues, speechSyncMode } = alignCuesToAsr(shotSpans, cues, asrByShot)
    const srtText = alignedCues.length ? formatAlignedSrt(alignedCues) : ''
    if (srtText.trim()) {
      writeFileSync(absSrt, srtText, 'utf8')
      const subtitleFormat = 'FontName=Source Han Sans SC,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00121212,BorderStyle=1,Outline=2,Shadow=1,MarginV=34,Alignment=2'
      execFileSync(
        'ffmpeg',
        ['-y', '-loglevel', 'error', '-i', absClean, '-vf', `subtitles='${escapeSubPath(absSrt)}':force_style='${subtitleFormat}'`, '-c:v', 'libx264', '-preset', 'fast', '-crf', '21', '-maxrate', '2000k', '-bufsize', '4000k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', absFinal],
        { timeout: 600000 },
      )
    } else {
      copyFileSync(absClean, absFinal)
    }

    const finalInfo = probeDuration(absFinal)
    const interval = Math.max(0.5, finalInfo.duration / 9)
    execFileSync(
      'ffmpeg',
      ['-y', '-loglevel', 'error', '-i', absFinal, '-vf', `fps=1/${interval.toFixed(3)},scale=640:-2,tile=3x3`, '-frames:v', '1', absSheet],
      { timeout: 60000 },
    )

    const durationSec = Number(finalInfo.duration.toFixed(3))
    process.stdout.write(`${JSON.stringify({
      ok: true,
      body: `Mastered ${durationSec}s 1080p cut (${shotInputs.length} clips, joins: ${joinModes.join(', ') || 'none'}, sync: ${speechSyncMode})`,
      data: { ...data, mode, aspectRatio, durationSec, masterUrl: relFinal, contactSheetUrl: relSheet },
      output: {
        artifactPath: relFinal,
        cleanPath: relClean,
        ...(srtText.trim() ? { srtPath: relSrt } : {}),
        contactSheetPath: relSheet,
        durationSec,
        shotSpans,
        joinModes,
        speechSyncMode,
        alignedCues,
        audioQaSummary,
      },
    })}\n`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

await main()
