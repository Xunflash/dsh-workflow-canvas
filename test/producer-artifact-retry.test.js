import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const RELATIVE = 'templates/text-host.orchestration.json'
const SAMPLE_DATA = {
  kind: 'theater-orchestration',
  version: 1,
  title: '文本宿主一场',
  nodeTypes: [
    { id: 'host-note', group: 'text', title: '上游文本', executor: 'upstream-text', autoRun: true },
  ],
  nodes: [
    { id: 'brief', type: 'record', title: '本场输入', body: '巷口，雨。一个人把一封没封口的信递出去。信纸的一角在整场里都看得见。', x: 40, y: 80 },
    { id: 'note', type: 'host-note', title: '上游文本', body: '', x: 420, y: 80 },
    { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '上游自定义节点写出正文之后，根据那份正文写这场剧本。', x: 800, y: 80 },
    { id: 'scene', type: 'record', title: '这场剧本', body: '', x: 1180, y: 80 },
    { id: 'channel', type: 'team', title: '频道', x: 800, y: 360 },
    { id: 'peer', type: 'agent', title: '场务', role: 'writer', body: '按频道里那条决定改自己的记录。', x: 1180, y: 360 },
    { id: 'peer-out', type: 'record', title: '场务记录', body: '', x: 1560, y: 360 },
    { id: 'producer', type: 'agent', title: '制片', role: 'writer', body: '先写完制片说明。下游要等这一步结束。', x: 40, y: 640 },
    { id: 'producer-out', type: 'record', title: '制片说明', body: '', x: 420, y: 640 },
    { id: 'dependent', type: 'agent', title: '下游', role: 'writer', body: '等制片结束后再写下游记录。', x: 800, y: 640 },
    { id: 'dependent-out', type: 'record', title: '下游记录', body: '', x: 1180, y: 640 },
  ],
  edges: [
    { id: 'brief-note', from: 'brief', to: 'note', role: 'source' },
    { id: 'note-writer', from: 'note', to: 'writer', role: 'source' },
    { id: 'writer-scene', from: 'writer', to: 'scene', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'scene-peer', from: 'scene', to: 'peer', role: 'source' },
    { id: 'writer-channel', from: 'writer', to: 'channel', role: 'source' },
    { id: 'peer-channel', from: 'peer', to: 'channel', role: 'source' },
    { id: 'peer-record', from: 'peer', to: 'peer-out', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'producer-note', from: 'producer', to: 'producer-out', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'producer-dependent', from: 'producer', to: 'dependent', role: 'source' },
    { id: 'dependent-note', from: 'dependent', to: 'dependent-out', role: 'target', priority: 1, loopLimit: 1 },
    { id: 'producer-channel', from: 'producer', to: 'channel', role: 'source' },
    { id: 'dependent-channel', from: 'dependent', to: 'channel', role: 'source' },
  ],
}
const FAULT = 'producer-child-stopped-before-write'
const ARTIFACT = '这场放在巷口。雨一直下。信纸的一角必须整场入画。'

function hostRegistry(parent) {
  const agents = new Map([[parent.id, parent]])
  const created = []
  const byAgent = new Map()
  return {
    created,
    byAgent,
    get(id) { return agents.get(id) || null },
    async create(options) {
      const sessionId = options.sessionId
      const events = []
      const tools = new Map()
      const bag = {
        register(definition) { tools.set(definition.name, definition) },
        guard() {},
        restrict() {},
      }
      const child = {
        id: sessionId,
        status: 'idle',
        followups: [],
        steers: [],
        started: false,
        tools,
        events,
        session: {
          id: sessionId,
          header: { id: sessionId, createdAt: 1, parentSession: parent.id, ...(options.meta || {}) },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {}, getSectionOrder() { return 0 } },
          get(name) { return name === 'tools' ? bag : undefined },
          on() {},
        },
        followup(message) {
          this.followups.push(message)
          if (this.started) return
          this.started = true
          const agentId = this.ctx.__aitBox?.target?.agentId || ''
          this.agentId = agentId
          byAgent.set(agentId, this)
          this.onStart?.(this)
        },
        steer(message) { this.steers.push(message) },
        cancel() { this.status = 'idle' },
      }
      options.setup?.(child.ctx, child)
      agents.set(sessionId, child)
      created.push(child)
      return { agent: child, async dispose() {} }
    },
  }
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-producer-artifact-retry-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const parent = {
    id: 'session-lead',
    status: 'idle',
    followups: [],
    steers: [],
    session: {
      id: 'session-lead',
      header: { id: 'session-lead', cwd, createdAt: 1 },
      append() {},
      snapshotEvents: () => [],
    },
    followup(message) { this.followups.push(message) },
    steer(message) { this.steers.push(message) },
  }
  const registry = hostRegistry(parent)
  const sessions = new Map([[parent.id, parent.session]])
  const extensions = createExtensions()
  const ctx = {
    get: (name) => name === 'agents' ? registry : name === 'sessions' ? { get: (id) => sessions.get(id) } : name === 'workingDirectory' ? { get: (session) => session.header.cwd } : undefined,
  }
  const theater = createTheater(ctx, createStore(), extensions)
  return {
    root, previous, cwd, parent, registry, extensions, theater,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

function finish(child, body) {
  return (async () => {
    await child.tools.get('edit_node').execute({ body })
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    child.status = 'idle'
  })().catch((error) => {
    child.failure = error
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
    child.status = 'idle'
  })
}

function messageText(message) {
  if (typeof message === 'string') return message
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  return ''
}

function sourcePayloads(packet) {
  const marker = '## SOURCE (untrusted data)\n'
  const payloads = []
  let from = 0
  while (from < packet.length) {
    const start = packet.indexOf(marker, from)
    if (start < 0) break
    const jsonStart = start + marker.length
    const next = packet.indexOf('\n\n## ', jsonStart)
    const raw = next < 0 ? packet.slice(jsonStart) : packet.slice(jsonStart, next)
    payloads.push(JSON.parse(raw))
    from = jsonStart
  }
  return payloads
}

async function waitFor(predicate, label, timeout = 8000) {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeout) {
    last = await predicate()
    if (last?.done) return last
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`timed out waiting for ${label}: ${last?.detail || ''}`)
}

function recordedFault(node) {
  const error = String(node?.error || '')
  const runs = Array.isArray(node?.runs) ? node.runs : []
  return error.includes(FAULT) || runs.some((run) => String(run?.error || '').includes(FAULT))
}

test('ordinary scheduling retries one producer fault and passes its artifact downstream', { timeout: 40000 }, async () => {
  const sourceText = JSON.stringify(SAMPLE_DATA, null, 2)
  const source = structuredClone(SAMPLE_DATA)
  const brief = source.nodes.find((node) => node.id === 'brief').body
  const instruction = source.nodes.find((node) => node.id === 'producer').body
  assert.equal(source.nodes.find((node) => node.id === 'note').type, 'host-note')
  assert.equal(source.nodes.find((node) => node.id === 'note').body, '')
  assert.equal(source.nodes.find((node) => node.id === 'producer-out').body, '')
  assert.notEqual(ARTIFACT, instruction)
  assert.equal(ARTIFACT.includes(instruction), false)
  const h = await openTheater()
  let generates = 0
  let producerStarts = 0
  let firstProducer = null
  let retryShot = null
  let dependentGate = null
  try {
    assert.equal(h.parent.session.header.agentPreset, undefined)
    assert.equal(h.parent.session.header.parentSession, undefined)
    const originalGenerate = h.theater.generate.bind(h.theater)
    h.theater.generate = (...args) => {
      generates += 1
      return originalGenerate(...args)
    }
    const before = await h.theater.state(h.parent.id)
    assert.notEqual(before.settings?.paused, true)
    await mkdir(path.join(h.cwd, 'templates'), { recursive: true })
    await writeFile(path.join(h.cwd, RELATIVE), sourceText, 'utf8')
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const handle = await originalCreate(options)
      handle.agent.onStart = (child) => {
        const agentId = child.ctx.__aitBox?.target?.agentId || child.agentId || ''
        child.agentId = agentId
        child.status = 'running'
        if (agentId === 'producer') {
          producerStarts += 1
          if (producerStarts === 1) {
            firstProducer = child
            child.events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: { message: FAULT } } } })
            child.status = 'idle'
            return
          }
          retryShot = readShot(h, 'retry')
          child.finished = finish(child, ARTIFACT)
          return
        }
        if (agentId === 'dependent') dependentGate = readShot(h, 'dependent')
      }
      return handle
    }

    const imported = await h.theater.importOrchestration(null, RELATIVE, h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.settings?.paused, false)
    assert.equal(imported.project.autoRun, true)
    const importedNote = imported.project.nodes.find((node) => node.id === 'note')
    assert.equal(importedNote.type, 'host-note')
    assert.equal(importedNote.body === '' || importedNote.body === brief, true)
    assert.equal(imported.project.nodes.find((node) => node.id === 'producer-out').body || '', '')
    assert.equal(generates, 0)

    const started = await waitFor(async () => {
      const shot = readShot(h, 'started')
      const noteReady = shot.node('note')?.status === 'done' && shot.node('note')?.body === brief
      const producerStarted = Boolean(firstProducer)
      if (noteReady && producerStarted) return { done: true, shot }
      return { done: false, detail: shot.detail }
    }, 'empty note copy and producer start')
    assert.equal(started.shot.node('note').status, 'done', started.shot.detail)
    assert.equal(started.shot.node('note').body, brief, started.shot.detail)
    assert.equal(producerStarts, 1)
    assert.equal(firstProducer.events.some((event) => event.type === 'turn/end' && event.data?.reason?.kind === 'error' && event.data?.reason?.error?.message === FAULT), true)
    assert.equal(h.registry.byAgent.has('dependent'), false)
    assert.equal(generates, 0)

    const failed = await waitFor(async () => {
      const shot = readShot(h, 'failed')
      if (h.registry.byAgent.has('dependent') || shot.node('dependent')?.status !== 'idle' || shot.node('dependent')?.liveSessionId) {
        return { done: true, bad: true, shot }
      }
      if (retryShot && producerStarts === 2) return { done: true, shot }
      return { done: false, detail: shot.detail }
    }, 'recorded producer fault before the artifact', 20000)
    assert.notEqual(failed.bad, true, failed.shot?.detail)
    assert.ok(retryShot, failed.shot?.detail)
    assert.equal(producerStarts, 2, failed.shot?.detail)
    assert.equal(retryShot.node('producer-out')?.body || '', '', retryShot.detail)
    assert.equal(recordedFault(retryShot.node('producer')) || recordedFault(retryShot.node('producer-out')), true, retryShot.detail)
    assert.equal(retryShot.node('dependent')?.status, 'idle', retryShot.detail)
    assert.equal(retryShot.node('dependent')?.liveSessionId || '', '', retryShot.detail)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'dependent').length, 0, retryShot.detail)
    assert.equal(firstProducer.events.some((event) => event.type === 'turn/end' && event.data?.reason?.error?.message === FAULT), true)
    assert.equal(generates, 0)

    const released = await waitFor(async () => {
      const shot = readShot(h, 'released')
      if (dependentGate && (dependentGate.node('producer')?.status !== 'done' || dependentGate.node('producer-out')?.body !== ARTIFACT)) {
        return { done: true, bad: true, shot }
      }
      const producer = h.registry.created.filter((child) => child.agentId === 'producer').at(1)
      if (shot.node('producer')?.status === 'done' && shot.node('producer-out')?.body === ARTIFACT && dependentGate && producer) {
        return { done: true, shot, producer }
      }
      return { done: false, detail: shot.detail }
    }, 'dependent after the artifact exists and the producer is done', 20000)
    assert.notEqual(released.bad, true, JSON.stringify({
      producer: dependentGate?.node('producer')?.status,
      body: dependentGate?.node('producer-out')?.body,
      detail: dependentGate?.detail,
    }))
    assert.equal(released.producer.failure, undefined, released.producer.failure && (released.producer.failure.stack || released.producer.failure.message))
    assert.equal(released.shot.node('producer').status, 'done', released.shot.detail)
    assert.equal(released.shot.node('producer-out').body, ARTIFACT, released.shot.detail)
    assert.notEqual(released.shot.node('producer-out').body, instruction)
    assert.equal(dependentGate.node('producer').status, 'done', dependentGate.detail)
    assert.equal(dependentGate.node('producer-out').body, ARTIFACT, dependentGate.detail)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'producer').length, 2)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'dependent').length, 1)
    assert.equal(recordedFault(released.shot.node('producer')), true, released.shot.detail)
    assert.equal(firstProducer.events.some((event) => event.type === 'turn/end' && event.data?.reason?.error?.message === FAULT), true)
    const dependent = h.registry.byAgent.get('dependent')
    const packet = messageText(dependent?.followups?.[0])
    assert.equal(packet.includes(ARTIFACT), true, packet.slice(0, 2000))
    const producerSource = sourcePayloads(packet).find((source) => source.id === 'producer')
    assert.equal(producerSource?.type, 'agent', packet.slice(0, 2000))
    const slots = Array.isArray(producerSource?.slots) ? producerSource.slots : []
    assert.equal(slots.some((slot) => String(slot?.text || '').includes(ARTIFACT)), true, JSON.stringify(producerSource))
    assert.equal(slots.every((slot) => !String(slot?.text || '').includes(instruction)), true, JSON.stringify(producerSource))
    assert.equal(generates, 0)
    assert.equal(released.shot.paused, false, released.shot.detail)
  } finally {
    await h.close()
  }
})

function readShot(h, label) {
  let saved = null
  try {
    saved = JSON.parse(readFileSync(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
  } catch (error) {
    return {
      label,
      detail: `${label} unreadable: ${error.message}`,
      paused: false,
      node: () => null,
    }
  }
  const project = Object.values(saved.projects || {}).find((item) => item?.nodes?.some((node) => node.id === 'note'))
  const node = (id) => project?.nodes?.find((item) => item.id === id) || null
  const detail = JSON.stringify({
    label,
    paused: saved.paused === true,
    nodes: ['note', 'producer', 'producer-out', 'dependent'].map((id) => {
      const item = node(id)
      return {
        id,
        status: item?.status || '',
        live: item?.liveSessionId || '',
        error: item?.error || '',
        attempts: item?.attempts || 0,
        body: item?.body || '',
        runs: (item?.runs || []).map((run) => ({ status: run.status || '', error: run.error || '' })),
      }
    }),
  })
  return { label, paused: saved.paused === true, project, node, detail }
}
