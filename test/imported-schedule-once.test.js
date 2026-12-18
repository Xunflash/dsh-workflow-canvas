import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const OUTLINE_BODY = '门口有一封红信封。'

function plainTemplate() {
  return {
    title: '用户自己的一场',
    nodes: [
      { id: 'brief', type: 'record', title: '简报', body: OUTLINE_BODY },
      { id: 'writer', type: 'agent', title: '编剧', role: 'writer', body: '根据左侧简报写这场剧本。' },
      { id: 'plain', type: 'record', title: '剧本' },
    ],
    edges: [
      { id: 'brief-writer', from: 'brief', to: 'writer', role: 'source' },
      { id: 'writer-plain', from: 'writer', to: 'plain', role: 'target', loopLimit: 1 },
    ],
  }
}

async function openTheater({ prefix, sessionId, cwd, llm }) {
  const root = await mkdtemp(path.join(tmpdir(), prefix))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const store = createStore({})
  await store.snapshot()
  const session = { id: sessionId, session: { header: { cwd, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return llm
      if (name === 'attachments') return { async saveImages(images) { return images.map((image) => ({ attachmentId: 'unused', mediaType: image.mediaType, bytes: image.data?.length || 0 })) } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  return {
    root,
    theater,
    extensions,
    async close() {
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('a paused plain template does not run on save', { timeout: 20000 }, async () => {
  const modelCalls = []
  const llm = {
    async resolveModelInfo() {
      return { inputModalities: ['text', 'image'] }
    },
    async *stream(options) {
      const content = options?.messages?.[0]?.content
      const text = typeof content === 'string' ? content : content?.find?.((item) => item.type === 'text')?.text || ''
      modelCalls.push(text)
      yield { type: 'text-delta', text: '{"body":"should-not-run"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const cwd = await mkdtemp(path.join(tmpdir(), 'canvas-paused-plain-template-'))
  const sessionId = 'paused-plain-template'
  const opened = await openTheater({
    prefix: 'canvas-paused-plain-template-profile-',
    sessionId,
    cwd,
    llm,
  })
  const source = plainTemplate()
  opened.extensions.registerWorkflowTemplate({ id: 'paused-plain-template', title: source.title }, () => ({
    title: source.title,
    nodes: source.nodes,
    edges: source.edges,
  }))
  try {
    await opened.theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, sessionId)
    const paused = await opened.theater.setControls({ paused: true }, sessionId)
    assert.equal(paused.paused, true)
    const saved = await opened.theater.instantiateTemplate('paused-plain-template', {}, sessionId)
    const plainNow = saved.project?.nodes?.find((node) => node.id === 'plain')
    assert.equal(saved.ok, true, JSON.stringify({ ok: saved.ok, error: saved.error }))
    assert.equal(saved.project?.evolution, undefined)
    assert.equal(saved.settings?.paused, true)
    assert.equal(saved.autoStart?.started, false, JSON.stringify(saved.autoStart))
    assert.equal(modelCalls.length, 0)
    assert.equal(plainNow?.status, 'idle')
    await new Promise((resolve) => setTimeout(resolve, 300))
    const later = await opened.theater.state(sessionId)
    const plain = later.project?.nodes?.find((node) => node.id === 'plain')
    const writer = later.project?.nodes?.find((node) => node.id === 'writer')
    assert.equal(modelCalls.length, 0, JSON.stringify({ modelCalls: modelCalls.length, plain, writer }))
    assert.equal(plain?.status, 'idle', JSON.stringify({ status: plain?.status, body: plain?.body || '' }))
    assert.equal(plain?.body || '', '')
    assert.equal(writer?.status, 'idle')
    assert.equal(later.settings?.paused, true)
    assert.equal(later.project?.evolution, undefined)
  } finally {
    await opened.close()
    await rm(cwd, { recursive: true, force: true })
  }
})
