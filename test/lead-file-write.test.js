import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

const ORIGINAL = '原来的成稿。'
const REPLACEMENT = '主人改写的成稿。'

function wrapped(text) {
  return `前记\n${text}\n后记`
}

function rangeOf(text, inner) {
  const start = text.indexOf(inner)
  return [start, start + inner.length]
}

async function openCanvas() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-lead-file-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const sameText = wrapped(ORIGINAL)
  const nextText = wrapped(REPLACEMENT)
  await writeFile(path.join(cwd, 'scene.md'), sameText)
  await writeFile(path.join(cwd, 'rewrite.md'), nextText)
  await writeFile(path.join(cwd, 'blank.md'), '   ')
  const sessions = new Map()
  const agents = new Map()
  const services = {
    agents: { get: (id) => agents.get(id) },
    sessions: { get: (id) => sessions.get(id) },
    workingDirectory: { get: (session) => session.header.cwd },
  }
  const theater = createTheater({ get: (name) => services[name] }, createStore(), createExtensions())
  const sessionId = 'session-lead-file'
  const session = { id: sessionId, header: { id: sessionId, cwd } }
  sessions.set(sessionId, session)
  agents.set(sessionId, { id: sessionId, session })
  await theater.updateSettings({ runMode: 'manual' }, sessionId)
  const projectId = (await theater.createProject('Lead file', sessionId)).activeProjectId
  assert.equal((await theater.upsertNode(projectId, { id: 'worker-a', type: 'agent', title: '写手', body: '按场写' }, sessionId)).ok, true)
  assert.equal((await theater.upsertNode(projectId, { id: 'target-a', type: 'record', title: '成稿', body: ORIGINAL, prompt: '' }, sessionId)).ok, true)
  const linked = await theater.connect(projectId, 'worker-a', 'target-a', sessionId, 'target')
  assert.equal(linked.ok, true)
  assert.equal(linked.edge.role, 'target')
  await theater.state(sessionId)
  await setWorkerStatus(cwd, projectId, 'done')

  async function node(id) {
    const project = (await theater.state(sessionId)).project
    return project.nodes.find((item) => item.id === id)
  }

  return {
    theater,
    projectId,
    sessionId,
    cwd,
    sameRange: rangeOf(sameText, ORIGINAL),
    nextRange: rangeOf(nextText, REPLACEMENT),
    node,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

async function setWorkerStatus(cwd, projectId, status) {
  const file = path.join(cwd, '.ai-theater', 'canvas.json')
  const canvas = JSON.parse(await readFile(file, 'utf8'))
  const worker = canvas.projects[projectId].nodes.find((item) => item.id === 'worker-a')
  worker.status = status
  if (status === 'generating') worker.lastRequest = { at: Date.now() }
  await writeFile(file, JSON.stringify(canvas))
}

test('a file that would replace a done worker target is a lead write', async () => {
  const canvas = await openCanvas()
  try {
    assert.equal((await canvas.node('worker-a')).status, 'done')
    assert.equal((await canvas.node('target-a')).body, ORIGINAL)
    const replaced = await canvas.theater.upsertNode(canvas.projectId, {
      id: 'target-a',
      file: 'rewrite.md',
      range: canvas.nextRange,
    }, canvas.sessionId)
    assert.deepEqual(replaced, { ok: false, error: 'lead-write' })
    const batched = await canvas.theater.upsertNodes(canvas.projectId, [{
      id: 'target-a',
      title: '批量不该落地',
      file: 'rewrite.md',
      range: canvas.nextRange,
    }], canvas.sessionId)
    assert.deepEqual(batched, { ok: false, error: 'lead-write' })
    const blanked = await canvas.theater.upsertNode(canvas.projectId, {
      id: 'target-a',
      file: 'blank.md',
    }, canvas.sessionId)
    assert.deepEqual(blanked, { ok: false, error: 'lead-write' })
    const target = await canvas.node('target-a')
    assert.equal(target.body, ORIGINAL)
    assert.equal(target.title, '成稿')
  } finally {
    await canvas.close()
  }
})

test('a file that repeats the current body can still save', async () => {
  const canvas = await openCanvas()
  try {
    const saved = await canvas.theater.upsertNode(canvas.projectId, {
      id: 'target-a',
      title: '仍是原文',
      file: 'scene.md',
      range: canvas.sameRange,
    }, canvas.sessionId)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const target = await canvas.node('target-a')
    assert.equal(target.body, ORIGINAL)
    assert.equal(target.title, '仍是原文')
  } finally {
    await canvas.close()
  }
})

test('a missing file does not clear a worker target', async () => {
  const canvas = await openCanvas()
  try {
    const missing = await canvas.theater.upsertNode(canvas.projectId, {
      id: 'target-a',
      file: 'not-there.md',
    }, canvas.sessionId)
    assert.equal(missing.ok, true, JSON.stringify(missing))
    assert.equal((await canvas.node('target-a')).body, ORIGINAL)
    const batched = await canvas.theater.upsertNodes(canvas.projectId, [{
      id: 'target-a',
      file: 'not-there.md',
    }], canvas.sessionId)
    assert.equal(batched.ok, true, JSON.stringify(batched))
    assert.equal((await canvas.node('target-a')).body, ORIGINAL)
  } finally {
    await canvas.close()
  }
})

test('a generating owner blocks a changed file body', async () => {
  const canvas = await openCanvas()
  try {
    await canvas.theater.state(canvas.sessionId)
    await setWorkerStatus(canvas.cwd, canvas.projectId, 'generating')
    assert.equal((await canvas.node('worker-a')).status, 'generating')
    const written = await canvas.theater.upsertNode(canvas.projectId, {
      id: 'target-a',
      file: 'rewrite.md',
      range: canvas.nextRange,
    }, canvas.sessionId)
    assert.deepEqual(written, { ok: false, error: 'lead-write' })
    assert.equal((await canvas.node('target-a')).body, ORIGINAL)
    await setWorkerStatus(canvas.cwd, canvas.projectId, 'generating')
    const batched = await canvas.theater.upsertNodes(canvas.projectId, [{
      id: 'target-a',
      file: 'scene.md',
      range: canvas.sameRange,
    }], canvas.sessionId)
    assert.equal(batched.ok, true, JSON.stringify(batched))
    assert.equal((await canvas.node('target-a')).body, ORIGINAL)
  } finally {
    await canvas.close()
  }
})
