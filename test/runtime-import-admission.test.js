import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { blankProject, normalizeProject } from '../src/logic.js'
import { getNodeType, getNodeTypeReference, listNodeTypes } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { createTemplateController } from '../src/workflow/templates.js'

function rejectedGraph(fresh, reference) {
  return {
    nodeTypes: [{ id: fresh, group: 'text', autoRun: true }, { id: 'admission-existing-declaration', group: 'config', title: 'Rejected replacement' }, reference],
    nodes: [{ id: 'worker', type: 'agent', role: 'reviewer' }, { id: 'result', type: fresh }, { id: 'review', type: 'record' }, { id: 'recorder', type: 'agent' }, { id: 'record', type: 'record' }],
    edges: [{ from: 'worker', to: 'result', role: 'target' }, { from: 'worker', to: 'review', role: 'target' }, { from: 'recorder', to: 'record', role: 'target' }],
    workflow: { enabled: true, maxRounds: 1, workerIds: ['worker'], reviewIds: ['review'], recordId: 'record' },
  }
}

function registrations(extensions) {
  const off = extensions.registerNodeType({ id: 'admission-installed', group: 'config', executable: false, autoRun: false, defaults: { data: { stable: true } } })
  normalizeProject({ nodeTypes: [{ id: 'admission-existing-declaration', group: 'text', title: 'Original declaration' }], nodes: [], edges: [] })
  return { off, reference: getNodeTypeReference('admission-installed') }
}

test('constructor admission rejects an independent-review violation without registering any proposed type or saving or scheduling', async () => {
  const extensions = createExtensions()
  const { off, reference } = registrations(extensions)
  const fresh = 'admission-constructor-fresh'
  const removeTemplate = extensions.registerWorkflowTemplate({ id: 'admission-rejected-constructor', title: 'Rejected graph' }, () => rejectedGraph(fresh, reference))
  let saves = 0
  let schedules = 0
  const current = { projects: {} }
  const controller = createTemplateController({
    extensions, enqueue: (run) => run(), canvasFor: () => ({ async snapshot() { return current }, async update() { saves += 1; return current } }),
    stateBody: () => ({ ok: true }), makeProject: blankProject, normalizeProject, authorize: () => true, schedule: () => { schedules += 1 },
  })
  const before = listNodeTypes()
  try {
    const rejected = await controller.instantiateTemplate('admission-rejected-constructor', {}, 'admission-owner')
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, 'workflow-reviewer-not-independent')
    assert.equal(getNodeType(fresh), undefined)
    assert.deepEqual(listNodeTypes(), before)
    assert.equal(saves, 0)
    assert.equal(schedules, 0)
    assert.deepEqual(current.projects, {})
  } finally { removeTemplate(); off() }
})

test('direct import rejects an independent-review violation before registration and preserves existing project storage', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-admission-'))
  const previousProfile = process.env.DSH_PROFILE_DIR
  const previousFetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  let networkCalls = 0
  globalThis.fetch = async () => { networkCalls += 1; throw new Error('No network allowed') }
  const extensions = createExtensions()
  const { off, reference } = registrations(extensions)
  const fresh = 'admission-direct-fresh'
  const session = { id: 'session-admission', header: { cwd: root, agentPreset: 'theater' } }
  const sessions = new Map([[session.id, session]])
  const theater = createTheater({ get(name) { return name === 'sessions' ? sessions : undefined } }, createStore({ apiKey: '', baseUrl: 'http://127.0.0.1:9' }), extensions)
  try {
    theater.rememberLead({ session })
    await theater.state(session.id)
    await theater.setControls({ paused: true }, session.id)
    const canvasPath = path.join(root, '.ai-theater', 'canvas.json')
    const beforeDisk = await readFile(canvasPath, 'utf8')
    const before = listNodeTypes()
    const rejected = await theater.importOrchestration({ kind: 'theater-orchestration', version: 1, ...rejectedGraph(fresh, reference) }, '', session.id)
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, 'workflow-reviewer-not-independent')
    assert.equal(getNodeType(fresh), undefined)
    assert.deepEqual(listNodeTypes(), before)
    assert.equal(await readFile(canvasPath, 'utf8'), beforeDisk)
    assert.equal(networkCalls, 0)
  } finally {
    await theater.dispose()
    off()
    globalThis.fetch = previousFetch
    if (previousProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfile
    await rm(root, { recursive: true, force: true })
  }
})

test('successful constructor admission registers its declaration and persists normalized defaults before scheduling', async () => {
  const extensions = createExtensions()
  const fresh = 'admission-accepted-fresh'
  const off = extensions.registerWorkflowTemplate({ id: 'admission-accepted-constructor' }, () => ({
    nodeTypes: [{ id: fresh, group: 'text', defaults: { prompt: 'Declared prompt' } }], nodes: [{ id: 'result', type: fresh }], edges: [],
  }))
  let saves = 0
  let schedules = 0
  const current = { projects: {} }
  const controller = createTemplateController({
    extensions, enqueue: (run) => run(), canvasFor: () => ({ async snapshot() { return current }, async update(run) { saves += 1; await run(current); return current } }),
    stateBody: (data) => ({ ok: true, project: data.projects[data.activeProjectId] }), makeProject: blankProject, normalizeProject, authorize: () => true,
    schedule: () => { assert.equal(saves, 1); assert.ok(getNodeType(fresh)); schedules += 1 },
  })
  try {
    assert.equal(getNodeType(fresh), undefined)
    const accepted = await controller.instantiateTemplate('admission-accepted-constructor', {}, 'admission-owner')
    assert.equal(accepted.ok, true, JSON.stringify(accepted))
    assert.equal(accepted.project.nodes.find((node) => node.id === 'result').prompt, 'Declared prompt')
    assert.ok(getNodeType(fresh))
    assert.equal(saves, 1)
    assert.equal(schedules, 1)
  } finally { off() }
})
