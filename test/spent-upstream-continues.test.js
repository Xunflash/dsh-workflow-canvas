import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { attemptsStillOpen, autoReadyIds, normalizeProject } from '../src/logic.js'
import { registerNodeTypeScoped } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const PROMPT = '书生站在门口'
const BUDGET = 1
const MEDIA_TYPE = 'test-picture'

const unregisterPicture = registerNodeTypeScoped({
  id: MEDIA_TYPE,
  group: 'media',
  executable: true,
  autoRun: true,
  executor: MEDIA_TYPE,
})
test.after(() => unregisterPicture())

function agent(id, fields = {}) {
  return {
    id,
    type: 'agent',
    title: id,
    body: '画',
    status: 'idle',
    error: '',
    attempts: 0,
    frozen: false,
    ...fields,
  }
}

function picture(id, fields = {}) {
  return {
    id,
    type: MEDIA_TYPE,
    title: id,
    status: 'idle',
    error: '',
    attempts: 0,
    prompt: PROMPT,
    media: null,
    images: [],
    ...fields,
  }
}

function graph(nodes, edges) {
  return normalizeProject({
    id: 'spentupstream',
    title: '用尽上游',
    nodes,
    edges,
  })
}

function idsOf(project) {
  return autoReadyIds(project, {}, BUDGET)
}

function find(project, id) {
  return project.nodes.find((node) => node.id === id)
}

test('a spent no-key writer is left alone and its prompted picture remains waiting', () => {
  const project = graph(
    [
      agent('writernokey', { status: 'error', error: 'no-key', attempts: 2 }),
      picture('imagenokey1'),
    ],
    [{ id: 'edgenokey1', from: 'writernokey', to: 'imagenokey1', role: 'target' }],
  )
  const writer = find(project, 'writernokey')
  const image = find(project, 'imagenokey1')
  assert.equal(attemptsStillOpen(writer.attempts, BUDGET), false)
  assert.equal(image.media, null)
  assert.equal(image.images.length, 0)
  assert.equal(image.prompt, PROMPT)
  const ids = idsOf(project)
  assert.equal(ids.includes(writer.id), false, JSON.stringify(ids))
  assert.equal(writer.error, 'no-key')
  assert.equal(ids.includes(image.id), false, JSON.stringify(ids))
})

test('a bad-url writer stays closed while its budget is open and its prompted picture remains waiting', () => {
  const project = graph(
    [
      agent('writerbadurl', { status: 'error', error: 'bad-url', attempts: 1 }),
      picture('imagebadurl'),
    ],
    [{ id: 'edgebadurl', from: 'writerbadurl', to: 'imagebadurl', role: 'target' }],
  )
  const writer = find(project, 'writerbadurl')
  const image = find(project, 'imagebadurl')
  assert.equal(attemptsStillOpen(writer.attempts, BUDGET), true)
  assert.equal(image.media, null)
  assert.equal(image.images.length, 0)
  assert.equal(image.prompt, PROMPT)
  const ids = idsOf(project)
  assert.equal(ids.includes(writer.id), false, JSON.stringify(ids))
  assert.equal(writer.error, 'bad-url')
  assert.equal(ids.includes(image.id), false, JSON.stringify(ids))
})

test('a generating writer, an idle writer, a frozen writer, and an empty auto-run text keep their dependents waiting', () => {
  const remove = registerNodeTypeScoped({
    id: 'empty-note',
    group: 'text',
    executable: true,
    autoRun: true,
    executor: 'text',
  })
  try {
    const project = graph(
      [
        agent('writergener1', { status: 'generating', error: '', attempts: 1 }),
        picture('imagegener01'),
        agent('writeridle01', { status: 'idle', error: '', attempts: 0 }),
        picture('imageidle001'),
        agent('writerfrozen', { status: 'idle', error: '', attempts: 0, frozen: true }),
        picture('imagefrozen'),
        { id: 'emptynote01', type: 'empty-note', title: '场记', body: '', status: 'idle', error: '' },
        picture('notedepend1'),
        picture('readyimage1'),
      ],
      [
        { id: 'edgegener01', from: 'writergener1', to: 'imagegener01', role: 'target' },
        { id: 'edgeidle001', from: 'writeridle01', to: 'imageidle001', role: 'target' },
        { id: 'edgefrozen', from: 'writerfrozen', to: 'imagefrozen', role: 'target' },
        { id: 'edgenote001', from: 'emptynote01', to: 'notedepend1', role: 'source' },
      ],
    )
    const note = find(project, 'emptynote01')
    assert.equal(note.body, '')
    assert.equal(note.type, 'empty-note')
    const ids = idsOf(project)
    assert.equal(ids.includes('imagegener01'), false, JSON.stringify(ids))
    assert.equal(ids.includes('imageidle001'), false, JSON.stringify(ids))
    assert.equal(ids.includes('writerfrozen'), false, JSON.stringify(ids))
    assert.equal(ids.includes('imagefrozen'), false, JSON.stringify(ids))
    assert.equal(ids.includes('notedepend1'), false, JSON.stringify(ids))
    assert.equal(ids.includes('readyimage1'), true, JSON.stringify(ids))
  } finally {
    remove()
  }
})

test('generate holds an unsettled failed writer target without charging it or calling the provider', async () => {
  const harness = await openTheater()
  const gateway = installFetch()
  try {
    await harness.theater.updateSettings({
      runMode: 'manual',
      skillMode: 'preset',
      skillAssignments: {},
      apiKey: '',
      baseUrl: 'http://127.0.0.1:9',
    })
    const projectId = (await harness.theater.createProject('坏地址写手仍可画')).activeProjectId
    assert.equal((await harness.theater.upsertNode(projectId, {
      id: 'writerbadurl', type: 'agent', title: '写手', body: '画',
    })).ok, true)
    assert.equal((await harness.theater.upsertNode(projectId, {
      id: 'imagebadurl', type: MEDIA_TYPE, title: '海报', prompt: PROMPT,
    })).ok, true)
    assert.equal((await harness.theater.connect(projectId, 'writerbadurl', 'imagebadurl', undefined, 'target')).ok, true)
    await harness.store.update((data) => {
      const project = data.projects[projectId]
      const writer = project.nodes.find((node) => node.id === 'writerbadurl')
      const image = project.nodes.find((node) => node.id === 'imagebadurl')
      writer.status = 'error'
      writer.error = 'bad-url'
      writer.attempts = 1
      image.prompt = PROMPT
      image.status = 'idle'
      image.error = ''
      image.attempts = 0
      image.media = null
      image.images = []
      const edge = project.edges.find((item) => item.role === 'target' && item.to === 'imagebadurl')
      edge.verdict = ''
      edge.sourceStamp = ''
      edge.readHash = ''
    })
    const before = await projectOf(harness.theater, projectId)
    const beforeWriter = before.nodes.find((node) => node.id === 'writerbadurl')
    const beforeImage = structuredClone(before.nodes.find((node) => node.id === 'imagebadurl'))
    assert.equal(attemptsStillOpen(beforeWriter.attempts, BUDGET), true)
    assert.equal(beforeWriter.error, 'bad-url')
    assert.equal(beforeImage.prompt, PROMPT)
    assert.equal(beforeImage.media, null)
    assert.equal(beforeImage.status, 'idle')
    assert.equal(beforeImage.error, '')
    assert.equal(beforeImage.attempts, 0)
    const result = await harness.theater.generate(projectId, 'imagebadurl')
    const after = await projectOf(harness.theater, projectId)
    const writer = after.nodes.find((node) => node.id === 'writerbadurl')
    const image = after.nodes.find((node) => node.id === 'imagebadurl')
    assert.equal(result.ok, false)
    assert.equal(result.error, 'workflow-dependency-not-ready', JSON.stringify(result))
    assert.equal(image.status, 'idle')
    assert.equal(image.error, '')
    assert.equal(image.attempts, 0)
    assert.deepEqual(image, beforeImage)
    assert.equal(writer.error, 'bad-url')
    assert.equal(writer.status, 'error')
    assert.equal(writer.attempts, 1)
    assert.equal(gateway.fetches(), 0)
  } finally {
    gateway.restore()
    await harness.close()
  }
})

function installFetch() {
  const previousFetch = globalThis.fetch
  let fetches = 0
  globalThis.fetch = async () => {
    fetches += 1
    throw new Error('paid gateway must not be called')
  }
  return {
    fetches: () => fetches,
    restore() { globalThis.fetch = previousFetch },
  }
}

async function projectOf(theater, projectId) {
  await theater.setActive(projectId)
  const view = await theater.state()
  assert.equal(view.project?.id, projectId)
  return view.project
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'spent-upstream-continues-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const store = createStore({})
  await store.snapshot()
  const ctx = {
    get(name) {
      if (name === 'llm') {
        return {
          async *stream() {
            throw new Error('spent upstream test must not call a model')
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const theater = createTheater(ctx, store, createExtensions())
  return {
    theater,
    store,
    async close() {
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}
