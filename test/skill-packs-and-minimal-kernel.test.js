import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { EDGE_ROLES, listNodeTypes } from '../src/logic.js'
import { STRUCTURAL_CONFIG_KEYS } from '../src/canvas/declarative-node.js'
import { compileGraphdownToOrchestration, decompileOrchestrationToGraphdown } from '../src/canvas/graphdown.js'
import { compilePythonToOrchestration, decompileOrchestrationToPython } from '../src/canvas/python-dsl.js'
import { discoverSkillPacks } from '../src/canvas/skill-packs.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

async function makeTempEnv() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ait-minimal-kernel-'))
  const profileDir = path.join(dir, 'profile')
  const cwd = path.join(dir, 'workspace')
  await mkdir(profileDir, { recursive: true })
  await mkdir(cwd, { recursive: true })
  const prevProfile = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profileDir
  const sessionId = 'session-lead-pack'
  const leadAgent = {
    id: sessionId,
    session: { id: sessionId, header: { id: sessionId, cwd, agentPreset: 'theater' } },
    followup() {},
  }
  const agents = new Map([[sessionId, leadAgent]])
  const ctx = {
    agents,
    get(name) {
      if (name === 'agents') return agents
      if (name === 'sessions') return new Map([[sessionId, leadAgent.session]])
      return null
    },
  }
  const store = createStore()
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  theater.rememberLead(leadAgent)
  return {
    dir,
    cwd,
    sessionId,
    ctx,
    leadAgent,
    extensions,
    store,
    theater,
    async cleanup() {
      await theater.dispose()
      if (prevProfile == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = prevProfile
      await rm(dir, { recursive: true, force: true })
    },
  }
}

function loadWidgets() {
  const parts = {}
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment',
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect() {},
  }
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const sandbox = vm.createContext({
    crypto: globalThis.crypto,
    __aiTheaterParts: parts,
    window: {
      __ModuleLoader__: {
        load: ({ factory, chunk }) => {
          parts[chunk.split('.')[1]] = factory((id) => (id === 'react' ? React : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {}))
        },
      },
    },
  })
  return (async () => {
    for (const chunk of ['assets', 'canvas', 'ui', 'widgets']) {
      const src = await readFile(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8')
      vm.runInContext(src, sandbox)
    }
    return parts.widgets
  })()
}

test('minimal kernel exposes only 6 node primitives, 4 edge roles, and frees domain config keys', () => {
  const builtinIds = listNodeTypes().map((item) => item.id).sort()
  assert.deepEqual(builtinIds, ['agent', 'folder', 'lead', 'record', 'skill', 'team'])
  assert.deepEqual([...EDGE_ROLES].sort(), ['feedback', 'skill', 'source', 'target'])
  for (const domainKey of ['duration', 'aspectRatio', 'resolution', 'quality', 'verdict', 'mediaUrl']) {
    assert.equal(STRUCTURAL_CONFIG_KEYS.has(domainKey), false)
  }
})

test('skill pack discovery loads bundled packs, loads workspace packs, and rejects invalid packs', async () => {
  const env = await makeTempEnv()
  try {
    const customDir = path.join(env.cwd, '.agents', 'skills', 'custom-metrics')
    await mkdir(path.join(customDir, 'scripts'), { recursive: true })
    await writeFile(path.join(customDir, 'SKILL.md'), '---\nname: custom-metrics\ndescription: Custom metrics pack\n---\n')
    await writeFile(path.join(customDir, 'scripts', 'score.mjs'), 'process.stdout.write(JSON.stringify({ ok: true, body: "ok" }))\n')
    await writeFile(path.join(customDir, 'canvas.json'), JSON.stringify({
      kind: 'theater-skill-pack',
      version: 1,
      id: 'custom-metrics',
      title: 'Custom Metrics',
      nodeTypes: [
        {
          id: 'metric-gate',
          group: 'text',
          title: 'Metric Gate',
          autoRun: true,
          executor: 'skill-script',
          script: { skill: 'custom-metrics', name: 'score.mjs' },
        },
      ],
    }))
    const brokenDir = path.join(env.cwd, '.agents', 'skills', 'bad-pack')
    await mkdir(brokenDir, { recursive: true })
    await writeFile(path.join(brokenDir, 'canvas.json'), JSON.stringify({
      kind: 'theater-skill-pack',
      version: 1,
      id: 'bad-pack',
      nodeTypes: [
        { id: 'record', group: 'text', title: 'Illegal Kernel Override' },
      ],
    }))
    const escapeDir = path.join(env.cwd, '.agents', 'skills', 'escape-pack')
    await mkdir(escapeDir, { recursive: true })
    await writeFile(path.join(escapeDir, 'canvas.json'), JSON.stringify({
      kind: 'theater-skill-pack',
      version: 1,
      id: 'escape-pack',
      nodeTypes: [
        { id: 'bad-exec', group: 'text', executor: 'skill-script', script: { skill: 'escape-pack', name: '../outside.mjs' } },
      ],
    }))

    const packs = await discoverSkillPacks(env.cwd)
    const ids = packs.map((pack) => pack.id)
    assert.ok(ids.includes('coding-workflow'))
    assert.ok(ids.includes('media-studio'))
    assert.ok(ids.includes('custom-metrics'))
    assert.equal(ids.includes('bad-pack'), false)
    assert.equal(ids.includes('escape-pack'), false)

    const caps = await env.theater.capabilities(env.sessionId)
    assert.equal(caps.ok, true)
    assert.equal(Object.hasOwn(caps, 'image'), false)
    assert.equal(Object.hasOwn(caps, 'video'), false)
    assert.ok(caps.skillPacks.some((pack) => pack.id === 'coding-workflow'))
    assert.ok(caps.skillPacks.some((pack) => pack.id === 'media-studio'))
    assert.ok(caps.skillPacks.some((pack) => pack.id === 'custom-metrics'))
  } finally {
    await env.cleanup()
  }
})

test('Graphdown and Python DSL compile and round-trip skill pack declarations', async () => {
  const gdSource = [
    '---',
    'canvas: Coding Pack Demo',
    'packs: [coding-workflow]',
    'auto_run: false',
    '---',
    '## graph',
    'brief:record "Brief"',
    'brief -> arch:code-architect "Arch" => spec:spec-doc "Spec"',
    'spec --implements--> checks:check-suite "Checks"',
  ].join('\n')
  const gdCompiled = await compileGraphdownToOrchestration(gdSource)
  assert.equal(gdCompiled.ok, true, gdCompiled.detail || gdCompiled.error)
  assert.ok(gdCompiled.orchestration.nodeTypes.some((item) => item.id === 'check-suite' && item.executor === 'skill-script'))
  assert.ok(gdCompiled.orchestration.edgeTypes.some((item) => item.id === 'implements'))
  assert.ok(gdCompiled.orchestration.agentRoles.some((item) => item.id === 'code-architect'))
  const gdExport = decompileOrchestrationToGraphdown(gdCompiled.orchestration)
  assert.match(gdExport, /"name":"run_checks\.mjs"/)
  const gdReparsed = await compileGraphdownToOrchestration(gdExport)
  assert.equal(gdReparsed.ok, true, gdReparsed.detail || gdReparsed.error)

  const pySource = [
    'with canvas("Media Pack Demo", packs=["media-studio"], auto_run=False):',
    '    brief = input_node("Story", id="brief", type="story-brief", body="A lone swordsmith")',
    '    style = input_node("Style", id="style", type="style-guide", data={"aspectRatio": "16:9", "resolution": "1080p", "palette": "ink"})',
    '    shot = artifact("Shot 01", id="shot_01", type="media-shot", inputs=[brief, edge(style, type="style-ref")])',
  ].join('\n')
  const pyCompiled = await compilePythonToOrchestration(pySource)
  assert.equal(pyCompiled.ok, true, pyCompiled.detail || pyCompiled.error)
  assert.ok(pyCompiled.orchestration.nodeTypes.some((item) => item.id === 'media-shot' && item.executor === 'skill-script'))
  assert.ok(pyCompiled.orchestration.edgeTypes.some((item) => item.id === 'style-ref'))
  const pyExport = decompileOrchestrationToPython(pyCompiled.orchestration)
  assert.match(pyExport, /"executor": "skill-script"|executor="skill-script"/)

  const badPack = await compileGraphdownToOrchestration('---\ncanvas: Bad\npacks: [nonexistent-pack]\n---\n## graph\na:record "A"\n')
  assert.equal(badPack.ok, false)
  assert.match(badPack.detail || badPack.error, /Unknown skill pack/i)
})

test('list_templates discovers and instantiates skill pack templates', async () => {
  const env = await makeTempEnv()
  try {
    const listed = await env.theater.listTemplates(env.sessionId)
    assert.equal(listed.ok, true)
    assert.ok(listed.templates.some((item) => item.id === 'feature-delivery' && item.packId === 'coding-workflow'))
    assert.ok(listed.templates.some((item) => item.id === 'video-storyboard' && item.packId === 'media-studio'))

    const inst = await env.theater.instantiateTemplate('feature-delivery', {}, env.sessionId)
    assert.equal(inst.ok, true, inst.detail || inst.error)
    assert.ok(inst.project.nodes.some((node) => node.type === 'check-suite'))
  } finally {
    await env.cleanup()
  }
})

test('coding-workflow check-suite executes via skill-script executor end to end', async () => {
  const env = await makeTempEnv()
  try {
    await writeFile(path.join(env.cwd, 'app.js'), 'export const value = 42\n')
    const gd = [
      '---',
      'canvas: Code Check Run',
      'packs: [coding-workflow]',
      '---',
      '## graph',
      'impl:code-change "Implementation" (frozen)',
      'impl --verifies--> checks:check-suite "Check Suite"',
      '## @impl',
      'Added app.js module.',
      '## @impl (data)',
      '{"targetFiles": ["app.js"]}',
    ].join('\n')
    const imported = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(imported.ok, true, imported.detail || imported.error)
    const projectId = imported.project.id
    const ran = await env.theater.generate(projectId, 'checks', env.sessionId)
    assert.equal(ran.ok, true, ran.detail || ran.error)
    const state = await env.theater.state(env.sessionId)
    const checksNode = state.project.nodes.find((node) => node.id === 'checks')
    assert.equal(checksNode.status, 'done')
    assert.equal(checksNode.data.verdict, 'pass')
    assert.equal(checksNode.data.passedCount, 1)
    assert.equal(checksNode.output.checks[0].check, 'app.js')
    assert.equal(checksNode.output.checks[0].status, 'pass')
  } finally {
    await env.cleanup()
  }
})

test('media-studio media-shot executes via skill-script, publishes media to store, and renders in generic cardMedia', async () => {
  const env = await makeTempEnv()
  try {
    const gd = [
      '---',
      'canvas: Media Shot Run',
      'packs: [media-studio]',
      '---',
      '## graph',
      'style:style-guide "Style Guide" (frozen)',
      'shot_brief:record "Shot Prompt" (frozen)',
      'shot_brief -> shot_01:media-shot "Shot 01"',
      'style --style-ref--> shot_01',
      '## @style (data)',
      '{"aspectRatio": "16:9", "resolution": "1080p", "palette": "crimson ink"}',
      '## @shot_brief',
      'A broken blade resting on a rain-slick stone altar.',
    ].join('\n')
    const imported = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(imported.ok, true, imported.detail || imported.error)
    const projectId = imported.project.id
    const ran = await env.theater.generate(projectId, 'shot_01', env.sessionId)
    assert.equal(ran.ok, true, ran.detail || ran.error)
    const state = await env.theater.state(env.sessionId)
    const shotNode = state.project.nodes.find((node) => node.id === 'shot_01')
    assert.equal(shotNode.status, 'done')
    assert.equal(shotNode.data.renderState, 'ready')
    assert.match(shotNode.data.mediaUrl, /^\/ai-theater\/media\/[A-Za-z0-9-]+$/)
    const mediaId = shotNode.data.mediaUrl.replace('/ai-theater/media/', '')
    const stored = await env.store.readMedia(mediaId)
    assert.equal(stored?.mime, 'image/png')
    assert.equal(stored?.kind, 'image')

    const widgets = await loadWidgets()
    const imgTree = widgets.cardMedia(shotNode.data.mediaUrl, 'Shot')
    assert.equal(imgTree.type, 'div')
    assert.equal(imgTree.children[0][0].type, 'img')
    const vidTree = widgets.cardMedia('/ai-theater/media/sample-vid-id#video', 'Clip')
    assert.equal(vidTree.children[0][0].type, 'video')
    const audTree = widgets.cardMedia('/ai-theater/media/sample-aud-id#audio', 'Voice')
    assert.equal(audTree.children[0][0].type, 'audio')
    const collected = widgets.collectDeclaredMedia(shotNode, state.nodeTypes)
    assert.equal(collected.length, 1)
    assert.equal(collected[0].url, shotNode.data.mediaUrl)
    assert.equal(collected[0].kind, 'image')
    assert.equal(shotNode.media?.id, mediaId)
  } finally {
    await env.cleanup()
  }
})

test('media-studio series-episode-pipeline and image-benchmark-20 templates compile and execute end to end', async () => {
  const env = await makeTempEnv()
  try {
    const listed = await env.theater.listTemplates(env.sessionId)
    assert.equal(listed.ok, true)
    assert.ok(listed.templates.some((item) => item.id === 'series-episode-pipeline' && item.packId === 'media-studio'))
    assert.ok(listed.templates.some((item) => item.id === 'image-benchmark-20' && item.packId === 'media-studio'))

    const bench = await env.theater.instantiateTemplate('image-benchmark-20', { title: 'Benchmark Run', body: 'Run 20-case benchmark' }, env.sessionId)
    assert.equal(bench.ok, true, bench.detail || bench.error)
    assert.equal(bench.project.nodes.filter((node) => node.type === 'asset-frame').length, 20)
    const ranAsset = await env.theater.generate(bench.project.id, 'case_1', env.sessionId)
    assert.equal(ranAsset.ok, true, ranAsset.detail || ranAsset.error)
    const afterBench = await env.theater.state(env.sessionId)
    const case1 = afterBench.project.nodes.find((node) => node.id === 'case_1')
    assert.equal(case1.status, 'done')
    assert.equal(case1.data.renderState, 'ready')
    assert.match(case1.data.assetUrl, /^\/ai-theater\/media\//)

    const series = await env.theater.instantiateTemplate('series-episode-pipeline', {}, env.sessionId)
    assert.equal(series.ok, true, series.detail || series.error)
    assert.ok(series.project.nodes.some((node) => node.type === 'series-bible'))
    assert.ok(series.project.edges.some((edge) => edge.type === 'story-bible-ref'))
    assert.equal(series.project.edges.filter((edge) => edge.type === 'long-take-continue').length, 1)
    assert.notEqual(series.project.scaffoldPaused, true)
    assert.equal(series.project.workflow.status, 'paused')
    assert.equal(series.project.execution.status, 'paused')
    assert.ok(series.project.execution.controls.some((item) => item.action === 'resume'))
    const resumed = await env.theater.workflowControl(series.project.id, 'resume', {}, env.sessionId)
    assert.equal(resumed.ok, true, JSON.stringify(resumed))
    assert.equal(resumed.workflow.status, 'running')
    const hydrated = await env.theater.instantiateTemplate('series-episode-pipeline', { title: 'Hydrated Series', body: 'Concrete premise ready to run.' }, env.sessionId)
    assert.equal(hydrated.ok, true, hydrated.detail || hydrated.error)
    assert.notEqual(hydrated.project.scaffoldPaused, true)
    assert.equal(hydrated.project.workflow.status, 'running')
    assert.equal(hydrated.project.nodes.find((node) => node.id === 'premise')?.body, 'Concrete premise ready to run.')

    const gdMini = [
      '---',
      'canvas: Hybrid Cut Mini Run',
      'packs: [media-studio]',
      '---',
      '## graph',
      'style:style-guide "Style" (frozen)',
      'asset_lead:asset-frame "Lead"',
      'shot_01:media-shot "Seq 1 Multi-Shot"',
      'shot_02:media-shot "Seq 2 Hard-Cut"',
      'master:episode-master "Master"',
      'style --style-ref--> asset_lead',
      'asset_lead --identity-ref--> shot_01',
      'asset_lead --identity-ref--> shot_02',
      '[shot_01, shot_02] -> master',
      '## @asset_lead',
      'Detective Chen Mo portrait.',
      '## @shot_01 (data)',
      '{"cutMode": "multi_shot", "duration": 11.5}',
      '## @shot_02 (data)',
      '{"cutMode": "hard_cut", "duration": 9.4}',
    ].join('\n')
    const mini = await env.theater.compileGraphdown(gdMini, '', false, env.sessionId)
    assert.equal(mini.ok, true, mini.detail || mini.error)
    for (const id of ['asset_lead', 'shot_01', 'shot_02', 'master']) {
      const res = await env.theater.generate(mini.project.id, id, env.sessionId)
      assert.equal(res.ok, true, `${id}: ${JSON.stringify(res)}`)
    }
    const finalState = await env.theater.state(env.sessionId)
    const masterNode = finalState.project.nodes.find((node) => node.id === 'master')
    assert.equal(masterNode.status, 'done')
    assert.match(masterNode.data.masterUrl, /^\/ai-theater\/media\//)
    assert.ok(masterNode.media?.id)
  } finally {
    await env.cleanup()
  }
})

test('media-studio long_take_continue extracts exact last frame with audio overhang and assembles A/V-synced 1080p master', async (t) => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 })
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 5000 })
  } catch {
    t.skip('ffmpeg/ffprobe unavailable')
    return
  }
  const env = await makeTempEnv()
  const recordedBodies = []
  let sampleMp4 = Buffer.alloc(0)
  let server = null
  try {
    const samplePath = path.join(env.dir, 'sample.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=0x162238:s=320x180:r=24:d=0.500',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.560',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', samplePath,
      ],
      { timeout: 20000 },
    )
    sampleMp4 = await readFile(samplePath)
    let jobSeq = 0
    server = http.createServer((req, res) => {
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        const reqPath = new URL(req.url || '/', 'http://127.0.0.1').pathname
        if (req.method === 'POST' && reqPath === '/v1/videos/generations') {
          recordedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
          jobSeq += 1
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ request_id: `fake_${jobSeq}`, status: 'pending' }))
          return
        }
        if (req.method === 'GET' && /^\/v1\/videos\/fake_\d+$/.test(reqPath)) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ request_id: reqPath.split('/').pop(), status: 'done' }))
          return
        }
        if (req.method === 'GET' && /^\/v1\/videos\/fake_\d+\/content$/.test(reqPath)) {
          res.writeHead(200, { 'Content-Type': 'video/mp4' })
          res.end(sampleMp4)
          return
        }
        if (req.method === 'POST' && reqPath === '/v1/admin/unload') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
          return
        }
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'not found' }))
      })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    await writeFile(
      path.join(env.cwd, '.media-gateway.json'),
      JSON.stringify({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fake-key' }),
    )
    const gd = [
      '---',
      'canvas: Continuation Regression',
      'packs: [media-studio]',
      '---',
      '## graph',
      'shot_01:media-shot "Shot 1"',
      'shot_02:media-shot "Shot 2 Continue"',
      'master:episode-master "Master"',
      'shot_01 --long-take-continue--> shot_02',
      '[shot_01, shot_02] -> master',
      '## @shot_01 (data)',
      '{"mode": "external", "cutMode": "hard_cut", "duration": 1}',
      '## @shot_02 (data)',
      '{"mode": "external", "cutMode": "long_take_continue", "duration": 1}',
      '## @master (data)',
      '{"mode": "external", "aspectRatio": "16:9"}',
    ].join('\n')
    const compiled = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(compiled.ok, true, compiled.detail || compiled.error)
    for (const id of ['shot_01', 'shot_02', 'master']) {
      const res = await env.theater.generate(compiled.project.id, id, env.sessionId)
      assert.equal(res.ok, true, `${id}: ${JSON.stringify(res)}`)
    }
    assert.equal(recordedBodies.length, 2)
    assert.equal(recordedBodies[0].first_frame_lock, false)
    assert.equal(recordedBodies[1].first_frame_lock, true)
    assert.match(recordedBodies[1].first_frame || '', /^data:image\/png;base64,/)
    assert.equal(existsSync(path.join(env.cwd, '.theater-outputs', 'shot_02_exact_anchor.png')), true)

    const finalState = await env.theater.state(env.sessionId)
    const masterNode = finalState.project.nodes.find((node) => node.id === 'master')
    assert.equal(masterNode.status, 'done')
    assert.deepEqual(masterNode.output.joinModes, ['continuation'])
    const masterPath = path.join(env.cwd, masterNode.output.artifactPath)
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,duration,width,height', '-of', 'json', masterPath], { encoding: 'utf8' }))
    const vStream = probe.streams.find((s) => s.codec_type === 'video')
    const aStream = probe.streams.find((s) => s.codec_type === 'audio')
    assert.equal(Number(vStream.width), 1920)
    assert.equal(Number(vStream.height), 1080)
    assert.ok(Math.abs(Number(vStream.duration) - Number(aStream.duration)) < 0.08)
  } finally {
    if (server) {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
    await env.cleanup()
  }
})

test('skill packs expose modular sub-skills, preflight gate blocks bad director packs, hash cache invalidates selectively, and optional pause gates block until approved', async () => {
  const env = await makeTempEnv()
  try {
    const caps = await env.theater.capabilities(env.sessionId)
    assert.equal(caps.ok, true)
    const mediaPack = caps.skillPacks.find((pack) => pack.id === 'media-studio')
    assert.ok(mediaPack)
    for (const atomicSkill of [
      'series-architect',
      'short-drama-screenplay',
      'cinematic-hybrid-director',
      'visual-bible-casting',
      'drama-preflight-gate',
      'media-production-ops',
    ]) {
      assert.ok(mediaPack.skills.includes(atomicSkill), `missing pack skill ${atomicSkill}`)
      assert.ok(caps.skills.some((item) => item.name === atomicSkill), `missing discovered skill ${atomicSkill}`)
      const skillBody = await env.theater.getSkill(atomicSkill, env.sessionId)
      assert.equal(skillBody.ok, true, `getSkill failed for ${atomicSkill}`)
      assert.ok(skillBody.skill.body.length > 100)
    }

    const inst = await env.theater.instantiateTemplate('series-episode-pipeline', {}, env.sessionId)
    assert.equal(inst.ok, true, inst.detail || inst.error)
    assert.equal(inst.project.nodes.filter((n) => n.type === 'team').length, 3)
    assert.equal(inst.project.nodes.filter((n) => n.type === 'approval-gate').length, 2)
    assert.equal(inst.project.nodes.filter((n) => n.type === 'preflight-check').length, 1)
    assert.ok(inst.project.edges.some((e) => e.role === 'feedback'))
    const expGd = await env.theater.exportGraphdown(inst.project.id, '', env.sessionId)
    assert.equal(expGd.ok, true, expGd.detail || expGd.error)
    const rtGd = await compileGraphdownToOrchestration(expGd.code)
    assert.equal(rtGd.ok, true, rtGd.detail || rtGd.error)
  } finally {
    await env.cleanup()
  }

  const gateEnv = await makeTempEnv()
  try {
    await gateEnv.theater.updateSettings({ runMode: 'manual', paused: false }, gateEnv.sessionId)
    const badAssets = { asset_a: { prompt: 'Clean studio portrait of hero Chen Mo in slate shirt', assetRole: 'character' } }
    const badShots = {
      shot_01: { prompt: '顶级暗黑电影质感，虚幻引擎5超清画面，陈默走进大厅', cutMode: 'multi_shot', duration: 3, refs: ['asset_a', 'asset_missing', 'asset_x', 'asset_y'] },
      shot_02: { prompt: 'Neo-noir crisp frame, continuation without source.', cutMode: 'long_take_continue', duration: 6 },
    }
    const badCues = [{ shot: 'shot_99', rel_start: 0.5, rel_end: 2.0, text: 'dangling cue' }]
    const gdGate = [
      '---',
      'canvas: Preflight and Pause Gate Check',
      'packs: [media-studio]',
      'auto_run: true',
      'skills:',
      '  group:text: []',
      '  group:media: []',
      '---',
      '## graph',
      'dir_pack:director-pack "Dir Pack" (frozen)',
      'preflight:preflight-check "Preflight"',
      'gate_prod:approval-gate "Pause Gate"',
      'dir_pack -> preflight',
      '@folder prod "Production" (when="preflight.data.verdict == \'pass\' && (gate_prod.data.decision == \'approved\' || gate_prod.data.autoApprove == true)") {',
      '  asset_a:asset-frame "Asset A"',
      '  shot_01:media-shot "Shot 1"',
      '  shot_02:media-shot "Shot 2"',
      '  dir_pack -> asset_a',
      '  dir_pack -> shot_01',
      '  dir_pack -> shot_02',
      '}',
      '## @dir_pack',
      'Hybrid shot plan for preflight and selective cache testing.',
      '## @dir_pack (data)',
      JSON.stringify({ assetsJson: JSON.stringify(badAssets), shotsJson: JSON.stringify(badShots), cuesJson: JSON.stringify(badCues) }),
      '## @gate_prod',
      'Optional pause checkpoint before GPU spend.',
      '## @gate_prod (data)',
      '{"decision":"waiting","autoApprove":false,"notes":""}',
      '## @asset_a (data)',
      '{"mode":"synthetic","reuseExisting":true}',
      '## @shot_01 (data)',
      '{"mode":"synthetic","reuseExisting":true}',
      '## @shot_02 (data)',
      '{"mode":"synthetic","reuseExisting":true}',
    ].join('\n')
    const compiled = await gateEnv.theater.compileGraphdown(gdGate, '', false, gateEnv.sessionId)
    assert.equal(compiled.ok, true, compiled.detail || compiled.error)
    const pid = compiled.project.id
    const badRun = await gateEnv.theater.generate(pid, 'preflight', gateEnv.sessionId)
    assert.equal(badRun.ok, true, badRun.detail || badRun.error)
    let st = await gateEnv.theater.state(gateEnv.sessionId)
    let pre = st.project.nodes.find((n) => n.id === 'preflight')
    assert.equal(pre.data.verdict, 'fail')
    assert.ok(pre.data.errorCount >= 5)
    assert.ok(pre.data.errors.some((e) => /Chinese visual-style/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /max 3/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /unknown asset/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /continueFrom/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /unknown shot/i.test(e)))

    const goodShots = {
      shot_01: { prompt: 'Neo-noir crisp 3D donghua, zero subtitles. Chen Mo enters the neon warehouse hall.', cutMode: 'multi_shot', duration: 7.3, refs: ['asset_a'] },
      shot_02: { prompt: 'Neo-noir crisp 3D donghua, zero subtitles. Boss turns around in hard cut.', cutMode: 'hard_cut', duration: 6.0, refs: ['asset_a'] },
    }
    const goodCues = [{ shot: 'shot_01', rel_start: 0.4, rel_end: 2.6, text: '欢迎来到金岸。' }]
    await gateEnv.theater.patchNodes(pid, [{ id: 'dir_pack', data: { assetsJson: JSON.stringify(badAssets), shotsJson: JSON.stringify(goodShots), cuesJson: JSON.stringify(goodCues) } }], gateEnv.sessionId)
    const goodRun = await gateEnv.theater.generate(pid, 'preflight', gateEnv.sessionId)
    assert.equal(goodRun.ok, true)
    st = await gateEnv.theater.state(gateEnv.sessionId)
    pre = st.project.nodes.find((n) => n.id === 'preflight')
    assert.equal(pre.data.verdict, 'pass')
    assert.equal(pre.data.errorCount, 0)

    const { autoReadyIds, evaluateConditionalSkips } = await import('../src/logic.js')
    const beforeGate = structuredClone(st.project)
    evaluateConditionalSkips(beforeGate)
    assert.equal(beforeGate.nodes.find((n) => n.id === 'asset_a').status, 'skipped')
    assert.equal(autoReadyIds(beforeGate).includes('asset_a'), false)

    await gateEnv.theater.patchNodes(pid, [{ id: 'gate_prod', data: { decision: 'approved', autoApprove: false, notes: 'Approved to roll cameras' } }], gateEnv.sessionId)
    st = await gateEnv.theater.state(gateEnv.sessionId)
    const afterGate = structuredClone(st.project)
    evaluateConditionalSkips(afterGate)
    assert.equal(afterGate.nodes.find((n) => n.id === 'asset_a').status, 'idle')
    assert.equal(autoReadyIds(afterGate).includes('asset_a'), true)

    for (const id of ['asset_a', 'shot_01', 'shot_02']) {
      const r = await gateEnv.theater.generate(pid, id, gateEnv.sessionId)
      assert.equal(r.ok, true, `${id}: ${JSON.stringify(r)}`)
    }
    st = await gateEnv.theater.state(gateEnv.sessionId)
    assert.equal(st.project.nodes.find((n) => n.id === 'shot_01').output.cacheHit, false)
    assert.equal(st.project.nodes.find((n) => n.id === 'shot_02').output.cacheHit, false)

    const revisedShots = {
      ...goodShots,
      shot_02: { ...goodShots.shot_02, prompt: 'Neo-noir crisp 3D donghua, zero subtitles. Boss slowly turns toward the traitor with cold eyes.' },
    }
    await gateEnv.theater.patchNodes(pid, [{ id: 'dir_pack', data: { assetsJson: JSON.stringify(badAssets), shotsJson: JSON.stringify(revisedShots), cuesJson: JSON.stringify(goodCues) } }], gateEnv.sessionId)
    const rePre = await gateEnv.theater.generate(pid, 'preflight', gateEnv.sessionId)
    assert.equal(rePre.ok, true, rePre.detail || rePre.error)
    const reShot1 = await gateEnv.theater.generate(pid, 'shot_01', gateEnv.sessionId)
    assert.equal(reShot1.ok, true, reShot1.detail || reShot1.error)
    const reShot2 = await gateEnv.theater.generate(pid, 'shot_02', gateEnv.sessionId)
    assert.equal(reShot2.ok, true, reShot2.detail || reShot2.error)
    st = await gateEnv.theater.state(gateEnv.sessionId)
    assert.equal(st.project.nodes.find((n) => n.id === 'shot_01').output.cacheHit, true)
    assert.equal(st.project.nodes.find((n) => n.id === 'shot_02').output.cacheHit, false)
  } finally {
    await gateEnv.cleanup()
  }
})

test('multi-stage graph loop reopens cleanly on approval-gate patch and only resets unsatisfied feedback stages', async () => {
  const { advanceGraphLoop } = await import('../src/workflow/graph-loop-runtime.js')
  const { autoReadyIds, evaluateConditionalSkips, nodeInputHash } = await import('../src/logic.js')
  const { loadCanvas, saveCanvas } = await import('../src/workspace.js')
  const env = await makeTempEnv()
  try {
    const gd = [
      '---',
      'canvas: Two-Stage Gate Loop',
      'packs: [media-studio]',
      'loop: 3',
      'auto_run: false',
      'skills:',
      '  group:text: []',
      '  group:media: []',
      '---',
      '## graph',
      'brief:story-brief "Brief" (frozen)',
      'brief -> w0:showrunner "W0" (until="a0.data.verdict == \'pass\'") => d0:series-bible "D0"',
      '[brief, d0] -> c0:story-critic "C0" (until="a0.data.verdict == \'pass\'") => a0:story-audit "A0"',
      'a0 -.feedback.-> w0',
      'gate_1:approval-gate "Gate 1"',
      '@folder s1 "Stage 1" (when="a0.data.verdict == \'pass\' && gate_1.data.decision == \'approved\'") {',
      '  [brief, d0, gate_1] -> w1:script-writer "W1" (until="a1.data.verdict == \'pass\'") => d1:script-draft "D1"',
      '  [brief, d1] -> c1:story-critic "C1" (until="a1.data.verdict == \'pass\'") => a1:story-audit "A1"',
      '  a1 -.feedback.-> w1',
      '}',
      '## @brief',
      'Premise ready.',
      '## @gate_1',
      'Human pause checkpoint.',
      '## @gate_1 (data)',
      '{"decision":"waiting","autoApprove":false,"notes":""}',
    ].join('\n')
    const compiled = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(compiled.ok, true, compiled.detail || compiled.error)
    const pid = compiled.project.id
    await env.theater.setControls({ paused: true }, env.sessionId)
    const data = await loadCanvas(env.cwd)
    const proj = data.projects[pid]
    proj.workflow.status = 'running'
    for (const [id, body, nodeData] of [
      ['d0', 'Master bible locked', { genre: 'crime', totalEpisodes: 12, coreHook: 'Hook', seasonState: 'locked' }],
      ['a0', 'Bible passed', { verdict: 'pass', hookScore: 9, pacingScore: 8, issues: [] }],
    ]) {
      const node = proj.nodes.find((n) => n.id === id)
      node.status = 'done'
      node.body = body
      node.data = nodeData
    }
    for (const id of ['w0', 'c0']) {
      const node = proj.nodes.find((n) => n.id === id)
      node.status = 'done'
      node.inputHash = nodeInputHash(proj, node).hash
    }
    evaluateConditionalSkips(proj)
    assert.equal(proj.nodes.find((n) => n.id === 'w1').status, 'skipped')
    const settled0 = advanceGraphLoop(proj, false)
    assert.equal(settled0.transition, 'complete')
    assert.equal(proj.workflow.status, 'complete')
    await env.theater.dispose()
    await saveCanvas(env.cwd, data)

    const reopened = createTheater(env.ctx, env.store, env.extensions)
    reopened.rememberLead(env.leadAgent)
    try {
      const patched = await reopened.patchNodes(pid, [{ id: 'gate_1', data: { decision: 'approved', autoApprove: false, notes: 'Go stage 1' } }], env.sessionId)
      assert.equal(patched.ok, true, patched.detail || patched.error)
      const afterPatch = await loadCanvas(env.cwd)
      const p2 = afterPatch.projects[pid]
      assert.equal(p2.workflow.status, 'running')
      assert.equal(p2.workflow.round, 1)
      assert.equal(p2.nodes.find((n) => n.id === 'w0').status, 'done')
      assert.equal(p2.nodes.find((n) => n.id === 'd0').status, 'done')
      assert.equal(p2.nodes.find((n) => n.id === 'w1').status, 'idle')
      assert.equal(p2.nodes.find((n) => n.id === 'd1').status, 'idle')
      p2.nodes.find((n) => n.id === 'w0').inputHash = 'drifted-after-team-channel-update'
      assert.equal(autoReadyIds(p2).includes('w1'), true)

      for (const [id, body, nodeData] of [
        ['d1', 'Draft 1', { stage: 'draft', aiClicheHits: 0, avgLineChars: 12 }],
        ['a1', 'Needs revision', { verdict: 'revise', hookScore: 6, pacingScore: 6, issues: ['Weak twist'] }],
      ]) {
        const node = p2.nodes.find((n) => n.id === id)
        node.status = 'done'
        node.body = body
        node.data = nodeData
      }
      for (const id of ['w1', 'c1']) {
        const node = p2.nodes.find((n) => n.id === id)
        node.status = 'done'
        node.inputHash = nodeInputHash(p2, node).hash
      }
      const nextRound = advanceGraphLoop(p2, false)
      assert.equal(nextRound.transition, 'next-round')
      assert.equal(p2.workflow.round, 2)
      assert.equal(p2.nodes.find((n) => n.id === 'w0').status, 'done')
      assert.equal(p2.nodes.find((n) => n.id === 'd0').status, 'done')
      assert.equal(p2.nodes.find((n) => n.id === 'a0').status, 'done')
      assert.equal(p2.nodes.find((n) => n.id === 'w1').status, 'idle')
      assert.equal(p2.nodes.find((n) => n.id === 'c1').status, 'idle')

      for (const [id, body, nodeData] of [
        ['d1', 'Draft 2', { stage: 'locked', aiClicheHits: 0, avgLineChars: 11 }],
        ['a1', 'Passed round 2', { verdict: 'pass', hookScore: 9, pacingScore: 9, issues: [] }],
      ]) {
        const node = p2.nodes.find((n) => n.id === id)
        node.status = 'done'
        node.body = body
        node.data = nodeData
      }
      for (const id of ['w1', 'c1']) {
        const node = p2.nodes.find((n) => n.id === id)
        node.status = 'done'
        node.inputHash = 'drifted-mutual-until-check'
      }
      assert.equal(autoReadyIds(p2).includes('w1'), false)
      assert.equal(advanceGraphLoop(p2, false).transition, 'complete')
    } finally {
      await reopened.dispose()
    }
  } finally {
    await env.cleanup()
  }
})

test('media-studio enforces MiniMax-H3 Context IR rules, dialogue-driven durations, ordered refs, and ASR-aligned subtitles', async (t) => {
  const { alignCuesToAsr, estimateShotTiming, evaluateAudioQa } = await import('../packs/media-studio/scripts/speech_timing.mjs')

  const timingShort = estimateShotTiming(['我来捞你，别出声。'], 'hard_cut')
  assert.equal(timingShort.spokenChars, 7)
  assert.equal(timingShort.dialogueTurns, 1)
  assert.ok(timingShort.recommendedSec >= 3.75 && timingShort.recommendedSec <= 5.17)

  const timingTwoTurns = estimateShotTiming(['你袖口里藏的是什么？', '机器认扣，不认嘴。'], 'hard_cut')
  assert.equal(timingTwoTurns.spokenChars, 16)
  assert.equal(timingTwoTurns.dialogueTurns, 2)
  assert.ok(timingTwoTurns.recommendedSec >= 6.58 && timingTwoTurns.recommendedSec <= 8.0)

  const qaClean = evaluateAudioQa(['我来捞你，别出声。'], [{ start: 4.82, end: 6.45, text: '我来捞你，别出声' }])
  assert.equal(qaClean.status, 'pass')
  assert.equal(qaClean.charRecall, 1)
  assert.equal(qaClean.extraRatio, 0)

  const qaGibberish = evaluateAudioQa(['八千万，十分钟。'], [{ start: 0.2, end: 6.8, text: '这三秒不用底舱撞林舟不断一直拖进底舱八千万十分钟' }])
  assert.equal(qaGibberish.status, 'fail')
  assert.ok(qaGibberish.extraRatio > 0.85)

  const qaSilentFail = evaluateAudioQa([], [{ start: 0.5, end: 2.1, text: '突然多出来的旁白呓语' }])
  assert.equal(qaSilentFail.status, 'fail')

  const synced = alignCuesToAsr(
    [{ id: 'shot_01', duration: 7.29 }, { id: 'shot_02', duration: 6.58 }],
    [
      { shot: 'shot_01', rel_start: 0.5, rel_end: 2.0, text: '别签字，我有办法保你下船。' },
      { shot: 'shot_02', rel_start: 1.0, rel_end: 2.5, text: '你袖口里藏的是什么？' },
    ],
    new Map([
      ['shot_01', [{ start: 3.1, end: 5.8, text: '别签字我有办法保你下船' }]],
      ['shot_02', [{ start: 2.4, end: 4.9, text: '你袖口里藏的是什么' }]],
    ]),
  )
  assert.equal(synced.speechSyncMode, 'asr_aligned')
  assert.equal(synced.alignedCues.length, 2)
  assert.ok(Math.abs(synced.alignedCues[0].relStart - 3.06) < 0.05)
  assert.ok(Math.abs(synced.alignedCues[0].relEnd - 5.88) < 0.05)
  assert.ok(Math.abs(synced.alignedCues[1].start - (7.29 + 2.36)) < 0.05)

  const env = await makeTempEnv()
  try {
    await env.theater.updateSettings({ runMode: 'manual', paused: false }, env.sessionId)
    const assets = {
      asset_lead: { prompt: 'Single centered studio portrait of man in dark vest, neutral slate-grey backdrop.', assetRole: 'character' },
      asset_mole: { prompt: 'Single centered studio portrait of man in white rolled-sleeve shirt, neutral slate-grey backdrop.', assetRole: 'character' },
    }
    const badShots = {
      shot_01: {
        prompt: 'integrated_multimodal_description: [Shot 1] Wide 2-shot of <Picture 1> and <Picture 3>. The man says "我来捞你，别出声。" calmly.',
        cutMode: 'hard_cut',
        duration: 5.17,
        refs: ['asset_lead'],
      },
      shot_02: {
        prompt: 'integrated_multimodal_description: [Shot 1] Close-up of <Picture 1> 慢慢抬头看门外 speaking: <d>[Chinese] 别动，把账本拿出来。 </d>',
        cutMode: 'hard_cut',
        duration: 5.17,
        refs: ['asset_lead'],
      },
      shot_03: {
        prompt: 'integrated_multimodal_description: [Shot 1] Medium shot of <Picture 1> speaking rapidly: <d>[Chinese] 八千万账目十分钟内不平就全部沉海没有任何回旋余地你听懂了吗今天船上谁也保不了你快签字！ </d>\noverall_soundscape: Low hull hum.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 4.0,
        refs: ['asset_lead'],
      },
      shot_04: {
        prompt: 'integrated_multimodal_description: [Shot 1] Close-up of <Picture 1> whispering: <d>[Chinese] 别出声。 </d>\noverall_soundscape: Low hull hum.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 12.0,
        refs: ['asset_lead'],
      },
    }
    const gd = [
      '---',
      'canvas: Context IR Preflight Validation',
      'packs: [media-studio]',
      'auto_run: true',
      '---',
      '## graph',
      'dir_pack:director-pack "Dir Pack" (frozen)',
      'preflight:preflight-check "Preflight"',
      'dir_pack -> preflight',
      '## @dir_pack',
      'Context IR preflight validation pack.',
      '## @dir_pack (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: JSON.stringify(assets), shotsJson: JSON.stringify(badShots), cuesJson: '[]' }),
    ].join('\n')
    const compiled = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(compiled.ok, true, compiled.detail || compiled.error)
    const runBad = await env.theater.generate(compiled.project.id, 'preflight', env.sessionId)
    assert.equal(runBad.ok, true, JSON.stringify(runBad))
    let st = await env.theater.state(env.sessionId)
    let pre = st.project.nodes.find((n) => n.id === 'preflight')
    assert.equal(pre.data.verdict, 'fail')
    assert.ok(pre.data.errors.some((e) => /quotation marks instead of <d>\[Chinese\]/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /<Picture 3>.*only binds 1/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /non-dialogue Chinese text outside <d>/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /max 38/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /too short for/i.test(e)))
    assert.ok(pre.data.errors.some((e) => /too long for/i.test(e)))

    const cleanShots = {
      shot_01: {
        prompt: 'integrated_multimodal_description: [Shot 1] Wide establishing 2-shot in a dim steel cabin. On screen-left sits <Picture 1>; across the desk on screen-right stands <Picture 2>, speaking urgently in clear Mandarin: <d>[Chinese] 林舟，船东要你在十分钟内签下八千万平账书，不签就沉海。跟我走！ </d>\noverall_soundscape: Steady low steel hull vibration and faint fluorescent hum. No narration.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 10.13,
        refs: ['asset_lead', 'asset_mole'],
      },
      shot_02: {
        prompt: 'integrated_multimodal_description: [Shot 1] Close-up of <Picture 1> staring across the steel desk at <Picture 2>, speaking evenly in clear Mandarin: <d>[Chinese] 别演了，只有替船东沉人灭口的黑帆死士，手腕才戴刻着编号的黑帆扣。 </d>\noverall_soundscape: Quiet steel cabin hum and faint paper rustle. No narration.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 10.83,
        refs: ['asset_lead', 'asset_mole'],
      },
    }
    const cleanCues = [
      { shot: 'shot_01', rel_start: 0.9, rel_end: 8.8, text: '林舟，船东要你在十分钟内签下八千万平账书，不签就沉海。跟我走！' },
      { shot: 'shot_02', rel_start: 0.9, rel_end: 9.6, text: '别演了，只有替船东沉人灭口的黑帆死士，手腕才戴刻着编号的黑帆扣。' },
    ]
    await env.theater.patchNodes(compiled.project.id, [{
      id: 'dir_pack',
      data: { productionScope: 'full_episode', assetsJson: JSON.stringify(assets), shotsJson: JSON.stringify(cleanShots), cuesJson: JSON.stringify(cleanCues) },
    }], env.sessionId)
    const runClean = await env.theater.generate(compiled.project.id, 'preflight', env.sessionId)
    assert.equal(runClean.ok, true)
    st = await env.theater.state(env.sessionId)
    pre = st.project.nodes.find((n) => n.id === 'preflight')
    assert.equal(pre.data.verdict, 'pass', JSON.stringify(pre.data.errors))
    assert.equal(pre.data.errorCount, 0)
    assert.equal(pre.output.shotTimingEstimates.shot_01.spokenChars, 27)
    assert.equal(pre.output.shotTimingEstimates.shot_01.recommendedSec, 10.13)
    assert.ok(pre.data.warnings.some((w) => /< 180s \/ 3 min/i.test(w)))
  } finally {
    await env.cleanup()
  }

  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 })
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 5000 })
  } catch {
    t.skip('ffmpeg/ffprobe unavailable')
    return
  }

  const masterEnv = await makeTempEnv()
  try {
    const outDir = path.join(masterEnv.cwd, '.theater-outputs')
    await mkdir(outDir, { recursive: true })
    const shotMp4 = path.join(outDir, 'shot_01.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=0x162238:s=320x180:r=24:d=5.000',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5.000',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', shotMp4,
      ],
      { timeout: 20000 },
    )
    await writeFile(
      path.join(outDir, 'shot_01.asr.json'),
      JSON.stringify({ ok: true, text: '我来捞你别出声', segments: [{ start: 3.12, end: 4.55, text: '我来捞你别出声' }] }),
    )
    const assemblePath = path.resolve(process.cwd(), 'packs/media-studio/scripts/assemble_master.mjs')
    const rawOut = execFileSync(process.execPath, [assemblePath], {
      input: JSON.stringify({
        cwd: masterEnv.cwd,
        node: { id: 'master', type: 'episode-master', data: { mode: 'external', aspectRatio: '16:9', skipAsr: true } },
        inputs: [
          { id: 'shot_01', type: 'media-shot', data: { cutMode: 'hard_cut' }, output: { artifactPath: '.theater-outputs/shot_01.mp4' } },
          {
            id: 'dir_pack',
            type: 'director-pack',
            data: { cuesJson: JSON.stringify([{ shot: 'shot_01', rel_start: 0.4, rel_end: 1.5, text: '我来捞你，别出声。' }]) },
          },
        ],
      }),
      encoding: 'utf8',
      timeout: 60000,
    })
    const result = JSON.parse(rawOut.trim().split('\n').pop())
    assert.equal(result.ok, true)
    assert.equal(result.output.speechSyncMode, 'asr_aligned')
    assert.ok(Math.abs(result.output.alignedCues[0].start - 3.08) < 0.05)
    assert.ok(Math.abs(result.output.alignedCues[0].end - 4.63) < 0.05)
    const srtContent = await readFile(path.join(masterEnv.cwd, result.output.srtPath), 'utf8')
    assert.match(srtContent, /00:00:03,080 --> 00:00:04,630/)
    assert.match(srtContent, /我来捞你，别出声。/)
  } finally {
    await masterEnv.cleanup()
  }

  const multiEnv = await makeTempEnv()
  try {
    const listed = await multiEnv.theater.listTemplates(multiEnv.sessionId)
    assert.ok(listed.templates.some((item) => item.id === 'full-episode-multiscene' && item.packId === 'media-studio'))
    const inst = await multiEnv.theater.instantiateTemplate('full-episode-multiscene', {}, multiEnv.sessionId)
    assert.equal(inst.ok, true, inst.detail || inst.error)
    assert.equal(inst.project.nodes.filter((n) => n.type === 'director-pack').length, 6)
    const exp = await multiEnv.theater.exportGraphdown(inst.project.id, '', multiEnv.sessionId)
    assert.equal(exp.ok, true, exp.detail || exp.error)
    const rt = await compileGraphdownToOrchestration(exp.code)
    assert.equal(rt.ok, true, rt.detail || rt.error)

    await multiEnv.theater.updateSettings({ runMode: 'manual', paused: false }, multiEnv.sessionId)
    const assetsPack = {
      asset_lead: { prompt: 'Single centered studio portrait of man in dark vest, neutral slate-grey backdrop.', assetRole: 'character' },
      asset_mole: { prompt: 'Single centered studio portrait of man in white shirt, neutral slate-grey backdrop.', assetRole: 'character' },
    }
    const s1Shots = {
      s1_01: {
        prompt: 'integrated_multimodal_description: [Shot 1] Wide 2-shot of <Picture 1> and <Picture 2>. <Picture 2> speaks in clear Mandarin: <d>[Chinese] 林舟，你师父留下的八千万尾款今晚不核，明天一早就按死账销掉。 </d>\noverall_soundscape: Ocean waves and hull hum. No narration.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 10.13,
        refs: ['asset_lead', 'asset_mole'],
      },
      s1_02: {
        prompt: 'integrated_multimodal_description: [Shot 1] Silent close-up reaction of <Picture 1> gripping the ledger tightly.\noverall_soundscape: Wind and leather creak. Strictly no speech.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 4.46,
        refs: ['asset_lead'],
      },
    }
    const s2Shots = {
      s2_01: {
        prompt: 'integrated_multimodal_description: [Shot 1] Medium shot of <Picture 2> speaking softly in clear Mandarin: <d>[Chinese] 周爷刚下的零七四号收尾令，等他按完手印连人带账一起扔进公海。 </d>\noverall_soundscape: Low bar ambience and clinking glass. No narration.\nnon_diegetic_music: N/A',
        cutMode: 'hard_cut',
        duration: 10.83,
        refs: ['asset_lead', 'asset_mole'],
      },
    }
    const gdMerge = [
      '---',
      'canvas: Multi-Pack Merge Preflight',
      'packs: [media-studio]',
      'auto_run: true',
      '---',
      '## graph',
      'dir_assets:director-pack "Assets" (frozen)',
      'dir_s1:director-pack "Scene 1" (frozen)',
      'dir_s2:director-pack "Scene 2" (frozen)',
      'preflight:preflight-check "Merged Preflight"',
      '[dir_assets, dir_s1, dir_s2] -> preflight',
      '## @dir_assets',
      'Assets pack.',
      '## @dir_assets (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: JSON.stringify(assetsPack), shotsJson: '', cuesJson: '' }),
      '## @dir_s1',
      'Scene 1 pack.',
      '## @dir_s1 (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: '', shotsJson: JSON.stringify(s1Shots), cuesJson: JSON.stringify([{ shot: 's1_01', rel_start: 0.9, rel_end: 8.8, text: '林舟，你师父留下的八千万尾款今晚不核，明天一早就按死账销掉。' }]) }),
      '## @dir_s2',
      'Scene 2 pack.',
      '## @dir_s2 (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: '', shotsJson: JSON.stringify(s2Shots), cuesJson: JSON.stringify([{ shot: 's2_01', start: 0.9, end: 9.6, text: '周爷刚下的零七四号收尾令，等他按完手印连人带账一起扔进公海。' }]) }),
    ].join('\n')
    const compiledMerge = await multiEnv.theater.compileGraphdown(gdMerge, '', false, multiEnv.sessionId)
    assert.equal(compiledMerge.ok, true, compiledMerge.detail || compiledMerge.error)
    const ranMerge = await multiEnv.theater.generate(compiledMerge.project.id, 'preflight', multiEnv.sessionId)
    assert.equal(ranMerge.ok, true, JSON.stringify(ranMerge))
    const mergedSt = await multiEnv.theater.state(multiEnv.sessionId)
    const mergedPre = mergedSt.project.nodes.find((n) => n.id === 'preflight')
    assert.equal(mergedPre.data.verdict, 'pass', JSON.stringify(mergedPre.data.errors))
    assert.equal(mergedPre.output.packCount, 3)
    assert.equal(mergedPre.output.assetCount, 2)
    assert.equal(mergedPre.output.shotCount, 3)
    assert.equal(mergedPre.output.dialogueShotCount, 2)
    assert.equal(mergedPre.output.silentShotCount, 1)
    assert.match(mergedPre.body, /### Merged Shot Digest/)
    assert.match(mergedPre.body, /\| s2_01 \| 10\.83s \|/)

    const arrAssets = [
      { id: 'asset_lead', prompt: 'Single centered studio portrait of man in dark vest, neutral slate-grey backdrop.', assetRole: 'character' },
    ]
    const rawNewlineShotJson = `[{"id":"s1_01","cutMode":"hard_cut","duration":10.13,"refs":["asset_lead"],"prompt":"integrated_multimodal_description: [Shot 1] Medium shot of <Picture 1> speaking in clear Mandarin: <d>[Chinese] 舟子，这八千万你可别签，落了字就焊你脸上了。 </d>\noverall_soundscape: Ocean hum. No narration.\nnon_diegetic_music: N/A"}]`
    const gdArr = [
      '---',
      'canvas: Array Pack Merge Preflight',
      'packs: [media-studio]',
      'auto_run: true',
      '---',
      '## graph',
      'dir_assets:director-pack "Assets" (frozen)',
      'dir_s1:director-pack "Scene 1" (frozen)',
      'preflight:preflight-check "Array Preflight"',
      '[dir_assets, dir_s1] -> preflight',
      '## @dir_assets',
      'Assets array.',
      '## @dir_assets (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: JSON.stringify(arrAssets), shotsJson: '', cuesJson: '' }),
      '## @dir_s1',
      'Scene 1 array.',
      '## @dir_s1 (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: '', shotsJson: rawNewlineShotJson, cuesJson: JSON.stringify([{ shotId: 's1_01', startSec: 0.9, endSec: 7.4, text: '舟子，这八千万你可别签，落了字就焊你脸上了。' }]) }),
    ].join('\n')
    const compArr = await multiEnv.theater.compileGraphdown(gdArr, '', false, multiEnv.sessionId)
    assert.equal(compArr.ok, true, compArr.detail || compArr.error)
    const ranArr = await multiEnv.theater.generate(compArr.project.id, 'preflight', multiEnv.sessionId)
    assert.equal(ranArr.ok, true, JSON.stringify(ranArr))
    const arrPre = (await multiEnv.theater.state(multiEnv.sessionId)).project.nodes.find((n) => n.id === 'preflight')
    assert.equal(arrPre.data.verdict, 'pass', JSON.stringify(arrPre.data.errors))
    assert.equal(arrPre.output.assetCount, 1)
    assert.equal(arrPre.output.shotCount, 1)
    assert.equal(arrPre.output.cueCount, 1)
  } finally {
    await multiEnv.cleanup()
  }
})

test('media-shot restores original YZ sampler defaults, runs immediate multimodal visual QA with max-1 auto-regen cap, and preflight flags staging/pacing risks', async (t) => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 })
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 5000 })
  } catch {
    t.skip('ffmpeg/ffprobe unavailable')
    return
  }

  const env = await makeTempEnv()
  let server = null
  const prevPollMs = process.env.MEDIA_STUDIO_POLL_MS
  const prevSkipAsr = process.env.MEDIA_STUDIO_SKIP_ASR
  process.env.MEDIA_STUDIO_POLL_MS = '20'
  process.env.MEDIA_STUDIO_SKIP_ASR = '1'
  try {
    await env.theater.updateSettings({ runMode: 'manual', paused: false }, env.sessionId)
    const sampleMp4Path = path.join(env.cwd, 'sample-qa-clip.mp4')
    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=0x101828:s=320x180:r=24:d=1.000',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.000',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', sampleMp4Path,
      ],
      { timeout: 20000 },
    )
    const sampleMp4 = await readFile(sampleMp4Path)

    const videoBodies = []
    const qaBodies = []
    let unloadCount = 0
    let seq = 0
    server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0]
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8')
        if (req.method === 'POST' && reqPath === '/v1/videos/generations') {
          seq += 1
          videoBodies.push(JSON.parse(rawBody || '{}'))
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ request_id: `qa_vid_${seq}`, status: 'queued' }))
          return
        }
        if (req.method === 'GET' && /^\/v1\/videos\/qa_vid_\d+$/.test(reqPath)) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ request_id: reqPath.split('/').pop(), status: 'done' }))
          return
        }
        if (req.method === 'GET' && /^\/v1\/videos\/qa_vid_\d+\/content$/.test(reqPath)) {
          res.writeHead(200, { 'Content-Type': 'video/mp4' })
          res.end(sampleMp4)
          return
        }
        if (req.method === 'POST' && reqPath === '/v1/admin/unload') {
          unloadCount += 1
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true }))
          return
        }
        if (req.method === 'POST' && reqPath === '/v1/chat/completions') {
          qaBodies.push(JSON.parse(rawBody || '{}'))
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    verdict: 'retry',
                    lightingMatch: false,
                    physicsOk: false,
                    captionsClean: true,
                    defects: ['night deck flipped to bright daylight sky'],
                    promptPatch: 'pitch-black midnight sky, strictly zero daylight, keep prop visibly resting on tabletop',
                  }),
                },
              },
            ],
          }))
          return
        }
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'not found' }))
      })
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    await writeFile(
      path.join(env.cwd, '.media-gateway.json'),
      JSON.stringify({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fake-key' }),
    )
    await writeFile(
      path.join(env.cwd, '.shot-qa.json'),
      JSON.stringify({ baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'fake-qa-key', model: 'example/test-model' }),
    )

    const gd = [
      '---',
      'canvas: Per-Shot Visual QA Cap',
      'packs: [media-studio]',
      '---',
      '## graph',
      'loc_night:asset-frame "Night Pier"',
      'shot_01:media-shot "Night Confrontation"',
      'loc_night -> shot_01',
      '## @loc_night (data)',
      '{"mode":"synthetic","assetRole":"location"}',
      '## @shot_01 (data)',
      '{"mode":"external","cutMode":"hard_cut","duration":5.17,"seed":777}',
      '## @shot_01',
      'integrated_multimodal_description: [Shot 1] Night exterior confrontation on <Picture 1>. Character speaks sharply: <d>[Chinese] 别装了，账本拿出来。 </d>',
      'overall_soundscape: Cold night harbor wind. No narration.',
      'non_diegetic_music: N/A',
    ].join('\n')
    const compiled = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(compiled.ok, true, compiled.detail || compiled.error)
    const locRes = await env.theater.generate(compiled.project.id, 'loc_night', env.sessionId)
    assert.equal(locRes.ok, true, JSON.stringify(locRes))
    const shotRes = await env.theater.generate(compiled.project.id, 'shot_01', env.sessionId)
    assert.equal(shotRes.ok, true, JSON.stringify(shotRes))

    assert.equal(videoBodies.length, 2)
    assert.equal(videoBodies[0].steps, 12)
    assert.equal(videoBodies[0].sparse_tau, 1.3)
    assert.equal(videoBodies[0].use_tst, false)
    assert.equal(videoBodies[0].seed, 777)
    assert.equal(videoBodies[1].seed, 1786)
    assert.match(videoBodies[1].prompt, /pitch-black midnight sky, strictly zero daylight/)
    assert.match(videoBodies[1].prompt, /<d>\[Chinese\] 别装了，账本拿出来。 <\/d>/)
    assert.ok(videoBodies[1].prompt.indexOf('pitch-black midnight sky') < videoBodies[1].prompt.indexOf('overall_soundscape:'))
    assert.equal(qaBodies.length, 2)
    const firstQaImages = qaBodies[0].messages[1].content.filter((part) => part.type === 'image_url')
    assert.equal(firstQaImages.length, 2)
    assert.equal(unloadCount, 1)

    const st = await env.theater.state(env.sessionId)
    const shotNode = st.project.nodes.find((node) => node.id === 'shot_01')
    assert.equal(shotNode.output.autoRegenCount, 1)
    assert.equal(shotNode.output.steps, 12)
    assert.equal(shotNode.output.useTst, false)
    assert.equal(shotNode.output.sparseTau, 1.3)
    assert.equal(shotNode.output.qaAttempts.length, 2)
    assert.equal(existsSync(path.join(env.cwd, '.theater-outputs', 'shot_01.vqa.json')), true)

    const warnAssets = { loc_dock: { prompt: 'Empty night pier deck, dark midnight sky.', assetRole: 'location' } }
    const warnShots = {
      s1_01: { prompt: 'integrated_multimodal_description: [Shot 1] Wide shot on the night harbor deck from <Picture 1>, silent walking.\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
      s1_02: { prompt: 'integrated_multimodal_description: [Shot 1] Silent close-up on <Picture 1> as a figure slips a folder inside his inner jacket pocket.\noverall_soundscape: Cloth rustle.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 4.46, refs: ['loc_dock'] },
      s1_03: { prompt: 'integrated_multimodal_description: [Shot 1] Medium shot on <Picture 1>, man pulls a metal seal from his pocket and speaks: <d>[Chinese] 十分钟内把字签了。 </d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
      s1_04: { prompt: 'integrated_multimodal_description: [Shot 1] Medium shot on <Picture 1> speaking: <d>[Chinese] 你凭什么逼我签字？ </d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
      s1_05: { prompt: 'integrated_multimodal_description: [Shot 1] Medium shot on <Picture 1> speaking: <d>[Chinese] 就凭起诉书在我手里。 </d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
      s1_06: { prompt: 'integrated_multimodal_description: [Shot 1] Medium shot on <Picture 1> speaking: <d>[Chinese] 这笔账早就被人动过。 </d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
      s1_07: { prompt: 'integrated_multimodal_description: [Shot 1] Medium shot on <Picture 1> speaking: <d>[Chinese] 拿出证据来给我看。 </d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
      s1_08: { prompt: 'integrated_multimodal_description: [Shot 1] Medium shot on <Picture 1> speaking: <d>[Chinese] 录音已经在手机里了。 </d>\noverall_soundscape: Wind.\nnon_diegetic_music: N/A', cutMode: 'hard_cut', duration: 5.17, refs: ['loc_dock'] },
    }
    const gdWarn = [
      '---',
      'canvas: Preflight Risk Advisories',
      'packs: [media-studio]',
      '---',
      '## graph',
      'dir_pack:director-pack "Dir" (frozen)',
      'preflight:preflight-check "Pre"',
      'dir_pack -> preflight',
      '## @dir_pack',
      'Warn pack.',
      '## @dir_pack (data)',
      JSON.stringify({ productionScope: 'scene_demo', assetsJson: JSON.stringify(warnAssets), shotsJson: JSON.stringify(warnShots), cuesJson: '[]' }),
    ].join('\n')
    const compWarn = await env.theater.compileGraphdown(gdWarn, '', false, env.sessionId)
    assert.equal(compWarn.ok, true, compWarn.detail || compWarn.error)
    const runWarn = await env.theater.generate(compWarn.project.id, 'preflight', env.sessionId)
    assert.equal(runWarn.ok, true, JSON.stringify(runWarn))
    const preWarn = (await env.theater.state(env.sessionId)).project.nodes.find((n) => n.id === 'preflight')
    assert.equal(preWarn.data.verdict, 'pass', JSON.stringify(preWarn.data.errors))
    assert.ok(preWarn.data.warnings.some((w) => /clips through fabric/i.test(w)))
    assert.ok(preWarn.data.warnings.some((w) => /pop into hands/i.test(w)))
    assert.ok(preWarn.data.warnings.some((w) => /dark-sky lock/i.test(w)))
    assert.ok(preWarn.data.warnings.some((w) => /0-3s dialogue\/crisis hook/i.test(w)))
  } finally {
    if (prevPollMs === undefined) delete process.env.MEDIA_STUDIO_POLL_MS
    else process.env.MEDIA_STUDIO_POLL_MS = prevPollMs
    if (prevSkipAsr === undefined) delete process.env.MEDIA_STUDIO_SKIP_ASR
    else process.env.MEDIA_STUDIO_SKIP_ASR = prevSkipAsr
    if (server) {
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
    await env.cleanup()
  }
})

test('coding-workflow check-suite enforces node --check and node --test in verify mode and skips tests in syntax mode', async () => {
  const env = await makeTempEnv()
  try {
    await writeFile(path.join(env.cwd, 'ok.mjs'), 'export const add = (a, b) => a + b\n')
    await writeFile(path.join(env.cwd, 'broken.mjs'), 'export const bad = (\n')
    await writeFile(path.join(env.cwd, 'ok.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; import { add } from "./ok.mjs"; test("add", () => assert.equal(add(2, 3), 5))\n')
    await writeFile(path.join(env.cwd, 'fail.test.mjs'), 'import test from "node:test"; import assert from "node:assert/strict"; test("fail", () => assert.equal(1, 2))\n')

    const makeGd = (files, suiteMode) => [
      '---',
      `canvas: Check Suite ${suiteMode}`,
      'packs: [coding-workflow]',
      '---',
      '## graph',
      'impl:code-change "Implementation" (frozen)',
      'impl --verifies--> checks:check-suite "Check Suite"',
      '## @impl',
      'Updated files.',
      '## @impl (data)',
      JSON.stringify({ targetFiles: files }),
      '## @checks (data)',
      JSON.stringify({ suiteMode }),
    ].join('\n')

    const passComp = await env.theater.compileGraphdown(makeGd(['ok.mjs', 'ok.test.mjs'], 'verify'), '', false, env.sessionId)
    assert.equal(passComp.ok, true, passComp.detail || passComp.error)
    assert.equal((await env.theater.generate(passComp.project.id, 'checks', env.sessionId)).ok, true)
    const passNode = (await env.theater.state(env.sessionId)).project.nodes.find((n) => n.id === 'checks')
    assert.equal(passNode.data.verdict, 'pass')
    assert.equal(passNode.data.passedCount, 2)

    const syntaxFailComp = await env.theater.compileGraphdown(makeGd(['broken.mjs'], 'syntax'), '', false, env.sessionId)
    assert.equal(syntaxFailComp.ok, true)
    assert.equal((await env.theater.generate(syntaxFailComp.project.id, 'checks', env.sessionId)).ok, true)
    const syntaxFailNode = (await env.theater.state(env.sessionId)).project.nodes.find((n) => n.id === 'checks')
    assert.equal(syntaxFailNode.data.verdict, 'fail')
    assert.equal(syntaxFailNode.output.checks[0].status, 'fail')

    const testFailComp = await env.theater.compileGraphdown(makeGd(['fail.test.mjs'], 'verify'), '', false, env.sessionId)
    assert.equal(testFailComp.ok, true)
    assert.equal((await env.theater.generate(testFailComp.project.id, 'checks', env.sessionId)).ok, true)
    const testFailNode = (await env.theater.state(env.sessionId)).project.nodes.find((n) => n.id === 'checks')
    assert.equal(testFailNode.data.verdict, 'fail')

    const syntaxSkipComp = await env.theater.compileGraphdown(makeGd(['fail.test.mjs'], 'syntax'), '', false, env.sessionId)
    assert.equal(syntaxSkipComp.ok, true)
    assert.equal((await env.theater.generate(syntaxSkipComp.project.id, 'checks', env.sessionId)).ok, true)
    const syntaxSkipNode = (await env.theater.state(env.sessionId)).project.nodes.find((n) => n.id === 'checks')
    assert.equal(syntaxSkipNode.data.verdict, 'pass')
  } finally {
    await env.cleanup()
  }
})

test('lead-only session control methods reject child sessions with canvas-lead-required', async () => {
  const env = await makeTempEnv()
  try {
    const childId = 'session-child-worker'
    const childAgent = {
      id: childId,
      session: { id: childId, header: { id: childId, cwd: env.cwd, parentSession: env.sessionId, agentPreset: 'theater' } },
      cancel() {},
    }
    env.ctx.agents.set(childId, childAgent)
    const created = await env.theater.createProject('Child Guard Check', env.sessionId)
    const projectId = created.activeProjectId
    assert.equal((await env.theater.quietTeam(childId)).error, 'canvas-lead-required')
    assert.equal((await env.theater.openRound('Blocked Round', childId)).error, 'canvas-lead-required')
    assert.equal(env.theater.promptLead(childId, 'hello').error, 'canvas-lead-required')
    assert.equal((await env.theater.replyWorker({ projectId, nodeId: 'writer', text: 'hi', sessionId: childId })).error, 'canvas-lead-required')
  } finally {
    await env.cleanup()
  }
})

test('patchNodes synchronously unskips and reskips conditional agent and target nodes on paused non-loop projects', async () => {
  const env = await makeTempEnv()
  try {
    const gd = [
      '---',
      'canvas: Conditional Patch Sync',
      'auto_run: false',
      '---',
      '## types',
      '- route-card [text, #7C3AED, ROUTE] "Route":',
      '    enabled: boolean -> badge "Enabled"',
      '    body -> markdown "Summary"',
      '## graph',
      'route:route-card "Route"',
      'route -> worker:developer "Worker" (when="route.data.enabled == true") => out:record "Output"',
      '## @route',
      'Initial route.',
      '## @route (data)',
      '{"enabled": false}',
      '## @worker',
      'Build optional output.',
    ].join('\n')
    const compiled = await env.theater.compileGraphdown(gd, '', false, env.sessionId)
    assert.equal(compiled.ok, true, compiled.detail || compiled.error)
    const projectId = compiled.project.id
    await env.theater.setControls({ projectId, paused: true }, env.sessionId)

    const skippedPatch = await env.theater.patchNodes(projectId, [{ id: 'route', body: 'Locked route.', data: { enabled: false } }], env.sessionId)
    assert.equal(skippedPatch.ok, true)
    const afterSkip = (await env.theater.state(env.sessionId)).project.nodes
    assert.equal(afterSkip.find((n) => n.id === 'worker').status, 'skipped')
    assert.equal(afterSkip.find((n) => n.id === 'out').status, 'skipped')

    const unskipPatch = await env.theater.patchNodes(projectId, [{ id: 'route', data: { enabled: true } }], env.sessionId)
    assert.equal(unskipPatch.ok, true)
    const afterUnskip = (await env.theater.state(env.sessionId)).project.nodes
    assert.equal(afterUnskip.find((n) => n.id === 'worker').status, 'idle')
    assert.equal(afterUnskip.find((n) => n.id === 'out').status, 'idle')

    const reskipPatch = await env.theater.patchNodes(projectId, [{ id: 'route', data: { enabled: false } }], env.sessionId)
    assert.equal(reskipPatch.ok, true)
    const afterReskip = (await env.theater.state(env.sessionId)).project.nodes
    assert.equal(afterReskip.find((n) => n.id === 'worker').status, 'skipped')
    assert.equal(afterReskip.find((n) => n.id === 'out').status, 'skipped')
  } finally {
    await env.cleanup()
  }
})
