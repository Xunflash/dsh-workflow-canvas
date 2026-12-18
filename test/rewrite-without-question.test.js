import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { toolDefinition } from '../index.js'
import { nodeInputHash, REWRITE_CONFIRM_AT } from '../src/logic.js'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'

async function setup(userQuestions, { lead = false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'rewrite-without-question-'))
  const cwd = lead ? path.join(dir, 'lead') : ''
  if (cwd) await mkdir(cwd, { recursive: true })
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  const sessionId = 'session-rewrite'
  const session = {
    id: sessionId,
    followups: [],
    session: { id: sessionId, header: { id: sessionId, cwd, createdAt: 1, agentPreset: 'theater' } },
    followup(message) { this.followups.push(message) },
    steer(message) { this.followups.push(message) },
  }
  const agents = { get: (id) => (id === sessionId ? session : undefined) }
  const ctx = {
    userQuestions,
    ...(lead ? { agents } : {}),
    get(name) {
      if (name === 'userQuestions') return userQuestions
      if (!lead) return undefined
      if (name === 'agents') return agents
      if (name === 'sessions') return { get: (id) => (id === sessionId ? session.session : undefined) }
      if (name === 'workingDirectory') return { get: (item) => item?.header?.cwd || '' }
      return undefined
    },
  }
  const store = createStore({ apiKey: '', baseUrl: 'http://127.0.0.1:9/v1' })
  const theater = createTheater(ctx, store, createExtensions())
  const tool = toolDefinition(theater)
  return {
    store,
    theater,
    tool,
    cwd,
    sessionId,
    caller: lead ? { agent: session } : undefined,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(dir, { recursive: true, force: true })
    },
  }
}

async function must(tool, args, caller) {
  const result = await tool.execute(args, caller)
  assert.equal(result.ok, true, JSON.stringify(result))
  return result
}

async function finishedGraph(harness, { images = 2, scriptDone = true } = {}) {
  const caller = harness.caller
  await must(harness.tool, { action: 'create_project', title: '重做门槛' }, caller)
  if (!harness.cwd) await harness.theater.updateSettings({ runMode: 'manual' })
  await must(harness.tool, { action: 'upsert_node', node: { id: 'scriptnode01', type: 'record', title: '原文', body: '第一场' } }, caller)
  await must(harness.tool, { action: 'upsert_node', node: { id: 'agentimage01', type: 'agent', title: '绘图', upstream: [{ id: 'scriptnode01', role: 'source' }] } }, caller)
  const imageIds = []
  if (images >= 1) {
    imageIds.push('imagenode001')
    await must(harness.tool, { action: 'upsert_node', node: { id: 'imagenode001', type: 'record', title: '成品甲', prompt: '左', upstream: [{ id: 'agentimage01', role: 'target' }] } }, caller)
  }
  if (images >= 2) {
    imageIds.push('imagenode002')
    await must(harness.tool, { action: 'upsert_node', node: { id: 'imagenode002', type: 'record', title: '成品乙', prompt: '右', upstream: [{ id: 'agentimage01', role: 'target' }] } }, caller)
  }
  const mark = (project) => {
    for (const node of project.nodes) {
      if (scriptDone && node.id === 'scriptnode01') node.status = 'done'
      if (imageIds.includes(node.id)) {
        node.status = 'done'
        node.media = { id: `media-${node.id}`, kind: 'image' }
      }
    }
    const agent = project.nodes.find((node) => node.id === 'agentimage01')
    agent.status = 'done'
    agent.inputHash = nodeInputHash(project, agent).hash
  }
  if (!harness.cwd) {
    await harness.store.update((data) => {
      mark(data.projects[data.activeProjectId])
    })
    return
  }
  await harness.theater.state(harness.sessionId)
  const canvasFile = path.join(harness.cwd, '.ai-theater', 'canvas.json')
  const stored = JSON.parse(await readFile(canvasFile, 'utf8'))
  mark(stored.projects[stored.activeProjectId])
  await writeFile(canvasFile, JSON.stringify(stored))
}

async function scriptBody(harness) {
  const opened = await harness.tool.execute({ action: 'get_project', nodeId: 'scriptnode01' }, harness.caller)
  return opened.nodes[0].body
}

async function agentStatus(harness) {
  const opened = await harness.tool.execute({ action: 'get_project', nodeId: 'agentimage01' }, harness.caller)
  return opened.nodes[0].status
}

function rewriteCount(question) {
  const match = String(question || '').match(/重做 (\d+) 个/)
  assert.ok(match, question)
  return Number(match[1])
}

function savedRewrite(result) {
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.notEqual(result.error, 'cancelled')
}

test('a rewrite proceeds when nobody answers', async () => {
  assert.ok(REWRITE_CONFIRM_AT >= 2)
  const unanswered = await setup()
  try {
    await finishedGraph(unanswered)
    const saved = await unanswered.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: '无人回答仍写入' } })
    savedRewrite(saved)
    assert.equal(await scriptBody(unanswered), '无人回答仍写入')
    assert.equal(await agentStatus(unanswered), 'idle')
  } finally {
    await unanswered.close()
  }
})

test('a rewrite is saved when continue is not chosen', async () => {
  const replies = [
    { label: '取消', body: '取消后仍写入' },
    { label: '先看一眼', body: '自定义后仍写入' },
    { label: '', body: '空选择后仍写入' },
  ]
  for (const reply of replies) {
    const asked = []
    const harness = await setup({
      async ask(request) {
        asked.push(request.questions[0].question)
        const selected = reply.label ? [reply.label] : []
        return { answers: [{ id: 'rewrite', selected }] }
      },
    })
    try {
      await finishedGraph(harness)
      const saved = await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: reply.body } })
      savedRewrite(saved)
      assert.equal(asked.length, 1)
      assert.ok(rewriteCount(asked[0]) >= REWRITE_CONFIRM_AT)
      assert.match(asked[0], /成品甲/)
      assert.match(asked[0], /成品乙/)
      assert.equal(await scriptBody(harness), reply.body)
      assert.equal(await agentStatus(harness), 'idle')
    } finally {
      await harness.close()
    }
  }
})

test('a rewrite is saved when the question service throws or returns no answers', async () => {
  const failing = await setup({
    async ask() {
      throw new Error('question-unavailable')
    },
  })
  try {
    await finishedGraph(failing)
    const saved = await failing.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: '提问失败仍写入' } })
    savedRewrite(saved)
    assert.equal(await scriptBody(failing), '提问失败仍写入')
  } finally {
    await failing.close()
  }

  const silent = await setup({
    async ask() {
      return undefined
    },
  })
  try {
    await finishedGraph(silent)
    const saved = await silent.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: '没有答案仍写入' } })
    savedRewrite(saved)
    assert.equal(await scriptBody(silent), '没有答案仍写入')
  } finally {
    await silent.close()
  }
})

test('choosing continue still saves a rewrite', async () => {
  const asked = []
  const continued = await setup({
    async ask(request) {
      asked.push(request.questions[0].question)
      return { answers: [{ id: 'rewrite', selected: ['继续'] }] }
    },
  })
  try {
    await finishedGraph(continued)
    const saved = await continued.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: '继续后写入' } })
    savedRewrite(saved)
    assert.equal(asked.length, 1)
    assert.ok(rewriteCount(asked[0]) >= REWRITE_CONFIRM_AT)
    assert.equal(await scriptBody(continued), '继续后写入')
  } finally {
    await continued.close()
  }
})

test('a single finished node below the rewrite threshold does not ask', async () => {
  const asked = []
  const harness = await setup({
    async ask(request) {
      asked.push(request.questions[0].question)
      return { answers: [{ id: 'rewrite', selected: ['取消'] }] }
    },
  })
  try {
    await finishedGraph(harness, { images: 1, scriptDone: false })
    const saved = await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: '单节点直接写入' } })
    savedRewrite(saved)
    assert.equal(asked.length, 0)
    assert.equal(await scriptBody(harness), '单节点直接写入')
  } finally {
    await harness.close()
  }
})

test('a declined mark does not leave finished nodes unselected', { timeout: 15000 }, async () => {
  let asks = 0
  const harness = await setup({
    async ask(request) {
      asks += 1
      assert.match(request.questions[0].question, /重做/)
      return { answers: [{ id: 'rewrite', selected: ['取消'] }] }
    },
  }, { lead: true })
  try {
    const paused = await harness.theater.setControls({ paused: true }, harness.sessionId)
    assert.equal(paused.ok, true, JSON.stringify(paused))
    await finishedGraph(harness)
    const resumed = await harness.theater.setControls({ paused: false }, harness.sessionId)
    assert.equal(resumed.ok, true, JSON.stringify(resumed))
    const started = Date.now()
    let detail = ''
    let selected = false
    while (Date.now() - started < 5000) {
      await harness.theater.state(harness.sessionId)
      const opened = await harness.tool.execute({ action: 'get_project' }, harness.caller)
      const nodes = opened.nodes || []
      const agent = nodes.find((node) => node.id === 'agentimage01')
      const images = nodes.filter((node) => node.id === 'imagenode001' || node.id === 'imagenode002')
      detail = JSON.stringify({
        asks,
        agent: agent && { status: agent.status, error: agent.error },
        images: images.map((node) => ({ id: node.id, status: node.status, error: node.error })),
      })
      const agentSelected = agent && agent.status !== 'done' && agent.status !== 'idle'
      const imageSelected = images.some((node) => node.status !== 'done')
      if (asks >= 1 && (agentSelected || imageSelected)) {
        selected = true
        break
      }
      await delay(40)
    }
    assert.equal(selected, true, detail)
    await harness.theater.state(harness.sessionId)
    const again = await harness.tool.execute({ action: 'get_project' }, harness.caller)
    const later = (again.nodes || []).filter((node) => node.id === 'imagenode001' || node.id === 'imagenode002' || node.id === 'agentimage01')
    assert.equal(later.every((node) => node.status === 'done'), false, JSON.stringify(later.map((node) => ({ id: node.id, status: node.status }))))
  } finally {
    await harness.close()
  }
})
