import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, finishedOutput } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { matchTaskSkills } from '../src/canvas/type-skills.js'
import { readSkills, readSkillsSync } from '../src/workspace.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const MEDIA_URL = /^\/ai-theater\/media\/[A-Za-z0-9._-]+(?:#(?:video|audio))?$/

function skillBody(name, description, extra = '') {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n${description}\n`
}

async function openTheater({ llm, route, selection, perform } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-writeback-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const sessionId = 'lead-session'
  const children = []
  const parent = {
    id: sessionId,
    followup() {},
    steer() {},
    session: {
      id: sessionId,
      header: { id: sessionId, cwd: root, agentPreset: 'theater' },
      append() {},
      requestHeader() { return { config: route || null } },
    },
  }
  const agents = {
    get(id) { return id === sessionId ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      const toolHost = { register(definition) { tools.set(definition.name, definition) }, guard() {}, restrict() {} }
      const child = {
        id: options.sessionId,
        status: 'idle',
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: 1, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: { systemPrompt: { section() {} }, get: () => toolHost, on() {} },
        cancel() { child.status = 'idle' },
        followup() {
          if (child.status === 'running') return
          child.status = 'running'
          queueMicrotask(async () => {
            try { await perform?.({ tools, child, events }) }
            catch (error) { child.failure = error }
            finally {
              events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
              child.status = 'idle'
            }
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, async dispose() {} }
    },
  }
  const ctx = {
    agents,
    get(name) {
      if (name === 'agents') return agents
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel' && selection) return { currentSelection: () => selection }
      return undefined
    },
  }
  const theater = createTheater(ctx, createStore({}), createExtensions())
  theater.rememberLead(parent)
  await theater.setControls({ paused: true }, sessionId)
  return {
    root, sessionId, theater, children, parent,
    async close() {
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('skill matching keeps lexical noise empty and honors explicit names, triggers, roles, and scope', () => {
  const skills = [
    { name: 'release-review', description: 'deployment release risk analysis' },
    { name: 'irrelevant', description: 'write text with an agent' },
    { name: 'release-plan', description: 'release planning' },
    { name: 'visual-audit', description: '检查镜头构图，评估画面质量' },
    { name: 'video-evaluation', description: 'opaque method', triggers: ['frame audit', 'stills'], roles: ['reviewer'], scope: 'evaluation' },
    { name: 'graph-loop', description: 'use video-evaluation', scope: 'orchestration', triggers: ['frame audit'] },
  ]
  assert.deepEqual(matchTaskSkills(skills, 'Analyze deployment release risk'), ['release-review'])
  assert.deepEqual(matchTaskSkills(skills, 'write text'), [])
  assert.deepEqual(matchTaskSkills(skills, '检查镜头构图和画面质量'), ['visual-audit'])
  assert.deepEqual(matchTaskSkills(skills, 'Create HTML. Do not analyze deployment release risk.'), [])
  assert.deepEqual(matchTaskSkills(skills, '创建HTML；不要检查镜头构图和画面质量。'), [])
  assert.deepEqual(matchTaskSkills(skills, 'Analyze deployment release risk without modifying files.'), ['release-review'])
  assert.deepEqual(matchTaskSkills(skills, 'use video-evaluation'), ['video-evaluation'])
  assert.deepEqual(matchTaskSkills(skills, 'Do not use video-evaluation.'), [])
  assert.deepEqual(matchTaskSkills(skills, 'video evaluation of the cut'), ['video-evaluation'])
  assert.deepEqual(matchTaskSkills(skills, 'run a frame audit'), ['video-evaluation'])
  assert.deepEqual(matchTaskSkills(skills, 'review the stills'), ['video-evaluation'])
  assert.deepEqual(matchTaskSkills(skills, 'Do not run a frame audit.'), [])
  assert.deepEqual(matchTaskSkills(skills, 'use video-evaluation', { role: 'writer' }), [])
  assert.deepEqual(matchTaskSkills(skills, 'use video-evaluation', { role: 'reviewer' }), ['video-evaluation'])
  assert.deepEqual(matchTaskSkills(skills, 'use graph-loop now'), [])
  const tied = ['a-skill', 'b-skill', 'c-skill', 'd-skill'].map((name) => ({ name, description: 'opaque method' }))
  assert.deepEqual(matchTaskSkills(tied, 'use a-skill b-skill c-skill d-skill'), ['a-skill', 'b-skill', 'c-skill'])
})

test('skill discovery keeps optional frontmatter off plain skills', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-skill-meta-'))
  try {
    const plainDir = path.join(root, '.agents', 'skills', 'plain-skill')
    const richDir = path.join(root, '.agents', 'skills', 'rich-skill')
    await mkdir(plainDir, { recursive: true })
    await mkdir(richDir, { recursive: true })
    await writeFile(path.join(plainDir, 'SKILL.md'), skillBody('plain-skill', 'Plain method'))
    const triggers = Array.from({ length: 20 }, (_, index) => `trigger-${index}`)
    await writeFile(path.join(richDir, 'SKILL.md'), skillBody('rich-skill', 'Rich method', `triggers: [${triggers.join(', ')}]\nroles: reviewer, writer, reviewer\nscope: evaluation\n`))
    const listed = await readSkills(root)
    assert.deepEqual(readSkillsSync(root), listed)
    assert.deepEqual(listed.find((skill) => skill.name === 'plain-skill'), { name: 'plain-skill', description: 'Plain method' })
    assert.deepEqual(listed.find((skill) => skill.name === 'rich-skill'), {
      name: 'rich-skill',
      description: 'Rich method',
      triggers: triggers.slice(0, 16),
      roles: ['reviewer', 'writer'],
      scope: 'evaluation',
    })
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('capabilities expose configured routes and bare models resolve only to a unique configured id', async () => {
  const models = {
    xai: [{ id: 'grok-exact', name: 'Exact' }, { id: 'xai/grok-4.7', name: 'Grok' }, { id: 'xai/shared-model', name: 'Shared X' }],
    other: [{ id: 'other/shared-model', name: 'Shared O' }],
    alt: [{ id: 'alt/grok-exact', name: 'Alt exact' }],
  }
  const llm = {
    listProviders: () => [{ id: 'xai', name: 'xAI' }, { id: 'other', name: 'Other' }, { id: 'alt', name: 'Alt' }, { id: 'down', name: 'Down' }],
    async listModels(provider) {
      if (provider === 'down') throw new Error('provider down')
      return models[provider]
    },
    async resolveModelInfo() { return { reasoning: { efforts: [{ id: 'high', name: 'High' }] } } },
  }
  const seen = []
  const h = await openTheater({
    llm,
    route: { provider: 'xai', model: 'grok-exact', reasoningEffort: 'low' },
    selection: { provider: 'xai', model: 'grok-exact', reasoningEffort: 'low' },
    perform: async ({ tools, child }) => {
      seen.push(child.session.snapshotEvents().find((event) => event.type === 'subagent/descriptor')?.data)
      await tools.get('edit_node').execute({ body: 'Route checked' })
    },
  })
  try {
    const capabilities = await h.theater.capabilities(h.sessionId)
    assert.deepEqual(capabilities.models, [
      { provider: 'xai', model: 'grok-exact', name: 'Exact', efforts: [{ id: 'high', name: 'High' }] },
      { provider: 'xai', model: 'xai/grok-4.7', name: 'Grok', efforts: [{ id: 'high', name: 'High' }] },
      { provider: 'xai', model: 'xai/shared-model', name: 'Shared X', efforts: [{ id: 'high', name: 'High' }] },
      { provider: 'other', model: 'other/shared-model', name: 'Shared O', efforts: [{ id: 'high', name: 'High' }] },
      { provider: 'alt', model: 'alt/grok-exact', name: 'Alt exact', efforts: [{ id: 'high', name: 'High' }] },
    ])
    assert.deepEqual(capabilities.defaultModel, { provider: 'xai', model: 'grok-exact', reasoningEffort: 'low' })
    assert.deepEqual(capabilities.sessionModel, { provider: 'xai', model: 'grok-exact', reasoningEffort: 'low' })
    assert.equal(capabilities.modelInheritanceHint, 'Omit provider and model on agent nodes to inherit sessionModel; when overriding, use exact provider and model from capabilities.models.')
    assert.deepEqual(capabilities.modelProviderErrors, [{ provider: 'down', error: 'provider down' }])
    assert.equal(capabilities.ok, true)
    assert.ok(capabilities.extensions)
    assert.ok(capabilities.workerEnvironment)
    const cases = [
      ['suffix', { model: 'grok-4.7' }, 'xai', 'xai/grok-4.7'],
      ['exact', { model: 'grok-exact' }, 'xai', 'grok-exact'],
      ['ambiguous', { model: 'shared-model' }, 'xai', 'shared-model'],
      ['explicit', { provider: 'other', model: 'grok-4.7' }, 'other', 'grok-4.7'],
    ]
    for (const [id, routePatch] of cases) {
      assert.equal((await h.theater.upsertNodes(undefined, [
        { id, type: 'agent', body: 'Check the route', context: { includeSkills: false }, ...routePatch },
        { id: `${id}-out`, type: 'record', upstream: [{ id, role: 'target' }] },
      ], h.sessionId)).ok, true)
      assert.equal((await h.theater.generate((await h.theater.state(h.sessionId)).activeProjectId, id, h.sessionId)).ok, true)
    }
    assert.deepEqual(seen.map((item) => [item.agentProvider, item.agentModel]), cases.map(([, , provider, model]) => [provider, model]))
  } finally { await h.close() }
})

test('an unmatched bare model stays unchanged when the catalog is empty', async () => {
  const seen = []
  const h = await openTheater({
    route: { provider: 'plain', model: 'plain-model' },
    perform: async ({ tools, child }) => {
      seen.push(child.session.snapshotEvents().find((event) => event.type === 'subagent/descriptor')?.data)
      await tools.get('edit_node').execute({ body: 'Bare route' })
    },
  })
  try {
    const capabilities = await h.theater.capabilities(h.sessionId)
    assert.deepEqual(capabilities.models, [])
    assert.equal(capabilities.defaultModel, null)
    assert.deepEqual(capabilities.sessionModel, { provider: 'plain', model: 'plain-model' })
    assert.equal(Object.hasOwn(capabilities, 'modelProviderErrors'), false)
    const projectId = (await h.theater.state(h.sessionId)).activeProjectId
    assert.equal((await h.theater.upsertNodes(projectId, [
      { id: 'worker', type: 'agent', model: 'bare-model', body: 'Keep the bare model', context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] },
    ], h.sessionId)).ok, true)
    assert.equal((await h.theater.generate(projectId, 'worker', h.sessionId)).ok, true)
    assert.equal(seen[0].agentProvider, 'plain')
    assert.equal(seen[0].agentModel, 'bare-model')
  } finally { await h.close() }
})

test('edit_node publishes declared workspace images and preserves structured data', async () => {
  const calls = []
  const h = await openTheater({
    perform: async ({ tools }) => {
      calls.push(await tools.get('edit_node').execute({ data: JSON.parse('{"__proto__":{"admin":true},"labelText":"bad"}') }))
      calls.push(await tools.get('edit_node').execute({ output: ['nope'] }))
      let deep = { leaf: 'x' }
      for (let depth = 0; depth < 9; depth += 1) deep = { next: deep }
      calls.push(await tools.get('edit_node').execute({ data: deep }))
      calls.push(await tools.get('edit_node').execute({ data: { blob: 'x'.repeat(70000) } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'x'.repeat(50), frames: ['shots/one.png'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Opening', frames: ['../secret.png', 'shots/one.png'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Opening', frames: ['shots/missing.png'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Opening', frames: ['shots/note.txt'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Opening', frames: ['shots/link.png'] } }))
      calls.push(await tools.get('edit_node').execute({ output: { cover: '.git/config' } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Opening', frames: ['https://example.com/bad path.png'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Opening', frames: ['data:image/png;base64,!!!'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { caption: 'Opening', frames: Array.from({ length: 9 }, () => 'shots/one.png') } }))
      calls.push(await tools.get('edit_node').execute({
        data: { labelText: 'Opening', frames: ['https://example.com/a.png', 'shots/one.png'] },
        output: { cover: 'shots/one.png', note: 'ready' },
      }))
    },
  })
  try {
    await mkdir(path.join(h.root, 'shots'), { recursive: true })
    await writeFile(path.join(h.root, 'shots', 'one.png'), PNG)
    await writeFile(path.join(h.root, 'shots', 'note.txt'), 'not an image')
    await symlink('/etc/hostname', path.join(h.root, 'shots', 'link.png'))
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, title: 'Frames',
      nodeTypes: [{
        id: 'frame-card', group: 'config', title: 'Frames',
        configFields: [{ key: 'labelText', label: 'Label', kind: 'string', maxLength: 40 }],
        card: { version: 1, layout: 'stack', fields: [
          { label: 'Frames', path: ['data', 'frames'], display: 'image' },
          { label: 'Cover', path: ['output', 'cover'], display: 'image' },
        ] },
      }],
      nodes: [
        { id: 'worker', type: 'agent', body: 'Publish the frames', context: { includeSkills: false } },
        { id: 'card', type: 'frame-card', title: 'Frame card' },
      ],
      edges: [{ from: 'worker', to: 'card', role: 'target' }],
    }, '', h.sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal((await h.theater.generate(imported.project.id, 'worker', h.sessionId)).ok, true)
    assert.deepEqual(calls.map((item) => item.error), ['bad-data', 'bad-output', 'bad-data', 'bad-data', 'bad-config', 'bad-artifact-image', 'bad-artifact-image', 'bad-artifact-image', 'bad-artifact-image', 'bad-artifact-image', 'bad-artifact-image', 'bad-artifact-image', 'bad-artifact-image', undefined])
    const card = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'card')
    assert.equal(card.status, 'done')
    assert.equal(card.data.labelText, 'Opening')
    assert.equal(card.data.frames[0], 'https://example.com/a.png')
    assert.match(card.data.frames[1], MEDIA_URL)
    assert.match(card.output.cover, MEDIA_URL)
    assert.equal(card.output.note, 'ready')
    assert.equal(card.writer.source, 'child')
    assert.equal(Object.hasOwn(card.data, '__proto__'), false)
  } finally { await h.close() }
})

test('edit_node publishes declared playable workspace videos and rejects invalid or escaping video paths', async () => {
  const execFileAsync = promisify(execFile)
  const calls = []
  const h = await openTheater({
    perform: async ({ tools }) => {
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Clip', reels: ['../escape.mp4'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Clip', reels: ['clips/missing.mp4'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Clip', reels: ['clips/corrupt.mp4'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Clip', reels: ['clips/link.mp4'] } }))
      calls.push(await tools.get('edit_node').execute({ data: { labelText: 'Clip', reels: Array.from({ length: 9 }, () => 'clips/ok.mp4') } }))
      calls.push(await tools.get('edit_node').execute({
        data: { labelText: 'Clip', reels: ['https://example.com/a.mp4', 'clips/ok.mp4'] },
        output: { master: 'clips/ok.mp4' },
      }))
    },
  })
  try {
    const clipsDir = path.join(h.root, 'clips')
    await mkdir(clipsDir, { recursive: true })
    await execFileAsync('/usr/bin/ffmpeg', [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=green:s=160x90:d=0.5:r=12',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      path.join(clipsDir, 'ok.mp4'),
    ], { timeout: 20000 })
    await writeFile(path.join(clipsDir, 'corrupt.mp4'), 'not a real mp4')
    await symlink('/etc/hostname', path.join(clipsDir, 'link.mp4'))
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, title: 'Reels',
      nodeTypes: [{
        id: 'reel-card', group: 'config', title: 'Reels',
        configFields: [{ key: 'labelText', label: 'Label', kind: 'string', maxLength: 40 }],
        card: { version: 1, layout: 'stack', fields: [
          { label: 'Reels', path: ['data', 'reels'], display: 'media' },
          { label: 'Master', path: ['output', 'master'], display: 'media' },
        ] },
      }],
      nodes: [
        { id: 'worker', type: 'agent', body: 'Publish the reels', context: { includeSkills: false } },
        { id: 'card', type: 'reel-card', title: 'Reel card' },
      ],
      edges: [{ from: 'worker', to: 'card', role: 'target' }],
    }, '', h.sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal((await h.theater.generate(imported.project.id, 'worker', h.sessionId)).ok, true)
    assert.deepEqual(calls.map((item) => item.error), ['bad-artifact-media', 'bad-artifact-media', 'bad-artifact-media', 'bad-artifact-media', 'bad-artifact-media', undefined])
    const card = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'card')
    assert.equal(card.status, 'done')
    assert.equal(card.data.reels[0], 'https://example.com/a.mp4')
    assert.match(card.data.reels[1], MEDIA_URL)
    assert.match(card.output.master, MEDIA_URL)
  } finally { await h.close() }
})

test('text nodes still require a body while declared config nodes accept structured output', async () => {
  const calls = []
  const h = await openTheater({
    perform: async ({ tools, child }) => {
      const id = child.ctx.__aitBox.target.node.id
      if (id === 'empty-text') calls.push(['empty', await tools.get('edit_node').execute({ data: { note: 'missing' } })])
      if (id === 'kept-text') calls.push(['kept', await tools.get('edit_node').execute({ data: { note: 'added' }, output: { summary: 'kept' } })])
      if (id === 'spec') calls.push(['spec', await tools.get('edit_node').execute({ data: { note: 'spec' }, output: { ready: true } })])
    },
  })
  try {
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, title: 'Structured writeback',
      nodeTypes: [{ id: 'spec-card', group: 'config', title: 'Spec' }],
      nodes: [
        { id: 'empty-writer', type: 'agent', body: 'Try empty text', context: { includeSkills: false } },
        { id: 'empty-text', type: 'record' },
        { id: 'kept-writer', type: 'agent', body: 'Add structure', context: { includeSkills: false } },
        { id: 'kept-text', type: 'record', body: 'Existing copy' },
        { id: 'spec-writer', type: 'agent', body: 'Write the spec', context: { includeSkills: false } },
        { id: 'spec', type: 'spec-card' },
      ],
      edges: [
        { from: 'empty-writer', to: 'empty-text', role: 'target' },
        { from: 'kept-writer', to: 'kept-text', role: 'target' },
        { from: 'spec-writer', to: 'spec', role: 'target' },
      ],
    }, '', h.sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const projectId = imported.project.id
    assert.equal((await h.theater.generate(projectId, 'empty-writer', h.sessionId)).ok, false)
    const empty = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'empty-text')
    assert.equal(calls[0][1].error, 'empty-output')
    assert.equal(empty.body, '')
    assert.equal(empty.data?.note, undefined)
    assert.equal((await h.theater.generate(projectId, 'kept-writer', h.sessionId)).ok, true)
    const kept = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'kept-text')
    assert.equal(kept.body, 'Existing copy')
    assert.equal(kept.data.note, 'added')
    assert.equal(kept.output.summary, 'kept')
    assert.equal(kept.status, 'done')
    assert.equal(kept.writer.source, 'child')
    assert.equal((await h.theater.generate(projectId, 'spec-writer', h.sessionId)).ok, true)
    const spec = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'spec')
    assert.equal(spec.data.note, 'spec')
    assert.equal(spec.output.ready, true)
    assert.equal(spec.status, 'done')
    assert.equal(spec.writer.source, 'child')
  } finally { await h.close() }
})

test('workflow status reports export drift only after a project has been exported', async () => {
  const h = await openTheater()
  try {
    const projectId = (await h.theater.state(h.sessionId)).activeProjectId
    const before = await h.theater.workflowStatus(projectId, h.sessionId)
    assert.equal(before.ok, true)
    assert.equal(Object.hasOwn(before, 'exportStale'), false)
    const exported = await h.theater.exportOrchestration(projectId, 'workflow.orchestration.json', h.sessionId)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    const fresh = await h.theater.workflowStatus(projectId, h.sessionId)
    assert.equal(fresh.exportStale, false)
    assert.equal(Object.hasOwn(fresh, 'lastExportFile'), false)
    const snapshot = (await h.theater.state(h.sessionId)).project
    await h.theater.saveProject({ ...snapshot, viewport: { x: 180, y: -90, zoom: 1.25 } }, h.sessionId)
    const afterPan = await h.theater.workflowStatus(projectId, h.sessionId)
    assert.equal(afterPan.exportStale, false)
    const other = await h.theater.createProject('Unrelated Project', h.sessionId)
    await h.theater.upsertNodes(other.project.id, [{ id: 'other-note', type: 'record', body: 'Other canvas change' }], h.sessionId)
    const afterOther = await h.theater.workflowStatus(projectId, h.sessionId)
    assert.equal(afterOther.exportStale, false)
    const changed = await h.theater.configureWorkflow(projectId, { enabled: false, maxRounds: 3 }, h.sessionId)
    assert.equal(changed.ok, true, JSON.stringify(changed))
    assert.equal(changed.exportStale, true)
    assert.equal(changed.lastExportFile, 'workflow.orchestration.json')
    const stale = await h.theater.workflowStatus(projectId, h.sessionId)
    assert.equal(stale.exportStale, true)
    assert.equal(stale.lastExportFile, 'workflow.orchestration.json')
    await h.theater.deleteProject(projectId, h.sessionId)
    const replacement = await h.theater.workflowStatus(undefined, h.sessionId)
    assert.equal(replacement.ok, true)
    assert.notEqual(replacement.projectId, projectId)
    assert.equal(Object.hasOwn(replacement, 'exportStale'), false)
  } finally { await h.close() }
})

test('automatic skill matching reads connected target titles and the writer role', async () => {
  const h = await openTheater()
  try {
    const skillDir = path.join(h.root, '.agents', 'skills', 'frame-check')
    await mkdir(skillDir, { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), skillBody('frame-check', 'Opaque frame method', 'roles: [writer]\nscope: evaluation\n'))
    await h.theater.updateSettings({ skillMode: 'free', skillAssignments: {} }, h.sessionId)
    const projectId = (await h.theater.state(h.sessionId)).activeProjectId
    assert.equal((await h.theater.upsertNodes(projectId, [
      { id: 'worker', type: 'agent', role: 'writer', title: 'Hold', body: 'Hold the result.' },
      { id: 'card', type: 'record', title: 'frame-check', upstream: [{ id: 'worker', role: 'target' }] },
    ], h.sessionId)).ok, true)
    const matched = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'worker')
    assert.ok(matched.skillTrace.some((entry) => entry.name === 'frame-check' && entry.source === 'match'), JSON.stringify(matched.skillTrace))
    const quiet = await h.theater.createProject('Quiet', h.sessionId)
    assert.equal((await h.theater.upsertNodes(quiet.project.id, [
      { id: 'worker', type: 'agent', role: 'planner', title: 'Hold', body: 'Use frame-check.' },
      { id: 'card', type: 'record', title: 'frame-check', upstream: [{ id: 'worker', role: 'target' }] },
    ], h.sessionId)).ok, true)
    const reviewer = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'worker')
    assert.equal(reviewer.skillTrace.some((entry) => entry.name === 'frame-check'), false, JSON.stringify(reviewer.skillTrace))
  } finally { await h.close() }
})

test('data-only writeback on a custom config card settles the writer and unblocks downstream consumers', async () => {
  const h = await openTheater({
    perform: async ({ tools, child }) => {
      const id = child.ctx.__aitBox.target.node.id
      if (id === 'evidence') {
        await tools.get('edit_node').execute({ data: { labelText: 'Captured', frames: ['shots/one.png'] } })
      } else {
        await tools.get('edit_node').execute({ body: 'Reviewed captured evidence' })
      }
    },
  })
  try {
    await mkdir(path.join(h.root, 'shots'), { recursive: true })
    await writeFile(path.join(h.root, 'shots', 'one.png'), PNG)
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, title: 'Evidence Chain',
      nodeTypes: [{
        id: 'evidence-card', group: 'config', title: 'Evidence',
        configFields: [{ key: 'labelText', label: 'Label', kind: 'string', maxLength: 40 }],
        card: { version: 1, layout: 'stack', fields: [{ label: 'Frames', path: ['data', 'frames'], display: 'image' }] },
      }],
      nodes: [
        { id: 'producer', type: 'agent', body: 'Capture frames', context: { includeSkills: false, includeTarget: true } },
        { id: 'evidence', type: 'evidence-card', title: 'Evidence' },
        { id: 'reviewer', type: 'agent', body: 'Review frames', context: { includeSkills: false } },
        { id: 'report', type: 'record', title: 'Report' },
      ],
      edges: [
        { from: 'producer', to: 'evidence', role: 'target' },
        { from: 'evidence', to: 'reviewer', role: 'source' },
        { from: 'reviewer', to: 'report', role: 'target' },
      ],
    }, '', h.sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.deepEqual(autoReadyIds(imported.project), ['producer'])
    assert.equal((await h.theater.generate(imported.project.id, 'producer', h.sessionId)).ok, true)
    const mid = (await h.theater.state(h.sessionId)).project
    const evidence = mid.nodes.find((node) => node.id === 'evidence')
    assert.equal(evidence.status, 'done')
    assert.equal(evidence.data.labelText, 'Captured')
    assert.match(evidence.data.frames[0], MEDIA_URL)
    assert.equal(finishedOutput(evidence, mid), true)
    assert.deepEqual(autoReadyIds(mid), ['reviewer'])
    assert.equal((await h.theater.generate(imported.project.id, 'reviewer', h.sessionId)).ok, true)
    const done = (await h.theater.state(h.sessionId)).project
    assert.equal(done.nodes.find((node) => node.id === 'report').body, 'Reviewed captured evidence')
    assert.deepEqual(autoReadyIds(done), [])
  } finally { await h.close() }
})

test('workflow builder copies document the new discovery and writeback contracts', async () => {
  const bundled = await readFile(new URL('../agent/workflow-builder/SKILL.md', import.meta.url), 'utf8')
  const copyUrl = new URL('../.agents/skills/workflow-builder/SKILL.md', import.meta.url)
  if (existsSync(copyUrl)) {
    assert.equal(await readFile(copyUrl, 'utf8'), bundled)
  }
  assert.match(bundled, /sessionModel/)
  assert.match(bundled, /display: "media"/)
  assert.match(bundled, /exportStale: true/)
})
