import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, nodeInputHash } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { createUserMessage, fallbackCreateUserMessage, loadHostExport, loadSchemastery, resolveDshRoot } from '../src/runtime/host-imports.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')

function shotType() {
  return {
    id: 'shot-script',
    group: 'media',
    title: 'Shot Script',
    autoRun: true,
    executor: 'skill-script',
    script: { skill: 'stability-pack', name: 'render.mjs', timeoutSec: 30 },
    configFields: [
      { key: 'mode', label: 'Mode', kind: 'enum', values: ['synthetic', 'external'] },
      { key: 'duration', label: 'Duration', kind: 'number', min: 1, max: 15 },
      { key: 'renderState', label: 'Render State', kind: 'enum', values: ['pending', 'ready', 'failed'] },
      { key: 'measuredSec', label: 'Measured', kind: 'number', min: 0, max: 60 },
      { key: 'durationSec', label: 'Duration Sec', kind: 'number', min: 0, max: 3600 },
      { key: 'qaPassed', label: 'QA Passed', kind: 'boolean' },
      { key: 'mediaUrl', label: 'Media', kind: 'string', maxLength: 2048 },
      { key: 'masterUrl', label: 'Master', kind: 'string', maxLength: 2048 },
    ],
    defaults: {
      data: {
        mode: 'synthetic',
        duration: 5,
        renderState: 'pending',
        measuredSec: 0,
        durationSec: 0,
        qaPassed: false,
        mediaUrl: '',
        masterUrl: '',
      },
    },
    card: {
      version: 1,
      layout: 'stack',
      fields: [
        { label: 'State', path: ['data', 'renderState'], display: 'badge' },
        { label: 'Media', path: ['data', 'mediaUrl'], display: 'media' },
        { label: 'Master', path: ['data', 'masterUrl'], display: 'media' },
      ],
    },
  }
}

function shotData(overrides = {}) {
  return {
    mode: 'synthetic',
    duration: 5,
    renderState: 'pending',
    measuredSec: 0,
    durationSec: 0,
    qaPassed: false,
    mediaUrl: '',
    masterUrl: '',
    ...overrides,
  }
}

function orchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: 'Skill script stability',
    autoRun: true,
    nodeTypes: [shotType()],
    nodes: [
      { id: 'brief', type: 'record', title: 'Brief', body: 'Opening frame' },
      { id: 'shot', type: 'shot-script', title: 'Shot', data: shotData() },
    ],
    edges: [{ id: 'brief-shot', from: 'brief', to: 'shot', role: 'source' }],
  }
}

async function openTheater() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'canvas-oss-stability-'))
  const profile = path.join(dir, 'profile')
  const cwd = path.join(dir, 'workspace')
  await mkdir(profile, { recursive: true })
  await mkdir(cwd, { recursive: true })
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  const agents = new Map()
  const sessions = new Map()
  const ctx = {
    agents,
    get(name) {
      if (name === 'agents') return agents
      if (name === 'sessions') return sessions
      return null
    },
  }
  const extensions = createExtensions()
  const theater = createTheater(ctx, createStore(), extensions)
  function addSession(id, { parent = '', status = 'idle' } = {}) {
    const session = {
      id,
      header: {
        id,
        cwd,
        agentPreset: 'theater',
        ...(parent ? { parentSession: { id: parent } } : {}),
      },
    }
    const agent = { id, status, session, followup() {}, steer() {} }
    agents.set(id, agent)
    sessions.set(id, session)
    return agent
  }
  return {
    dir,
    cwd,
    theater,
    extensions,
    addSession,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(dir, { recursive: true, force: true })
    },
  }
}

async function projectOf(theater, sessionId) {
  const state = await theater.state(sessionId)
  assert.equal(state.ok, true, JSON.stringify(state))
  return state.project
}

test('a finished skill-script keeps its published result without retriggering itself', async () => {
  const h = await openTheater()
  let calls = 0
  const remove = h.extensions.registerNodeExecutor('shot-script', async () => {
    calls += 1
    return {
      ok: true,
      body: 'Rendered shot',
      data: shotData({
        renderState: 'ready',
        measuredSec: 4.2,
        durationSec: 4.2,
        qaPassed: true,
        mediaUrl: 'frames/shot.png',
        masterUrl: 'frames/shot.png',
      }),
    }
  })
  try {
    const lead = h.addSession('session-script')
    h.theater.rememberLead(lead)
    await mkdir(path.join(h.cwd, 'frames'), { recursive: true })
    await writeFile(path.join(h.cwd, 'frames', 'shot.png'), PNG)
    const paused = await h.theater.setControls({ paused: true }, lead.id)
    assert.equal(paused.ok, true, JSON.stringify(paused))
    const imported = await h.theater.importOrchestration(orchestration(), '', lead.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const ran = await h.theater.generate(imported.activeProjectId, 'shot', lead.id)
    assert.equal(ran.ok, true, JSON.stringify(ran))
    const project = await projectOf(h.theater, lead.id)
    const shot = project.nodes.find((node) => node.id === 'shot')
    assert.equal(shot.status, 'done')
    assert.equal(shot.data.mode, 'synthetic')
    assert.equal(shot.data.duration, 5)
    assert.equal(shot.data.renderState, 'ready')
    assert.match(shot.data.mediaUrl, /^\/ai-theater\/media\/[A-Za-z0-9-]+/)
    assert.match(shot.data.masterUrl, /^\/ai-theater\/media\/[A-Za-z0-9-]+/)
    assert.equal(shot.inputHash, nodeInputHash(project, shot).hash)
    assert.equal(autoReadyIds(project).includes('shot'), false)
    const resumed = await h.theater.setControls({ paused: false, projectId: project.id }, lead.id)
    assert.equal(resumed.ok, true, JSON.stringify(resumed))
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal(calls, 1)
    const settled = await projectOf(h.theater, lead.id)
    assert.equal(autoReadyIds(settled).includes('shot'), false)

    const configured = structuredClone(settled)
    configured.nodes.find((node) => node.id === 'shot').data.duration = 8
    assert.equal(autoReadyIds(configured).includes('shot'), true)
    const published = structuredClone(settled)
    const publishedShot = published.nodes.find((node) => node.id === 'shot')
    publishedShot.data.renderState = 'failed'
    publishedShot.data.measuredSec = 9
    publishedShot.data.mediaUrl = '/ai-theater/media/published-result-field'
    assert.equal(nodeInputHash(published, publishedShot).hash, publishedShot.inputHash)
    assert.equal(autoReadyIds(published).includes('shot'), false)

    const upstream = structuredClone(settled)
    upstream.nodes.find((node) => node.id === 'brief').body = 'Changed opening frame'
    assert.equal(autoReadyIds(upstream).includes('shot'), true)
    const userConfig = structuredClone(settled)
    userConfig.nodes.find((node) => node.id === 'shot').data.mode = 'external'
    assert.notEqual(nodeInputHash(userConfig, userConfig.nodes.find((node) => node.id === 'shot')).hash, settled.nodes.find((node) => node.id === 'shot').inputHash)
  } finally {
    remove()
    await h.close()
  }
})

test('claimProject rejects a child, protects a live owner, and unlocks an offline project', async () => {
  const h = await openTheater()
  try {
    const owner = h.addSession('session-owner', { status: 'running' })
    const replacement = h.addSession('session-next')
    const child = h.addSession('session-child', { parent: owner.id })
    h.theater.rememberLead(replacement)
    const created = await h.theater.createProject('Persisted canvas', owner.id)
    assert.equal(created.ok, true, JSON.stringify(created))
    const projectId = created.activeProjectId
    assert.equal((await h.theater.claimProject(projectId, child.id)).error, 'canvas-lead-required')
    assert.equal((await h.theater.claimProject(projectId, '')).error, 'session-required')
    assert.equal((await h.theater.claimProject('missing-project', replacement.id)).error, 'no-project')
    const blocked = await h.theater.claimProject(projectId, replacement.id)
    assert.equal(blocked.error, 'canvas-owned-by-active-session')
    assert.equal((await h.theater.setControls({ paused: true, projectId }, replacement.id)).error, 'canvas-owned-by-another-session')
    const forced = await h.theater.claimProject(projectId, replacement.id, { force: true })
    assert.equal(forced.ok, true, JSON.stringify(forced))
    assert.equal(forced.claimed, true)
    assert.equal(forced.previousSessionId, owner.id)
    assert.equal(forced.project.executionSessionId, replacement.id)
    assert.equal((await h.theater.setControls({ paused: true, projectId }, replacement.id)).ok, true)

    const staleOwner = h.addSession('session-stale', { status: 'idle' })
    const stale = await h.theater.createProject('Abandoned canvas', staleOwner.id)
    const staleId = stale.activeProjectId
    assert.equal(stale.project.executionSessionId, staleOwner.id)
    const claimed = await h.theater.claimProject(staleId, replacement.id)
    assert.equal(claimed.ok, true, JSON.stringify(claimed))
    assert.equal(claimed.previousSessionId, staleOwner.id)
    assert.equal(claimed.project.executionSessionId, replacement.id)
    const controls = await h.theater.setControls({ paused: true, projectId: staleId }, replacement.id)
    assert.equal(controls.ok, true, JSON.stringify(controls))
    const note = await h.theater.upsertNode(staleId, { id: 'note', type: 'record', body: 'Ready' }, replacement.id)
    assert.equal(note.ok, true, JSON.stringify(note))
    const started = await h.theater.startGenerate(staleId, 'note', replacement.id)
    assert.notEqual(started.error, 'canvas-owned-by-another-session')
    assert.equal(started.ok, true, JSON.stringify(started))

    const fresh = await h.theater.state(replacement.id)
    const blankId = fresh.projects.find((item) => item.id !== projectId && item.id !== staleId)?.id
    assert.equal(typeof blankId, 'string')
  } finally {
    await h.close()
  }
})

test('claimProject binds an unowned project and a live lead can force a takeover', async () => {
  const h = await openTheater()
  try {
    const lead = h.addSession('session-claim')
    h.theater.rememberLead(lead)
    const initial = await h.theater.state(lead.id)
    assert.equal(initial.project.executionSessionId || '', '')
    const claimed = await h.theater.claimProject(initial.activeProjectId, lead.id)
    assert.equal(claimed.ok, true, JSON.stringify(claimed))
    assert.equal(claimed.previousSessionId, '')
    assert.equal(claimed.project.executionSessionId, lead.id)
    const again = await h.theater.claimProject(initial.activeProjectId, lead.id)
    assert.equal(again.claimed, true)
    assert.equal(again.previousSessionId, lead.id)

    const live = h.addSession('session-live', { status: 'live' })
    const other = h.addSession('session-other')
    const project = await h.theater.createProject('Live owner', live.id)
    const refused = await h.theater.claimProject(project.activeProjectId, other.id, { force: false })
    assert.equal(refused.error, 'canvas-owned-by-active-session')
    const taken = await h.theater.claimProject(project.activeProjectId, other.id, { force: true })
    assert.equal(taken.ok, true, JSON.stringify(taken))
    assert.equal(taken.project.executionSessionId, other.id)
    const controls = await h.theater.setControls({ paused: false, projectId: project.activeProjectId }, other.id)
    assert.equal(controls.ok, true, JSON.stringify(controls))
    const node = await h.theater.upsertNode(project.activeProjectId, { id: 'owned-note', type: 'record', body: 'Claimed' }, other.id)
    assert.equal(node.ok, true, JSON.stringify(node))
    const started = await h.theater.startGenerate(project.activeProjectId, 'owned-note', other.id)
    assert.equal(started.ok, true, JSON.stringify(started))
  } finally {
    await h.close()
  }
})

test('host imports honor DSH_ROOT and fall back when the package is absent', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'canvas-host-imports-'))
  try {
    await writeFile(path.join(directory, 'package.json'), '{"name":"fake-dsh"}\n')
    assert.equal(resolveDshRoot({ DSH_ROOT: directory }), directory)
    const missing = path.join(directory, 'missing-dsh-root')
    assert.notEqual(resolveDshRoot({ DSH_ROOT: missing }), missing)
    const installed = resolveDshRoot({})
    if (installed) assert.equal(typeof loadHostExport('@deepseek-ai/dsh-llm', 'createUserMessage'), 'function')
    assert.equal(loadHostExport('@deepseek-ai/dsh-llm', 'createUserMessage', { searchPaths: [path.join(directory, 'package.json')] }), null)
    const fallback = fallbackCreateUserMessage({ content: [{ type: 'text', text: 'portable hello' }], source: { kind: 'user' } })
    assert.equal(fallback.role, 'user')
    assert.equal(fallback.content[0].text, 'portable hello')
    assert.equal(fallback.source.kind, 'user')
    const message = createUserMessage({ content: [{ type: 'text', text: 'portable hello' }], source: { kind: 'user' } })
    assert.equal(message.role, 'user')
    assert.equal(message.content[0].text, 'portable hello')
    const schema = loadSchemastery()
    if (schema) assert.equal(typeof schema.object, 'function')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
