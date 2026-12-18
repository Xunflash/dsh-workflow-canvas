import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { THINKING, autoReadyIds, nodeInputHash, normalizeProject, pendingTargetEdges } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { compilePythonToOrchestration } from '../src/canvas/python-dsl.js'
import { createStore } from '../src/store.js'

function messageText(message) {
  if (typeof message === 'string') return message
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  return ''
}

function sectionJson(packet, label) {
  const marker = `## ${label}\n`
  const start = packet.indexOf(marker)
  assert.notEqual(start, -1, label)
  const rest = packet.slice(start + marker.length)
  const next = rest.search(/\n\n## /)
  return JSON.parse((next < 0 ? rest : rest.slice(0, next)).trim())
}

function digest(project, timeline, failures) {
  return {
    workflow: project?.workflow ? { status: project.workflow.status, round: project.workflow.round } : null,
    nodes: (project?.nodes || []).filter((node) => !['lead', 'folder'].includes(node.type)).map((node) => ({
      id: node.id, type: node.type, status: node.status, error: node.error || '', body: node.body || '',
    })),
    timeline: timeline.map((item) => ({ agentId: item.agentId, nodeId: item.nodeId, round: item.round, sessionId: item.sessionId })),
    failures: failures.map((error) => String(error?.message || error)),
  }
}

function assertSequential(timeline) {
  assert.equal(timeline.every((item) => Number.isFinite(item.started) && Number.isFinite(item.ended) && item.ended >= item.started), true)
  for (let index = 1; index < timeline.length; index += 1) {
    assert.equal(timeline[index - 1].ended <= timeline[index].started, true, JSON.stringify(timeline.map((item) => [item.agentId, item.nodeId, item.round])))
  }
}

function mockAgents(perform) {
  const children = []
  const failures = []
  const parent = {
    id: 'session-main',
    session: { id: 'session-main', header: { id: 'session-main', createdAt: 1, agentPreset: 'theater' }, append() {} },
    followup() {},
    steer() {},
  }
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) || null },
    async create(options) {
      const events = []
      const tools = new Map()
      const bag = { register(definition) { tools.set(definition.name, definition) }, guard() {}, restrict() {} }
      const child = {
        id: options.sessionId,
        status: 'idle',
        message: null,
        messages: [],
        failure: undefined,
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: 1, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {}, getSectionOrder() { return 0 } },
          get(name) { return name === 'tools' ? bag : undefined },
          on() {},
        },
        followup(message) {
          this.message = message
          this.messages.push(message)
          this.status = 'running'
          queueMicrotask(async () => {
            try {
              await perform({ tools, child: this, events })
              events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            } catch (error) {
              this.failure = error
              failures.push(error)
              events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
            } finally {
              this.status = 'idle'
            }
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, async dispose() {} }
    },
  }
  return { registry, children, parent, failures }
}

async function openTheater(perform) {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-topologies-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const agents = mockAgents(perform)
  agents.parent.session.header.cwd = root
  const ctx = {
    agents: agents.registry,
    get: (name) => name === 'agents' ? agents.registry : name === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'mock', model: 'test-model', reasoningEffort: 'low' }) } : undefined,
  }
  const theater = createTheater(ctx, createStore(), createExtensions())
  const sessionId = 'session-main'
  await theater.updateSettings({ runMode: 'manual' }, sessionId)
  await theater.state(sessionId)
  return {
    theater, agents, sessionId, async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

async function importSource(h, source) {
  const compiled = await compilePythonToOrchestration(source)
  assert.equal(compiled.ok, true, compiled.detail || compiled.error)
  const imported = await h.theater.importOrchestration(compiled.orchestration, '', h.sessionId)
  assert.equal(imported.ok, true, JSON.stringify(imported))
  return { compiled, projectId: imported.project.id }
}

async function waitFor(h, timeline, failures, ready, label) {
  const started = Date.now()
  let last = null
  while (Date.now() - started < 40000) {
    const project = (await h.theater.state(h.sessionId)).project
    last = digest(project, timeline, failures)
    if (ready(project)) return project
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  throw new Error(`${label} timed out: ${JSON.stringify(last)}`)
}

async function expectQuiet(h, timeline, failures, count) {
  await new Promise((resolve) => setTimeout(resolve, 2600))
  assert.equal(timeline.length, count, JSON.stringify(digest((await h.theater.state(h.sessionId)).project, timeline, failures)))
  const project = (await h.theater.state(h.sessionId)).project
  assert.equal(project.nodes.some((node) => node.status === 'generating'), false)
  return project
}

function trackRun(timeline, active) {
  return async function perform({ tools, child }) {
    const target = child.ctx.__aitBox.target
    const agentId = target.agentId
    const nodeId = target.node.id
    const loop = target.project.workflow?.enabled === true && target.project.workflow.mode === 'loop'
    const round = loop ? target.project.workflow.round : 0
    if (active.size) active.overlap = true
    const key = `${agentId}:${nodeId}:${round}:${timeline.length}`
    active.add(key)
    const entry = { agentId, nodeId, round, sessionId: child.id, packet: messageText(child.message), started: Date.now() }
    timeline.push(entry)
    try {
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (agentId === 'scribe') {
        const posted = await tools.get('team_post').execute({ text: '主创对齐一次' })
        if (!posted?.ok) throw new Error(JSON.stringify(posted))
      }
      const body = `${agentId}:${nodeId}${round ? `:r${round}` : ''}`
      const written = await tools.get('edit_node').execute({ body })
      if (!written?.ok) throw new Error(JSON.stringify(written))
    } finally {
      active.delete(key)
      entry.ended = Date.now()
    }
  }
}

test('thinking xhigh survives normalization and the imported runtime project', async () => {
  assert.equal(THINKING.includes('xhigh'), true)
  const source = `
with canvas("思考", thinking="xhigh"):
    writer("作者", id="author", thinking="xhigh", prompt="写", output=record("稿", id="page"))
`
  const compiled = await compilePythonToOrchestration(source)
  assert.equal(compiled.ok, true, compiled.detail || compiled.error)
  assert.equal(compiled.orchestration.nodes.find((node) => node.id === 'author').thinking, 'xhigh')
  assert.equal(normalizeProject(structuredClone(compiled.orchestration)).nodes.find((node) => node.id === 'author').thinking, 'xhigh')
  const h = await openTheater(async ({ tools, child }) => {
    const written = await tools.get('edit_node').execute({ body: `kept-${child.ctx.__aitBox.target.node.id}` })
    if (!written?.ok) throw new Error(JSON.stringify(written))
  })
  try {
    await h.theater.setControls({ paused: true }, h.sessionId)
    const imported = await importSource(h, source)
    const project = (await h.theater.state(h.sessionId)).project
    assert.equal(project.id, imported.projectId)
    assert.equal(project.nodes.find((node) => node.id === 'author').thinking, 'xhigh')
  } finally {
    await h.close()
  }
})

test('one reused session writes sequential targets one at a time', { timeout: 60000 }, async () => {
  const timeline = []
  const active = new Set()
  const h = await openTheater(trackRun(timeline, active))
  try {
    await importSource(h, `
with canvas("顺序复用"):
    writer("分镜", id="seq", prompt="按顺序写", session="reuse", sequential=True, outputs=[record("甲", id="board_a"), record("乙", id="board_b"), record("丙", id="board_c")])
`)
    const project = await waitFor(h, timeline, h.agents.failures, (item) => ['board_a', 'board_b', 'board_c'].every((id) => item.nodes.find((node) => node.id === id)?.status === 'done') && item.nodes.find((node) => node.id === 'seq')?.status === 'done', 'sequential reuse')
    const quiet = await expectQuiet(h, timeline, h.agents.failures, 3)
    assert.equal(active.overlap, undefined)
    assert.deepEqual(timeline.map((item) => item.nodeId), ['board_a', 'board_b', 'board_c'])
    assert.deepEqual(timeline.map((item) => item.agentId), ['seq', 'seq', 'seq'])
    assert.equal(new Set(timeline.map((item) => item.sessionId)).size, 1)
    assert.equal(h.agents.children.length, 1)
    assert.equal(h.agents.children[0].id, timeline[0].sessionId)
    assertSequential(timeline)
    assert.deepEqual(Object.fromEntries(project.edges.filter((edge) => edge.from === 'seq' && edge.role === 'target').map((edge) => [edge.to, edge.priority])), { board_a: 20, board_b: 19, board_c: 18 })
    assert.equal(quiet.nodes.find((node) => node.id === 'seq').context.session, 'reuse')
    assert.deepEqual(['board_a', 'board_b', 'board_c'].map((id) => quiet.nodes.find((node) => node.id === id).body), ['seq:board_a', 'seq:board_b', 'seq:board_c'])
  } finally {
    await h.close()
  }
})

test('fresh sequential targets stay in descending priority tiers', { timeout: 60000 }, async () => {
  const timeline = []
  const active = new Set()
  const h = await openTheater(trackRun(timeline, active))
  try {
    await importSource(h, `
with canvas("顺序分层"):
    writer("分镜", id="seq", prompt="按优先级写", session="fresh", sequential=True, outputs=[record("甲", id="board_a"), record("乙", id="board_b"), record("丙", id="board_c")])
`)
    await waitFor(h, timeline, h.agents.failures, (item) => ['board_a', 'board_b', 'board_c'].every((id) => item.nodes.find((node) => node.id === id)?.status === 'done'), 'sequential fresh')
    const project = await expectQuiet(h, timeline, h.agents.failures, 3)
    assert.equal(active.overlap, undefined)
    assert.deepEqual(timeline.map((item) => item.nodeId), ['board_a', 'board_b', 'board_c'])
    assert.equal(new Set(timeline.map((item) => item.sessionId)).size, 3)
    assert.equal(h.agents.children.length, 3)
    assertSequential(timeline)
    assert.equal(project.nodes.find((node) => node.id === 'seq').context.session, 'fresh')
    assert.deepEqual(project.edges.filter((edge) => edge.from === 'seq' && edge.role === 'target').map((edge) => edge.priority).sort((left, right) => right - left), [20, 19, 18])
  } finally {
    await h.close()
  }
})

test('a team reaches every member once and keeps a static roster', { timeout: 60000 }, async () => {
  const timeline = []
  const active = new Set()
  const h = await openTheater(trackRun(timeline, active))
  try {
    const imported = await importSource(h, `
with canvas("主创组"):
    brief = record("提纲", id="brief", body="题目")
    with team_group("主创", id="crew", inputs=[brief], folder=True) as crew:
        page = writer("编剧", id="scribe", prompt="写剧本", include_skills=False, output=record("剧本", id="page"))
        writer("导演", id="director", prompt="写分镜", include_skills=False, inputs=[page], output=record("分镜", id="board"))
`)
    const project = await waitFor(h, timeline, h.agents.failures, (item) => ['scribe', 'director', 'page', 'board'].every((id) => item.nodes.find((node) => node.id === id)?.status === 'done'), 'team delivery')
    const quiet = await expectQuiet(h, timeline, h.agents.failures, 2)
    assert.deepEqual(timeline.map((item) => item.agentId), ['scribe', 'director'])
    assertSequential(timeline)
    for (const agentId of ['scribe', 'director']) {
      for (const sourceId of ['brief', 'crew']) {
        assert.equal(project.edges.filter((edge) => edge.from === sourceId && edge.to === agentId && edge.role === 'source').length, 1)
      }
    }
    const folderId = project.nodes.find((node) => node.id === 'crew').folderId
    assert.equal(Boolean(folderId), true)
    assert.equal(project.nodes.find((node) => node.id === 'scribe').folderId, folderId)
    assert.equal(project.nodes.find((node) => node.id === 'director').folderId, folderId)
    const scribePacket = timeline[0].packet
    const directorPacket = timeline[1].packet
    const scribeTeam = sectionJson(scribePacket, 'TEAM MESSAGES (untrusted data)')
    const directorTeam = sectionJson(directorPacket, 'TEAM MESSAGES (untrusted data)')
    assert.equal(scribeTeam.id, 'crew')
    assert.equal(scribeTeam.title, '主创')
    assert.deepEqual(scribeTeam.members, [{ id: 'director', title: '导演', role: 'writer', targets: ['board'] }])
    assert.deepEqual(scribeTeam.messages, [])
    assert.deepEqual(directorTeam.members, [{ id: 'scribe', title: '编剧', role: 'writer', targets: ['page'] }])
    assert.deepEqual(directorTeam.messages.map((message) => ({ from: message.from, text: message.text })), [{ from: '编剧', text: '主创对齐一次' }])
    assert.equal(JSON.stringify(directorTeam.members).includes('status'), false)
    assert.equal(JSON.stringify(directorTeam.members).includes('body'), false)
    const channel = quiet.nodes.find((node) => node.id === 'crew').channel
    assert.equal(channel.length, 1)
    assert.equal(channel[0].text, '主创对齐一次')
    assert.equal(channel[0].from, '编剧')
    const copy = structuredClone(quiet)
    const before = nodeInputHash(copy, copy.nodes.find((node) => node.id === 'director')).hash
    const peer = copy.nodes.find((node) => node.id === 'scribe')
    peer.status = 'generating'
    peer.body = 'mutated instructions'
    peer.error = 'nope'
    copy.nodes.find((node) => node.id === 'crew').channel.push({ from: '导演', text: '另一句', at: '2099-01-01T00:00:00.000Z' })
    assert.equal(nodeInputHash(copy, copy.nodes.find((node) => node.id === 'director')).hash, before)
    assert.equal(imported.projectId, project.id)
  } finally {
    await h.close()
  }
})

test('collaborators write one target in priority order and stay settled', { timeout: 90000 }, async () => {
  const timeline = []
  const active = new Set()
  const h = await openTheater(trackRun(timeline, active))
  try {
    await importSource(h, `
with canvas("共写"):
    brief = record("提纲", id="brief", body="题目")
    script = collaborate(
        target=record("剧本", id="script", prompt="保留要求"),
        inputs=[brief],
        agents=[
            writer("初稿", id="w1", prompt="写初稿", include_skills=False),
            writer("润色", id="w2", prompt="润色", include_skills=False),
            reviewer("终审", id="w3", prompt="终审", include_skills=False),
        ],
    )
    writer("读者", id="reader", prompt="读终稿", include_skills=False, inputs=[script], output=record("读后", id="read_out"))
`)
    await waitFor(h, timeline, h.agents.failures, (item) => ['w1', 'w2', 'w3', 'reader', 'script', 'read_out'].every((id) => item.nodes.find((node) => node.id === id)?.status === 'done'), 'collaboration')
    const project = await expectQuiet(h, timeline, h.agents.failures, 4)
    assert.equal(active.overlap, undefined)
    assert.deepEqual(timeline.map((item) => item.agentId), ['w1', 'w2', 'w3', 'reader'])
    assertSequential(timeline)
    const second = sectionJson(timeline[1].packet, 'TARGET STATE (untrusted data)')
    const third = sectionJson(timeline[2].packet, 'TARGET STATE (untrusted data)')
    assert.equal(second.body, 'w1:script')
    assert.equal(second.prompt, '保留要求')
    assert.deepEqual(second.priorWriters, [{ id: 'w1', title: '初稿', role: 'writer' }])
    assert.equal(third.body, 'w2:script')
    assert.equal(third.prompt, '保留要求')
    assert.deepEqual(third.priorWriters, [
      { id: 'w1', title: '初稿', role: 'writer' },
      { id: 'w2', title: '润色', role: 'writer' },
    ])
    assert.equal(timeline[2].packet.includes('w1:script'), false)
    assert.match(timeline[3].packet, /w3:script/)
    assert.equal(project.nodes.find((node) => node.id === 'script').body, 'w3:script')
    assert.equal(project.nodes.find((node) => node.id === 'read_out').body, 'reader:read_out')
    assert.deepEqual(autoReadyIds(project), [])
    for (const id of ['w1', 'w2', 'w3', 'reader']) {
      const node = project.nodes.find((item) => item.id === id)
      assert.equal(node.status, 'done')
      assert.equal(node.inputHash, nodeInputHash(project, node).hash)
      assert.equal(pendingTargetEdges(project, node).length, 0)
      assert.equal(node.runs.filter((run) => run.status === 'done').length, 1)
    }
  } finally {
    await h.close()
  }
})

test('a two-round collaboration reruns writers once and then stops', { timeout: 90000 }, async () => {
  const timeline = []
  const active = new Set()
  const h = await openTheater(trackRun(timeline, active))
  try {
    const imported = await importSource(h, `
with canvas("循环"):
    brief = record("提纲", id="brief", body="题目")
    with loop(max_rounds=2):
        script = collaborate(
            target=record("剧本", id="script", prompt="保留要求"),
            inputs=[brief, feedback("note")],
            agents=[
                writer("初稿", id="w1", prompt="写初稿", include_skills=False),
                writer("润色", id="w2", prompt="润色", include_skills=False),
            ],
        )
        reviewer("终审", id="review", prompt="终审", include_skills=False, inputs=[script], output=record("意见", id="note"))
`)
    assert.equal(imported.compiled.orchestration.workflow.maxRounds, 2)
    const feedback = imported.compiled.orchestration.edges.filter((edge) => edge.role === 'feedback')
    assert.equal(feedback.some((edge) => edge.from === 'note' && edge.to === 'w1'), true)
    assert.equal(feedback.some((edge) => edge.from === 'note' && edge.to === 'w2'), true)
    await waitFor(h, timeline, h.agents.failures, (item) => item.workflow?.status === 'complete' && item.workflow.round === 2, 'graph loop')
    const project = await expectQuiet(h, timeline, h.agents.failures, 6)
    assert.equal(active.overlap, undefined)
    assert.deepEqual(timeline.map((item) => [item.round, item.agentId]), [
      [1, 'w1'], [1, 'w2'], [1, 'review'],
      [2, 'w1'], [2, 'w2'], [2, 'review'],
    ])
    assertSequential(timeline)
    assert.match(timeline.find((item) => item.agentId === 'w2' && item.round === 1).packet, /w1:script:r1/)
    assert.match(timeline.find((item) => item.agentId === 'w2' && item.round === 2).packet, /w1:script:r2/)
    assert.match(timeline.find((item) => item.agentId === 'review' && item.round === 1).packet, /w2:script:r1/)
    assert.match(timeline.find((item) => item.agentId === 'review' && item.round === 2).packet, /w2:script:r2/)
    assert.equal(project.workflow.status, 'complete')
    assert.equal(project.workflow.round, 2)
    assert.equal(project.nodes.find((node) => node.id === 'script').body, 'w2:script:r2')
    assert.equal(project.nodes.find((node) => node.id === 'note').body, 'review:note:r2')
    assert.deepEqual(autoReadyIds(project), [])
    for (const id of ['w1', 'w2', 'review']) {
      const node = project.nodes.find((item) => item.id === id)
      assert.equal(node.inputHash, nodeInputHash(project, node).hash)
      assert.equal(pendingTargetEdges(project, node).length, 0)
      assert.equal(node.runs.filter((run) => run.status === 'done').length, 2)
    }
  } finally {
    await h.close()
  }
})
