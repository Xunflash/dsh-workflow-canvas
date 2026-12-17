import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { expandStoryboardToGraph } from '../packs/media-studio/scripts/expand_storyboard.mjs'
import { compileGraphdownToOrchestration } from '../src/canvas/graphdown.js'

const SCRIPT = fileURLToPath(new URL('../packs/media-studio/scripts/expand_storyboard.mjs', import.meta.url))

function nodeById(result, id) {
  return result.nodes.find((item) => item.id === id)
}

function edgesTo(result, id) {
  return result.edges.filter((item) => item.to === id)
}

function runCli(payload) {
  return spawnSync(process.execPath, [SCRIPT], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 20000,
  })
}

function arrayStoryboard() {
  return {
    title: 'Harbor Night',
    assetsJson: [
      { assetId: 'asset_lead', title: 'Lead', prompt: 'Lead portrait', assetRole: 'character', aspectRatio: '3:4' },
      { asset_id: 'loc_pier', title: 'Pier', prompt: 'Night pier', assetRole: 'location', aspectRatio: '16:9' },
    ],
    shotsJson: [
      { shotId: 's1_01', title: 'Establish', prompt: 'Wide establishing', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_pier', 'asset_lead'] },
      { shot_id: 's1_02', title: 'Continue', prompt: 'Tail continues', cutType: 'long_take_continue', duration: 6.6, continueFrom: 's1_01', refs: ['asset_lead'] },
      { id: 's1_03', title: 'Reverse', prompt: 'Reverse angle', cutType: 'multi_shot', duration: 8, refs: ['asset_lead', 'loc_pier'] },
    ],
    cuesJson: [{ shot: 's1_01', text: '别签。' }],
  }
}

test('array assets and shots expand with id aliases, H3 defaults, and ordered edges', () => {
  const result = expandStoryboardToGraph(arrayStoryboard())
  assert.equal(result.ok, true, result.detail)
  assert.deepEqual(result.assets.map((item) => item.id), ['asset_lead', 'loc_pier'])
  assert.deepEqual(result.shots.map((item) => item.id), ['s1_01', 's1_02', 's1_03'])
  assert.equal(result.shots[1].cutMode, 'long_take_continue')
  assert.equal(result.shots[2].cutMode, 'multi_shot')

  const lead = nodeById(result, 'asset_lead')
  assert.equal(lead.type, 'asset-frame')
  assert.deepEqual(lead.data, {
    mode: 'synthetic',
    assetRole: 'character',
    aspectRatio: '3:4',
    resolution: '1k',
    imageModel: 'moss-image',
    steps: 25,
    reuseExisting: true,
  })
  const pier = nodeById(result, 'loc_pier')
  assert.equal(pier.data.assetRole, 'location')
  assert.equal(pier.data.aspectRatio, '16:9')
  assert.equal(pier.data.resolution, '1k')
  assert.equal(pier.data.imageModel, 'moss-image')
  assert.equal(pier.data.steps, 25)
  assert.equal(pier.data.reuseExisting, true)

  for (const [index, id] of ['s1_01', 's1_02', 's1_03'].entries()) {
    const shot = nodeById(result, id)
    assert.equal(shot.type, 'media-shot')
    assert.equal(shot.data.shotModel, 'minimax-h3-hybrid')
    assert.equal(shot.data.steps, 12)
    assert.equal(shot.data.maxAutoRegen, 1)
    assert.equal(shot.data.skipVisualQa, false)
    assert.equal(shot.data.reuseExisting, true)
    assert.equal(shot.data.seed, index + 1)
    assert.equal(shot.data.resolution, '720p')
  }

  assert.deepEqual(edgesTo(result, 'asset_lead').map((item) => [item.from, item.type || item.role]), [
    ['style', 'style-ref'],
    ['dir_assets', 'source'],
  ])
  assert.deepEqual(edgesTo(result, 's1_01').map((item) => [item.from, item.type || item.role]), [
    ['dir_s1', 'source'],
    ['style', 'style-ref'],
    ['loc_pier', 'identity-ref'],
    ['asset_lead', 'identity-ref'],
  ])
  assert.deepEqual(edgesTo(result, 's1_02').map((item) => [item.from, item.type || item.role]), [
    ['dir_s1', 'source'],
    ['style', 'style-ref'],
    ['asset_lead', 'identity-ref'],
    ['s1_01', 'long-take-continue'],
  ])
  assert.equal(edgesTo(result, 's1_03').find((item) => item.from === 's1_02').type, 'prev-frame')
  assert.deepEqual(edgesTo(result, 's1_03').filter((item) => item.type === 'identity-ref').map((item) => item.from), ['asset_lead', 'loc_pier'])
  assert.deepEqual(edgesTo(result, 'master').map((item) => item.from), ['dir_s1', 's1_01', 's1_02', 's1_03'])
  assert.equal(nodeById(result, 'master').data.cuesJson.includes('别签'), true)

  const compiled = compileGraphdownToOrchestration(result.graphdown)
  assert.equal(compiled.ok, true, compiled.detail || compiled.error)
  const compiledShot = compiled.orchestration.nodes.find((item) => item.id === 's1_02')
  assert.equal(compiledShot.data.steps, 12)
  assert.equal(compiledShot.data.maxAutoRegen, 1)
  assert.equal(compiledShot.data.skipVisualQa, false)
  assert.equal(compiledShot.prompt, 'Tail continues')
  assert.equal(compiled.orchestration.edges.find((item) => item.from === 's1_01' && item.to === 's1_02').type, 'long-take-continue')
})

test('object-map packs keep scene ownership and use prev-frame when continuation does not match', () => {
  const result = expandStoryboardToGraph({
    title: 'Two Scenes',
    dir_assets: {
      assetsJson: {
        asset_mole: { prompt: 'Mole portrait', assetRole: 'character' },
        loc_bar: { prompt: 'Bar interior', assetRole: 'location', aspectRatio: '16:9' },
      },
    },
    dir_s2: {
      shotsJson: {
        s2_01: { prompt: 'Bar turn', cutMode: 'hard_cut', duration: 4, refs: ['loc_bar'] },
      },
    },
    dir_s1: {
      shotsJson: [
        { id: 's1_01', prompt: 'Deck walk', cutMode: 'hard_cut', duration: 5, refs: ['asset_mole'] },
        { shotId: 's1_02', prompt: 'Mismatch continue', cutType: 'long_take_continue', duration: 5, continueFrom: 'missing_prev', refs: ['asset_mole', 'loc_bar'] },
      ],
    },
  })
  assert.equal(result.ok, true, result.detail)
  assert.equal(result.shots.find((item) => item.id === 's1_01').sceneId, 'dir_s1')
  assert.equal(result.shots.find((item) => item.id === 's2_01').sceneId, 'dir_s2')
  assert.equal(nodeById(result, 'asset_mole').data.aspectRatio, '1:1')
  assert.equal(edgesTo(result, 's1_02').find((item) => item.from === 's1_01').type, 'prev-frame')
  assert.deepEqual(edgesTo(result, 's1_02').filter((item) => item.type === 'identity-ref').map((item) => item.from), ['asset_mole', 'loc_bar'])
  assert.deepEqual(edgesTo(result, 's2_01').map((item) => item.from), ['dir_s2', 'style', 'loc_bar', 's1_02'])
  assert.equal(edgesTo(result, 's2_01').find((item) => item.from === 's1_02').type, 'prev-frame')
  assert.deepEqual(edgesTo(result, 'master').map((item) => item.from), ['dir_s1', 's1_01', 's1_02', 'dir_s2', 's2_01'])
  const compiled = compileGraphdownToOrchestration(result.graphdown)
  assert.equal(compiled.ok, true, compiled.detail || compiled.error)
  assert.equal(compiled.orchestration.nodes.filter((item) => item.type === 'media-shot').length, 3)
})

test('storyboard expansion rejects missing refs, duplicate ids, and empty packs', () => {
  const missing = expandStoryboardToGraph({
    assetsJson: [{ id: 'asset_lead', prompt: 'Lead' }],
    shotsJson: [{ id: 's1_01', prompt: 'Missing ref', refs: ['asset_lead', 'asset_missing'] }],
  })
  assert.equal(missing.ok, false)
  assert.equal(missing.error, 'missing-asset')
  assert.match(missing.detail, /asset_missing/)

  const duplicateAssets = expandStoryboardToGraph({
    assetsJson: [
      { id: 'asset_lead', prompt: 'One' },
      { asset_id: 'asset_lead', prompt: 'Two' },
    ],
    shotsJson: [{ id: 's1_01', prompt: 'Shot', refs: ['asset_lead'] }],
  })
  assert.equal(duplicateAssets.ok, false)
  assert.equal(duplicateAssets.error, 'duplicate-id')

  const duplicateShots = expandStoryboardToGraph({
    assetsJson: { asset_lead: { prompt: 'Lead' } },
    shotsJson: [
      { shotId: 's1_01', prompt: 'First' },
      { shot_id: 's1_01', prompt: 'Again' },
    ],
  })
  assert.equal(duplicateShots.ok, false)
  assert.equal(duplicateShots.error, 'duplicate-id')

  const emptyAssets = expandStoryboardToGraph({ assetsJson: [], shotsJson: [{ id: 's1_01', prompt: 'Only shot' }] })
  assert.equal(emptyAssets.ok, false)
  assert.equal(emptyAssets.error, 'empty-assets')
  assert.equal(typeof emptyAssets.detail, 'string')

  const emptyShots = expandStoryboardToGraph({ assetsJson: { asset_lead: { prompt: 'Lead' } }, shotsJson: {} })
  assert.equal(emptyShots.ok, false)
  assert.equal(emptyShots.error, 'empty-shots')
  assert.equal(typeof emptyShots.detail, 'string')
})

test('storyboard expander CLI reads stdin JSON and writes the graph contract', () => {
  const success = runCli({
    ...arrayStoryboard(),
    options: { title: 'CLI Harbor', seedStart: 40 },
  })
  assert.equal(success.status, 0, success.stderr)
  const parsed = JSON.parse(success.stdout)
  assert.equal(parsed.ok, true)
  assert.ok(Array.isArray(parsed.assets))
  assert.ok(Array.isArray(parsed.shots))
  assert.ok(Array.isArray(parsed.nodes))
  assert.ok(Array.isArray(parsed.edges))
  assert.equal(typeof parsed.graphdown, 'string')
  assert.equal(nodeById(parsed, 's1_01').data.seed, 40)
  assert.equal(nodeById(parsed, 's1_03').data.seed, 42)
  const compiled = compileGraphdownToOrchestration(parsed.graphdown)
  assert.equal(compiled.ok, true, compiled.detail || compiled.error)
  assert.equal(compiled.orchestration.title, 'CLI Harbor')

  const failure = runCli('{')
  assert.notEqual(failure.status, 0)
  const rejected = JSON.parse(failure.stdout)
  assert.equal(rejected.ok, false)
  assert.equal(rejected.error, 'invalid-json')
  assert.equal(typeof rejected.detail, 'string')
})

test('external mode and sequential long_take_continue without continueFrom expand cleanly', () => {
  const result = expandStoryboardToGraph({
    assetsJson: [{ id: 'asset_lead', prompt: 'Lead', assetRole: 'character', aspectRatio: '3:4' }],
    shotsJson: [
      { id: 's1_01', prompt: 'Start', cutMode: 'hard_cut', duration: 5, refs: ['asset_lead'] },
      { id: 's1_02', prompt: 'Seamless tail', cutType: 'long_take_continue', duration: 6, refs: ['asset_lead'] },
    ],
  }, { mode: 'external' })
  assert.equal(result.ok, true, result.detail)
  assert.equal(nodeById(result, 'asset_lead').data.mode, 'external')
  assert.equal(nodeById(result, 's1_01').data.mode, 'external')
  assert.equal(nodeById(result, 'master').data.mode, 'external')
  assert.equal(edgesTo(result, 's1_02').find((item) => item.from === 's1_01').type, 'long-take-continue')
})
