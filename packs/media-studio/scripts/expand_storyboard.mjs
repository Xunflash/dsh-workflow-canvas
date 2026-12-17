import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeDirectorPacks, readStdin } from './gateway_client.mjs'

const CUT_MODES = new Set(['hard_cut', 'multi_shot', 'long_take_continue'])
const ASSET_ROLES = new Set(['character', 'location', 'prop', 'still'])
const ASSET_ASPECTS = new Set(['16:9', '9:16', '1:1', '3:4', '4:3'])
const SHOT_ASPECTS = new Set(['16:9', '9:16', '1:1'])
const STYLE_RESOLUTIONS = new Set(['720p', '1080p', '1k', '2k'])
const NODE_ID = /^(?=.{1,80}$)(?:[A-Za-z_][A-Za-z0-9_-]*|[0-9][A-Za-z0-9_-]*[A-Za-z][A-Za-z0-9_-]*)$/

function fail(error, detail) {
  return { ok: false, error, detail }
}

function plain(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function jsonText(value) {
  if (typeof value === 'string') return value
  if (value == null) return ''
  return JSON.stringify(value)
}

function yamlText(value) {
  const text = String(value ?? '')
  if (!text || /[:#\n\r[\],{}]/.test(text) || /^\s|\s$/.test(text) || /^(?:true|false|null|~|-?\d+(?:\.\d+)?)$/.test(text)) return JSON.stringify(text)
  return text
}

function needsEncoded(text) {
  if (!text) return false
  if (/^\n|\n$/.test(text)) return true
  return /^##[ \t]+(?:types|edges|roles|graph|@[A-Za-z0-9_{}*.-]+)/m.test(text) || /^(?:```+|~~~+)/m.test(text)
}

function titleOf(spec, fallback) {
  const raw = spec?.title || spec?.name || spec?.label
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 120)
  return fallback
}

function nodeId(value, label) {
  const id = String(value ?? '').trim()
  if (!NODE_ID.test(id)) return fail('invalid-id', `Invalid ${label} ${JSON.stringify(value ?? '')}.`)
  return { ok: true, id }
}

function normalizeEntry(entry) {
  if (!plain(entry)) return fail('invalid-storyboard', 'Director pack must be an object.')
  const checked = nodeId(entry.id, 'director pack id')
  if (!checked.ok) return checked
  const source = plain(entry.data) ? entry.data : entry
  const data = {
    assetsJson: jsonText(source.assetsJson),
    shotsJson: jsonText(source.shotsJson),
    cuesJson: jsonText(source.cuesJson),
  }
  if (source.productionScope === 'scene_demo' || source.productionScope === 'full_episode') data.productionScope = source.productionScope
  return { ok: true, pack: { id: checked.id, type: 'director-pack', data } }
}

function listedPacks(spec) {
  if (Array.isArray(spec)) return spec
  if (!plain(spec)) return null
  for (const key of ['packs', 'directorPacks', 'nodes', 'inputs']) {
    if (Array.isArray(spec[key])) return spec[key]
  }
  if (plain(spec.packs)) {
    return Object.entries(spec.packs).map(([id, value]) => ({ id, ...(plain(value) ? value : { data: value }) }))
  }
  const direct = Object.keys(spec).filter((key) => key === 'dir_assets' || /^dir_s\d+$/.test(key))
  if (!direct.length) return null
  direct.sort((left, right) => {
    if (left === 'dir_assets') return -1
    if (right === 'dir_assets') return 1
    return left.localeCompare(right, undefined, { numeric: true })
  })
  return direct.map((id) => ({ id, ...(plain(spec[id]) ? spec[id] : { data: spec[id] }) }))
}

function storyboardPacks(spec, options) {
  const listed = listedPacks(spec)
  if (listed) {
    const packs = []
    const seen = new Set()
    for (const entry of listed) {
      const normalized = normalizeEntry(entry)
      if (!normalized.ok) return normalized
      if (seen.has(normalized.pack.id)) return fail('duplicate-id', `Duplicate director pack id ${JSON.stringify(normalized.pack.id)}.`)
      seen.add(normalized.pack.id)
      packs.push(normalized.pack)
    }
    return { ok: true, packs }
  }
  if (!plain(spec)) return fail('invalid-storyboard', 'Storyboard spec must be an object or a list of director packs.')
  const scene = nodeId(options.sceneId || 'dir_s1', 'scene id')
  if (!scene.ok) return scene
  if (scene.id === 'dir_assets') return fail('duplicate-id', 'Scene id collides with dir_assets.')
  return {
    ok: true,
    packs: [
      normalizeEntry({ id: 'dir_assets', data: { assetsJson: spec.assetsJson, shotsJson: '', cuesJson: '' } }).pack,
      normalizeEntry({ id: scene.id, data: { assetsJson: '', shotsJson: spec.shotsJson, cuesJson: spec.cuesJson, productionScope: spec.productionScope } }).pack,
    ],
  }
}

const ASSET_ID_KEYS = ['id', 'assetId', 'asset_id', 'key']
const SHOT_ID_KEYS = ['id', 'shotId', 'shot_id', 'shot']

function mergeFailure(pack, merged) {
  if (!merged.parseErrors?.length) return null
  return fail('invalid-storyboard', `${pack.id}: ${merged.parseErrors.join(' ')}`)
}

function duplicateId(raw, idKeys, noun) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const ids = []
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!plain(item)) return fail('invalid-storyboard', `${noun} entries must be JSON objects with an id.`)
      let key = ''
      for (const field of idKeys) {
        if (typeof item[field] === 'string' && item[field].trim()) {
          key = item[field].trim()
          break
        }
      }
      if (!key) return fail('invalid-storyboard', `${noun} entries must be JSON objects with an id.`)
      ids.push(key)
    }
  } else if (plain(parsed)) {
    ids.push(...Object.keys(parsed))
  } else {
    return fail('invalid-storyboard', `${noun} data must be a JSON object or an array of objects.`)
  }
  const seen = new Set()
  for (const id of ids) {
    if (seen.has(id)) return fail('duplicate-id', `Duplicate ${noun} id ${JSON.stringify(id)}.`)
    seen.add(id)
  }
  return null
}

function collectAssets(packs) {
  const assets = []
  const seen = new Set()
  for (const pack of packs) {
    const duplicate = duplicateId(pack.data.assetsJson, ASSET_ID_KEYS, 'asset')
    if (duplicate) return duplicate
    if (typeof pack.data.assetsJson !== 'string' || !pack.data.assetsJson.trim()) continue
    const merged = mergeDirectorPacks([{
      id: pack.id,
      type: 'director-pack',
      data: { assetsJson: pack.data.assetsJson, shotsJson: '', cuesJson: '' },
    }])
    const invalid = mergeFailure(pack, merged)
    if (invalid) return invalid
    for (const [id, spec] of Object.entries(merged.assets)) {
      if (seen.has(id)) return fail('duplicate-id', `Duplicate asset id ${JSON.stringify(id)}.`)
      const checked = nodeId(id, 'asset id')
      if (!checked.ok) return checked
      seen.add(id)
      assets.push({ id, packId: pack.id, spec })
    }
  }
  return { ok: true, assets }
}

function collectShots(packs) {
  const shots = []
  const seen = new Set()
  const cues = []
  for (const pack of packs) {
    const merged = mergeDirectorPacks([{
      id: pack.id,
      type: 'director-pack',
      data: { assetsJson: '', shotsJson: pack.data.shotsJson, cuesJson: pack.data.cuesJson },
    }])
    const duplicate = duplicateId(pack.data.shotsJson, SHOT_ID_KEYS, 'shot')
    if (duplicate) return duplicate
    const invalid = mergeFailure(pack, merged)
    if (invalid) return invalid
    if (merged.duplicateShots.length) {
      return fail('duplicate-id', `Duplicate shot id ${JSON.stringify(merged.duplicateShots[0])}.`)
    }
    for (const [id, spec] of Object.entries(merged.shots)) {
      if (seen.has(id)) return fail('duplicate-id', `Duplicate shot id ${JSON.stringify(id)}.`)
      const checked = nodeId(id, 'shot id')
      if (!checked.ok) return checked
      seen.add(id)
      shots.push({ id, sceneId: pack.id, spec })
    }
    cues.push(...merged.cues)
  }
  return { ok: true, shots, cues }
}

function assetData(asset, mode = 'synthetic') {
  const spec = plain(asset.spec) ? asset.spec : {}
  const role = typeof spec.assetRole === 'string' && spec.assetRole.trim() ? spec.assetRole.trim() : 'character'
  if (!ASSET_ROLES.has(role)) return fail('invalid-storyboard', `Asset ${asset.id} has invalid assetRole ${JSON.stringify(spec.assetRole)}.`)
  const aspect = typeof spec.aspectRatio === 'string' && spec.aspectRatio.trim() ? spec.aspectRatio.trim() : '1:1'
  if (!ASSET_ASPECTS.has(aspect)) return fail('invalid-storyboard', `Asset ${asset.id} has invalid aspectRatio ${JSON.stringify(spec.aspectRatio)}.`)
  return {
    ok: true,
    data: {
      mode,
      assetRole: role,
      aspectRatio: aspect,
      resolution: '1k',
      imageModel: 'moss-image',
      steps: 25,
      reuseExisting: true,
    },
  }
}

function cutModeOf(spec, id) {
  const raw = typeof spec.cutMode === 'string' && spec.cutMode.trim()
    ? spec.cutMode.trim()
    : typeof spec.cutType === 'string' && spec.cutType.trim()
      ? spec.cutType.trim()
      : 'hard_cut'
  if (!CUT_MODES.has(raw)) return fail('invalid-cut-mode', `Shot ${id} has invalid cutMode ${JSON.stringify(raw)}.`)
  return { ok: true, cutMode: raw }
}

function shotRefs(spec, id, assetIds) {
  if (spec.refs == null) return { ok: true, refs: [] }
  if (!Array.isArray(spec.refs)) return fail('invalid-storyboard', `Shot ${id} refs must be a list of asset ids.`)
  const refs = []
  const seen = new Set()
  for (const ref of spec.refs) {
    const name = typeof ref === 'string' ? ref.trim() : ''
    if (!name || !assetIds.has(name)) return fail('missing-asset', `Shot ${id} references unknown asset ${JSON.stringify(ref)}.`)
    if (seen.has(name)) return fail('duplicate-id', `Shot ${id} repeats asset ${JSON.stringify(name)}.`)
    seen.add(name)
    refs.push(name)
  }
  return { ok: true, refs }
}

function shotData(shot, cutMode, seed, aspectDefault, mode = 'synthetic') {
  const spec = shot.spec
  const aspect = typeof spec.aspectRatio === 'string' && spec.aspectRatio.trim() ? spec.aspectRatio.trim() : aspectDefault
  if (!SHOT_ASPECTS.has(aspect)) return fail('invalid-storyboard', `Shot ${shot.id} has invalid aspectRatio ${JSON.stringify(spec.aspectRatio)}.`)
  const duration = spec.duration == null || spec.duration === '' ? 5 : Number(spec.duration)
  if (!Number.isFinite(duration) || duration < 1 || duration > 15) {
    return fail('invalid-storyboard', `Shot ${shot.id} duration must be between 1 and 15 seconds.`)
  }
  return {
    ok: true,
    data: {
      mode,
      cutMode,
      duration,
      aspectRatio: aspect,
      resolution: '720p',
      shotModel: 'minimax-h3-hybrid',
      steps: 12,
      seed,
      reuseExisting: true,
      maxAutoRegen: 1,
      skipVisualQa: false,
    },
  }
}

function styleData(spec, options) {
  const from = plain(options.style) ? options.style : plain(spec?.style) ? spec.style : {}
  const aspect = ASSET_ASPECTS.has(from.aspectRatio) ? from.aspectRatio : '16:9'
  const resolution = STYLE_RESOLUTIONS.has(from.resolution) ? from.resolution : '1080p'
  const data = { aspectRatio: aspect, resolution }
  if (typeof from.palette === 'string' && from.palette.trim()) data.palette = from.palette.trim().slice(0, 160)
  return data
}

function link(from, to, type = '') {
  const edge = { from, to, role: 'source' }
  if (type) edge.type = type
  return edge
}

function section(id, text, flags = []) {
  const head = flags.length ? `## @${id} (${flags.join(', ')})` : `## @${id}`
  return `${head}\n${text}`
}

function payloadBlocks(node) {
  const blocks = []
  if (plain(node.data) && Object.keys(node.data).length) blocks.push(section(node.id, JSON.stringify(node.data, null, 2), ['data']))
  const text = typeof node.prompt === 'string' && node.prompt ? node.prompt : typeof node.body === 'string' && node.body ? node.body : ''
  if (!text) return blocks
  const encoded = needsEncoded(text)
  const flags = []
  if (node.body && !node.prompt) flags.push('body')
  if (encoded) flags.push('json')
  blocks.push(section(node.id, encoded ? JSON.stringify(text) : text, flags))
  return blocks
}

function emitGraphdown(graph) {
  const lines = [
    '---',
    `canvas: ${yamlText(graph.title)}`,
    'packs: [media-studio]',
    'auto_run: false',
    '---',
    '',
    '## graph',
    ...graph.nodes.map((node) => `${node.id}:${node.type} ${JSON.stringify(node.title || node.id)}${node.frozen ? ' (frozen)' : ''}`),
    ...graph.edges.map((edge) => edge.type ? `${edge.from} --${edge.type}--> ${edge.to}` : `${edge.from} -> ${edge.to}`),
  ]
  const payloads = graph.nodes.flatMap((node) => payloadBlocks(node))
  if (payloads.length) lines.push('', payloads.join('\n\n'))
  return `${lines.join('\n')}\n`
}

function expand(spec, options) {
  const built = storyboardPacks(spec, options)
  if (!built.ok) return built
  const assetsResult = collectAssets(built.packs)
  if (!assetsResult.ok) return assetsResult
  const shotsResult = collectShots(built.packs)
  if (!shotsResult.ok) return shotsResult
  if (!assetsResult.assets.length) return fail('empty-assets', 'Storyboard has no assets.')
  if (!shotsResult.shots.length) return fail('empty-shots', 'Storyboard has no shots.')

  const styleChecked = nodeId(options.styleId || 'style', 'style id')
  if (!styleChecked.ok) return styleChecked
  const masterChecked = nodeId(options.masterId || 'master', 'master id')
  if (!masterChecked.ok) return masterChecked
  const reserved = new Set([styleChecked.id, masterChecked.id, ...built.packs.map((pack) => pack.id)])
  if (reserved.size !== built.packs.length + 2) return fail('duplicate-id', 'Style, master, or director pack ids overlap.')

  const assetIds = new Set(assetsResult.assets.map((asset) => asset.id))
  for (const id of [...assetIds, ...shotsResult.shots.map((shot) => shot.id)]) {
    if (reserved.has(id)) return fail('duplicate-id', `Id ${JSON.stringify(id)} collides with a reserved graph node.`)
  }
  for (const shot of shotsResult.shots) {
    if (assetIds.has(shot.id)) return fail('duplicate-id', `Shot id ${JSON.stringify(shot.id)} collides with an asset id.`)
  }

  const style = styleData(spec, options)
  const mode = options.mode === 'external' ? 'external' : 'synthetic'
  const shotAspect = SHOT_ASPECTS.has(style.aspectRatio) ? style.aspectRatio : '16:9'
  const seedStart = options.seedStart == null ? 1 : options.seedStart
  if (!Number.isInteger(seedStart) || seedStart < 1 || seedStart > 2147483647) {
    return fail('invalid-storyboard', 'seedStart must be an integer from 1 to 2147483647.')
  }

  const nodes = []
  const edges = []
  const assets = []
  const shots = []

  nodes.push({
    id: styleChecked.id,
    type: 'style-guide',
    title: titleOf(plain(options.style) ? options.style : spec?.style, 'Style'),
    frozen: true,
    data: style,
    body: typeof style.palette === 'string' ? style.palette : 'Style guide.',
  })

  for (const pack of built.packs) {
    const ownedAssets = assetsResult.assets.filter((asset) => asset.packId === pack.id).length
    const ownedShots = shotsResult.shots.filter((shot) => shot.sceneId === pack.id).length
    const summary = [`${pack.id} locked`]
    if (ownedAssets) summary.push(`${ownedAssets} assets`)
    if (ownedShots) summary.push(`${ownedShots} shots`)
    nodes.push({
      id: pack.id,
      type: 'director-pack',
      title: titleOf(pack.data, pack.id),
      frozen: true,
      data: pack.data,
      body: `${summary.join(', ')}.`,
    })
  }

  for (const asset of assetsResult.assets) {
    const data = assetData(asset, mode)
    if (!data.ok) return data
    const prompt = typeof asset.spec?.prompt === 'string' ? asset.spec.prompt : ''
    nodes.push({
      id: asset.id,
      type: 'asset-frame',
      title: titleOf(asset.spec, asset.id),
      data: data.data,
      ...(prompt ? { prompt } : {}),
    })
    edges.push(link(styleChecked.id, asset.id, 'style-ref'))
    edges.push(link(asset.packId, asset.id))
    assets.push({ ...asset.spec, id: asset.id, packId: asset.packId, assetRole: data.data.assetRole, aspectRatio: data.data.aspectRatio })
  }

  for (let index = 0; index < shotsResult.shots.length; index += 1) {
    const shot = shotsResult.shots[index]
    const specShot = plain(shot.spec) ? shot.spec : {}
    const cut = cutModeOf(specShot, shot.id)
    if (!cut.ok) return cut
    const refs = shotRefs(specShot, shot.id, assetIds)
    if (!refs.ok) return refs
    const seed = seedStart + index
    if (seed > 2147483647) return fail('invalid-storyboard', `Seed for shot ${shot.id} exceeds 2147483647.`)
    const data = shotData(shot, cut.cutMode, seed, shotAspect, mode)
    if (!data.ok) return data
    const prompt = typeof specShot.prompt === 'string' ? specShot.prompt : ''
    nodes.push({
      id: shot.id,
      type: 'media-shot',
      title: titleOf(specShot, shot.id),
      data: data.data,
      ...(prompt ? { prompt } : {}),
    })
    edges.push(link(shot.sceneId, shot.id))
    edges.push(link(styleChecked.id, shot.id, 'style-ref'))
    for (const ref of refs.refs) edges.push(link(ref, shot.id, 'identity-ref'))
    if (index > 0) {
      const previous = shotsResult.shots[index - 1].id
      const continueFrom = typeof specShot.continueFrom === 'string' ? specShot.continueFrom.trim() : ''
      const type = cut.cutMode === 'long_take_continue' && (!continueFrom || continueFrom === previous) ? 'long-take-continue' : 'prev-frame'
      edges.push(link(previous, shot.id, type))
    }
    shots.push({ ...specShot, id: shot.id, sceneId: shot.sceneId, cutMode: cut.cutMode, refs: refs.refs })
  }

  const masterAspect = style.aspectRatio === '9:16' ? '9:16' : '16:9'
  nodes.push({
    id: masterChecked.id,
    type: 'episode-master',
    title: typeof options.masterTitle === 'string' && options.masterTitle.trim() ? options.masterTitle.trim().slice(0, 120) : 'Episode Master',
    data: {
      mode,
      aspectRatio: masterAspect,
      cuesJson: shotsResult.cues.length ? JSON.stringify(shotsResult.cues) : '',
    },
  })
  const scenes = []
  for (const shot of shotsResult.shots) {
    if (!scenes.includes(shot.sceneId)) scenes.push(shot.sceneId)
  }
  for (const sceneId of scenes) {
    edges.push(link(sceneId, masterChecked.id))
    for (const shot of shotsResult.shots) {
      if (shot.sceneId === sceneId) edges.push(link(shot.id, masterChecked.id))
    }
  }

  const graph = {
    title: typeof options.title === 'string' && options.title.trim()
      ? options.title.trim()
      : typeof spec?.title === 'string' && spec.title.trim()
        ? spec.title.trim()
        : 'Storyboard Production',
    nodes,
    edges,
  }
  return { ok: true, assets, shots, nodes, edges, graphdown: emitGraphdown(graph) }
}

export function expandStoryboardToGraph(spec, options = {}) {
  try {
    return expand(spec, plain(options) ? options : {})
  } catch (error) {
    return fail('invalid-storyboard', error?.message || 'Invalid storyboard.')
  }
}

function runningAsCli() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return path.resolve(entry) === fileURLToPath(import.meta.url)
  }
}

async function cli() {
  const raw = await readStdin()
  let spec
  try {
    spec = JSON.parse(raw || '')
  } catch (error) {
    process.stdout.write(`${JSON.stringify(fail('invalid-json', `Invalid JSON (${error.message}).`))}\n`)
    process.exitCode = 1
    return
  }
  const options = plain(spec) && plain(spec.options) ? spec.options : {}
  const result = expandStoryboardToGraph(spec, options)
  process.stdout.write(`${JSON.stringify(result)}\n`)
  if (!result.ok) process.exitCode = 1
}

if (runningAsCli()) await cli()
