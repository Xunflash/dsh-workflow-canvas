import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { toolDefinition } from '../index.js'
import { loadCanvas, saveCanvas } from '../src/workspace.js'

async function setup({ agents, agentTeams, workspace = false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'canvas-runtime-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  const store = createStore()
  await store.snapshot()
  if (workspace) agents.get('session-main').session.header.cwd = dir
  const ctx = { agents, agentTeams, get: (name) => name === 'agents' ? agents : name === 'agentTeams' ? agentTeams : name === 'agentDefaultModel'
    ? { currentSelection: () => ({ provider: 'mock', model: 'test-model' }) } : undefined }
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  const sessionId = workspace ? 'session-main' : undefined
  await theater.updateSettings({ runMode: 'manual' }, sessionId)
  const projectId = (await theater.state(sessionId)).activeProjectId
  return { theater, extensions, store, ctx, dir, projectId, tool: toolDefinition(theater), async close() {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(dir, { recursive: true, force: true })
  } }
}

test('a registered executor runs end-to-end and stores output separately from configuration', async () => {
  const h = await setup()
  const removeType = h.extensions.registerNodeType({ id: 'runtime-transform', group: 'config', executor: 'transform', executable: true })
  let calls = 0
  const removeExecutor = h.extensions.registerNodeExecutor('transform', async ({ node, context }) => {
    calls += 1
    assert.match(context.packet, /compute/)
    return { ok: true, data: { answer: node.data.value * 2 } }
  })
  try {
    const inserted = await h.theater.upsertNode(h.projectId, { id: 'transform', type: 'runtime-transform', prompt: 'compute', data: { value: 21 }, x: -200, y: 900 })
    assert.equal(inserted.ok, true)
    assert.equal(inserted.node.x, -200)
    assert.equal((await h.theater.generate(h.projectId, 'transform')).ok, true)
    const node = (await h.theater.state()).project.nodes.find((item) => item.id === 'transform')
    assert.deepEqual(node.data, { value: 21 })
    assert.deepEqual(node.output, { answer: 42 })
    assert.equal(node.status, 'done')
    assert.equal((await h.theater.generate(h.projectId, 'transform')).ok, true)
    assert.equal(calls, 1)
    const stale = structuredClone((await h.theater.state()).project)
    stale.nodes.find((item) => item.id === 'transform').output = { answer: -1 }
    await h.theater.saveProject(stale)
    assert.deepEqual((await h.theater.state()).project.nodes.find((item) => item.id === 'transform').output, { answer: 42 })
  } finally { removeExecutor(); removeType(); await h.close() }
})

test('freezing a running text executor keeps the stored artifact when the late result arrives', async () => {
  const h = await setup()
  const removeType = h.extensions.registerNodeType({ id: 'freeze-text', group: 'text', executor: 'freeze-text' })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const removeExecutor = h.extensions.registerNodeExecutor('freeze-text', async () => {
    entered.resolve()
    await release.promise
    return { ok: true, body: 'Late overwrite', data: { changed: true } }
  })
  try {
    await h.theater.upsertNode(h.projectId, { id: 'held', type: 'freeze-text', body: 'Retained' })
    const running = h.theater.generate(h.projectId, 'held')
    await entered.promise
    const view = structuredClone((await h.theater.state()).project)
    view.nodes.find((node) => node.id === 'held').frozen = true
    assert.equal((await h.theater.saveProject(view)).ok, true)
    release.resolve()
    await running
    const current = (await h.theater.state()).project.nodes.find((node) => node.id === 'held')
    assert.deepEqual([current.status, current.body, current.output], ['done', 'Retained', {}])
  } finally { release.resolve(); removeExecutor(); removeType(); await h.close() }
})

test('unordered graph batches and concurrent edits never drop successful writes', async () => {
  const h = await setup()
  try {
    const batch = await h.theater.upsertNodes(h.projectId, [
      { id: 'downstream', type: 'record', upstream: [{ id: 'upstream', role: 'source' }] },
      { id: 'upstream', type: 'record', body: 'input' },
    ])
    assert.equal(batch.ok, true)
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => h.theater.upsertNode(h.projectId,
      { id: `concurrent-${index}`, type: 'record', body: String(index) })))
    assert.ok(results.every((result) => result.ok))
    const project = (await h.theater.state()).project
    assert.equal(project.nodes.filter((node) => node.id.startsWith('concurrent-')).length, 8)
    assert.ok(project.edges.some((edge) => edge.from === 'upstream' && edge.to === 'downstream'))
  } finally { await h.close() }
})

test('feedback admission agrees across client save, atomic graph construction and file reimport', async () => {
  const h = await setup()
  try {
    const patches = [{ id: 'worker', type: 'agent', upstream: [{ id: 'result', role: 'feedback' }] },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }]
    assert.equal((await h.theater.upsertNodes(h.projectId, patches)).error, 'feedback-requires-graph-loop')
    const project = (await h.theater.state()).project
    assert.equal(project.nodes.some((node) => node.id === 'worker'), false)
    project.nodes.push(...patches)
    project.edges.push({ from: 'result', to: 'worker', role: 'feedback' })
    assert.equal((await h.theater.saveProject(project)).error, 'feedback-requires-graph-loop')
    const saved = await h.theater.upsertNodes(h.projectId, patches, undefined, undefined, { enabled: true, mode: 'loop', maxRounds: 2 })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    const exported = (await h.theater.exportOrchestration(h.projectId)).orchestration
    assert.equal(exported.edges.filter((edge) => edge.role === 'feedback').length, 1)
    assert.equal((await h.theater.importOrchestration(exported)).ok, true)
    assert.equal((await h.theater.configureWorkflow(h.projectId, { enabled: false })).error, 'feedback-requires-graph-loop')
  } finally { await h.close() }
})

test('priority writers finish each round once with the later result on their shared target', async () => {
  const writes = []
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    const value = `${target.agentId}-${target.project.workflow.round}`
    assert.equal((await tools.get('edit_node').execute({ body: value })).ok, true)
    writes.push(value)
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      nodes: [{ id: 'high', type: 'agent', body: 'Draft', context: { includeTarget: true } }, { id: 'low', type: 'agent', body: 'Refine' }, { id: 'shared', type: 'record', prompt: 'Keep this requirement' }],
      edges: [{ from: 'high', to: 'shared', role: 'target', priority: 10 }, { from: 'low', to: 'shared', role: 'target' }],
      workflow: { enabled: true, mode: 'loop', maxRounds: 2 } }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await waitUntil(async () => (await h.theater.workflowStatus(imported.project.id, 'session-main')).workflow.status === 'complete', 'priority graph completes')
    assert.deepEqual(writes, ['high-1', 'low-1', 'high-2', 'low-2'])
    assert.equal((await loadCanvas(h.dir)).projects[imported.project.id].nodes.find((node) => node.id === 'shared').body, 'low-2')
  } finally { await h.close() }
})

test('atomic explicit feedback agrees with file import without adding a current-round dependency', async () => {
  const harness = await setup()
  try {
    const result = await harness.theater.upsertNodes(harness.projectId, [
      { id: 'writer', type: 'agent', context: { mode: 'explicit', nodeIds: ['feedback-result'] }, upstream: [{ id: 'feedback-result', role: 'feedback' }] },
      { id: 'draft', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
      { id: 'reviewer', type: 'agent', upstream: [{ id: 'draft', role: 'source' }] },
      { id: 'feedback-result', type: 'record', upstream: [{ id: 'reviewer', role: 'target' }] },
    ], undefined, undefined, { enabled: true, mode: 'loop', maxRounds: 2 })
    assert.equal(result.ok, true, JSON.stringify(result))
    const exported = (await harness.theater.exportOrchestration(harness.projectId)).orchestration
    assert.equal(exported.edges.filter((edge) => edge.from === 'feedback-result' && edge.to === 'writer').length, 1)
    assert.equal(exported.edges.find((edge) => edge.from === 'feedback-result' && edge.to === 'writer').role, 'feedback')
    const imported = await harness.theater.importOrchestration(exported)
    assert.equal(imported.ok, true, JSON.stringify(imported))
  } finally { await harness.close() }
})

test('connected dependency order takes precedence over shared-target writer priority through two rounds', async () => {
  const writes = []
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    const value = `${target.agentId}-${target.project.workflow.round}`
    assert.equal((await tools.get('edit_node').execute({ body: value })).ok, true)
    writes.push(value)
  } })
  agents.parent.session.header.agentPreset = 'theater'
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    await harness.theater.setControls({ paused: true }, 'session-main')
    await harness.theater.upsertNodes(harness.projectId, [
      { id: 'first', type: 'agent', body: 'Draft' }, { id: 'second', type: 'agent', body: 'Refine' },
      { id: 'shared', type: 'record', upstream: [{ id: 'first', role: 'target' }, { id: 'second', role: 'target', priority: 10 }] },
    ], 'session-main')
    assert.equal((await harness.theater.connect(harness.projectId, 'first', 'second', 'session-main', 'source')).ok, true)
    assert.equal((await harness.theater.configureWorkflow(harness.projectId, { enabled: true, mode: 'loop', maxRounds: 2 }, 'session-main')).ok, true)
    await harness.theater.setControls({ paused: false }, 'session-main')
    await waitUntil(async () => (await harness.theater.workflowStatus(harness.projectId, 'session-main')).workflow.status === 'complete', 'dependency graph completes')
      .catch(async (error) => {
        const { project, scheduler } = await harness.theater.state('session-main')
        throw new Error(`${error.message}: ${JSON.stringify({ writes, workflow: project.workflow, scheduler,
          nodes: project.nodes.map(({ id, status, error }) => ({ id, status, error })) })}`)
      })
    assert.deepEqual(writes, ['first-1', 'second-1', 'first-2', 'second-2'])
  } finally { await harness.close() }
})

test('API and canvas deletions of explicit context stay removed after export and reimport', async () => {
  const harness = await setup()
  try {
    await harness.theater.upsertNodes(harness.projectId, [
      ...['source', 'other', 'removed-port', 'removed-node'].map((id) => ({ id, type: 'record', body: 'input' })),
      { id: 'writer', type: 'agent', context: { mode: 'explicit', nodeIds: ['source', 'other', 'removed-port', 'removed-node'] } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
    ])
    const project = (await harness.theater.state()).project
    const edge = project.edges.find((item) => item.from === 'source' && item.to === 'writer')
    assert.ok(edge)
    assert.equal((await harness.theater.disconnect(harness.projectId, edge.id)).ok, true)
    assert.equal((await harness.theater.deleteNode(harness.projectId, 'other')).ok, true)
    const current = (await harness.theater.state()).project
    const seen = { nodeIds: current.nodes.map((node) => node.id), edgeIds: current.edges.map((edge) => edge.id) }
    current.nodes = current.nodes.filter((node) => node.id !== 'removed-node')
    current.edges = current.edges.filter((edge) => !['removed-port', 'removed-node'].includes(edge.from))
    assert.equal((await harness.theater.saveProject(current, undefined, seen)).ok, true)
    const exported = (await harness.theater.exportOrchestration(harness.projectId)).orchestration
    assert.equal(exported.edges.some((item) => ['source', 'other'].includes(item.from) && item.to === 'writer'), false)
    assert.deepEqual(exported.nodes.find((node) => node.id === 'writer').context.nodeIds, [])
    assert.equal((await harness.theater.importOrchestration(exported)).ok, true)
  } finally { await harness.close() }
})

test('canvas deletions also clear references in concurrently added server nodes', async () => {
  const harness = await setup()
  try {
    await harness.theater.upsertNode(harness.projectId, { id: 'source', type: 'record', body: 'input' })
    const stale = (await harness.theater.state()).project
    const seen = { nodeIds: stale.nodes.map((node) => node.id), edgeIds: stale.edges.map((edge) => edge.id) }
    assert.equal((await harness.theater.upsertNode(harness.projectId, { id: 'new-writer', type: 'agent', context: { mode: 'explicit', nodeIds: ['source'] } })).ok, true)
    stale.nodes = stale.nodes.filter((node) => node.id !== 'source')
    const saved = await harness.theater.saveProject(stale, undefined, seen)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    assert.deepEqual(saved.project.nodes.find((node) => node.id === 'new-writer').context.nodeIds, [])
    assert.equal(saved.project.nodes.some((node) => node.id === 'source'), false)
  } finally { await harness.close() }
})

test('single and batch upserts reject raw invalid identities and context before normalization', async () => {
  const harness = await setup()
  try {
    for (const patch of [{ id: 'bad producer', type: 'agent' }, { id: 'worker', type: 'agent', context: { mode: 'explicit', nodeIds: ['missing.input'] } },
      { id: 'worker', type: 'agent', context: { mode: 'explicit', nodeIds: 'missing-source' } },
      { id: 'worker', type: 'agent', context: { mode: 'explicit', nodeIds: ['source'], excludeNodeIds: [null] } }]) {
      assert.equal((await harness.theater.upsertNode(harness.projectId, patch)).ok, false)
      assert.equal((await harness.theater.upsertNodes(harness.projectId, [patch])).ok, false)
    }
    assert.equal((await harness.theater.state()).project.nodes.some((node) => node.type === 'agent'), false)
  } finally { await harness.close() }
})

test('cold custom configuration executors are admitted without a previous registration of the declared type', async () => {
  const h = await setup()
  const off = h.extensions.registerNodeExecutor('cold-handler', async () => ({ ok: true }))
  const graph = (id) => ({ kind: 'theater-orchestration', version: 1, workflow: { enabled: true, mode: 'loop', maxRounds: 1 },
    nodeTypes: [{ id, group: 'config', autoRun: true, executor: 'cold-handler' }], nodes: [{ id: 'action', type: id }], edges: [] })
  const remove = h.extensions.registerWorkflowTemplate({ id: 'cold-template' }, () => graph('cold-by-name'))
  try {
    for (const outcome of [await h.theater.instantiateTemplate('cold-template'), await h.theater.importOrchestration(graph('cold-by-file'))]) {
      assert.equal(outcome.ok, true, JSON.stringify(outcome))
      assert.equal(outcome.project.workflow.status, 'running')
    }
  } finally { remove(); off(); await h.close() }
})

test('a requested copy on an ordinary canvas cannot consume stale text from a failed producer', async () => {
  const h = await setup()
  try {
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      nodeTypes: [{ id: 'manual-copy', group: 'text', executor: 'upstream-text', autoRun: true }],
      nodes: [{ id: 'copy', type: 'manual-copy' }, { id: 'source', type: 'record', body: 'Old output' }, { id: 'writer', type: 'agent' }],
      edges: [{ from: 'writer', to: 'source', role: 'target' }, { from: 'source', to: 'copy', role: 'source' }] })
    assert.equal(imported.ok, true)
    const id = imported.project.id
    const [copy, source, writer] = ['copy', 'source', 'writer'].map((key) => imported.project.nodes.find((node) => key === node.id))
    assert.ok(writer.x < source.x && source.x < copy.x)
    await h.store.update((data) => {
      Object.assign(data.projects[id].nodes.find((node) => node.id === writer.id), { status: 'error', error: 'child-fault', resumeAt: new Date(Date.now() + 60000).toISOString() })
    })
    assert.equal((await h.theater.generate(id, copy.id)).error, 'workflow-dependency-not-ready')
    assert.equal((await h.store.snapshot()).projects[id].nodes.find((node) => node.id === 'copy').body, '')
  } finally { await h.close() }
})

test('theater export refuses to overwrite a production JSON file and can update its own template', async () => {
  const agents = mockAgents()
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    const file = path.join(h.dir, 'settings.json')
    await writeFile(file, '{"production":true}')
    assert.equal((await h.theater.exportOrchestration(h.projectId, file, 'session-main')).error, 'orchestration-file-conflict')
    assert.equal(await readFile(file, 'utf8'), '{"production":true}')
    for (const invalid of [{}, { templateId: 'unknown-template' }, { nodes: [{ id: 'unknown', type: 'invalid-export-node' }], edges: [] }]) {
      const original = JSON.stringify({ kind: 'theater-orchestration', version: 1, ...invalid })
      await writeFile(file, original)
      assert.equal((await h.theater.exportOrchestration(h.projectId, file, 'session-main')).error, 'orchestration-file-conflict')
      assert.equal(await readFile(file, 'utf8'), original)
    }
    assert.equal((await h.theater.exportOrchestration(h.projectId, '.git/settings.json', 'session-main')).error, 'orchestration-path')
    for (let times = 0; times < 2; times += 1) assert.equal((await h.theater.exportOrchestration(h.projectId, 'workflow.json', 'session-main')).ok, true)
  } finally { await h.close() }
})

test('remembering the owner restarts an abandoned local executor without a canvas state read', async () => {
  const agents = mockAgents()
  const h = await setup({ agents: agents.registry, workspace: true })
  let reopened
  try {
    await h.theater.setControls({ paused: true }, 'session-main')
    const graph = { kind: 'theater-orchestration', version: 1, workflow: { enabled: true, mode: 'loop', maxRounds: 1 },
      nodeTypes: [{ id: 'boot-copy', group: 'text', autoRun: true, executor: 'upstream-text' }],
      nodes: [{ id: 'seed', type: 'record', frozen: true, body: 'Recovered result' }, { id: 'copy', type: 'boot-copy' }], edges: [{ from: 'seed', to: 'copy', role: 'source' }] }
    const imported = await h.theater.importOrchestration(graph, '', 'session-main')
    assert.equal(imported.ok, true)
    await h.theater.dispose()
    const stored = await loadCanvas(h.dir)
    stored.paused = false
    const projectId = imported.project.id
    Object.assign(stored.projects[projectId].nodes.find((node) => node.id === 'copy'), { status: 'generating', lastRequest: { at: Date.now() } })
    await saveCanvas(h.dir, stored)
    reopened = createTheater({ get: (name) => name === 'agents' ? agents.registry : undefined }, h.store, createExtensions())
    reopened.rememberLead(agents.registry.get('session-main'))
    await waitUntil(async () => (await loadCanvas(h.dir)).projects[projectId].workflow.status === 'complete', 'orphaned executor resumes on owner registration')
    const saved = (await loadCanvas(h.dir)).projects[projectId]
    assert.equal(saved.nodes.find((node) => node.id === 'copy').body, 'Recovered result')
    assert.equal(saved.events.filter((event) => event.kind === 'node.interrupted').length, 1)
  } finally { await reopened?.dispose(); await h.close() }
})

test('workflow and diagnostics APIs persist server-owned evidence across stale canvas saves', async () => {
  const h = await setup()
  try {
    const specs = [
      { id: 'worker', type: 'agent', role: 'developer' }, { id: 'worker-result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] },
      { id: 'reviewer', type: 'agent', role: 'reviewer' }, { id: 'review-result', type: 'record', upstream: [{ id: 'reviewer', role: 'target' }] },
      { id: 'recorder', type: 'agent' }, { id: 'record', type: 'record', upstream: [{ id: 'recorder', role: 'target' }] },
    ]
    assert.equal((await h.theater.upsertNodes(h.projectId, specs)).ok, true)
    const stale = structuredClone((await h.theater.state()).project)
    const configured = await h.tool.execute({ action: 'configure_workflow', projectId: h.projectId,
      workflow: { enabled: true, workerIds: ['worker'], reviewIds: ['review-result'], recordId: 'record', maxRounds: 3 } })
    assert.equal(configured.ok, true)
    assert.ok(configured.workflow.executionId)
    const diagnostic = await h.tool.execute({ action: 'report_diagnostic', diagnostic: { message: 'real tool failure', kind: 'tool' } })
    assert.equal(diagnostic.ok, true)
    await h.theater.saveProject(stale)
    const status = await h.tool.execute({ action: 'workflow_status' })
    assert.equal(status.workflow.enabled, true)
    assert.equal(status.diagnostics.length, 1)
    assert.equal((await h.tool.execute({ action: 'report_diagnostic', diagnostic: { id: diagnostic.diagnostic.id, status: 'resolved' } })).ok, true)
    assert.equal((await h.theater.workflowStatus()).diagnostics[0].status, 'resolved')
  } finally { await h.close() }
})

function mockAgents({ perform, endReason = { kind: 'completed' } } = {}) {
  const children = []
  let disposed = 0
  const parent = { id: 'session-main', session: { id: 'session-main', header: { id: 'session-main' }, append() {} } }
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      const child = { id: options.sessionId, status: 'idle', session: { id: options.sessionId, header: { id: options.sessionId, createdAt: 1, ...options.meta },
        append(type, data) { events.push({ type, data }) }, snapshotEvents: () => events },
      ctx: { systemPrompt: { section() {} }, get: () => ({ register(def) { tools.set(def.name, def) }, guard() {}, restrict() {} }) },
      followup(message) {
        this.message = message
        this.status = 'running'
        queueMicrotask(async () => {
          const outcome = perform ? await perform({ tools, events, child }) : await tools.get('edit_node').execute({ body: `draft-${events.length}` })
          events.push({ type: 'turn/end', data: { reason: outcome?.endReason || endReason } })
          this.status = 'idle'
        })
      } }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, dispose: async () => { disposed += 1 } }
    },
  }
  return { registry, children, parent, disposed: () => disposed }
}

async function waitUntil(check, description, timeout = 10000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  assert.fail(`Timed out: ${description}`)
}

function minimalWorkflow() {
  return {
    nodes: [
      { id: 'worker', type: 'agent', body: 'write the specification', context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] },
      { id: 'reviewer', type: 'agent', role: 'reviewer', upstream: [{ id: 'result', role: 'source' }], context: { includeSkills: false } },
      { id: 'review', type: 'record', upstream: [{ id: 'reviewer', role: 'target' }] },
      { id: 'recorder', type: 'agent', upstream: [{ id: 'review', role: 'source' }], context: { includeSkills: false } },
      { id: 'record', type: 'record', upstream: [{ id: 'recorder', role: 'target' }] },
    ],
    workflow: { enabled: true, workerIds: ['worker'], reviewIds: ['review'], recordId: 'record', requireAcceptance: false },
  }
}

test('a repair message to a completed child schedules a new tool-enabled run and writes fresh output', async () => {
  const outcomes = []
  const notices = []
  const repairing = Promise.withResolvers(), release = Promise.withResolvers()
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const repair = JSON.stringify(child.message).includes('Repair default autoplay')
    if (repair) { repairing.resolve(); await release.promise }
    outcomes.push(await tools.get('write_file').execute({ path: 'result.txt', content: repair ? 'repaired' : 'initial' }))
    outcomes.push(await tools.get('edit_node').execute({ body: repair ? 'Repaired output' : 'Initial output' }))
  } })
  agents.parent.steer = message => notices.push(message)
  const h = await setup({ agents: agents.registry, workspace: true })
  const sessionId = 'session-main'
  agents.parent.session.header.agentPreset = 'theater'
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'developer', type: 'agent', role: 'developer', body: 'Produce the requested output.', context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'developer', role: 'target' }] },
    ], sessionId)
    assert.equal((await h.theater.generate(h.projectId, 'developer', sessionId)).ok, true)
    const original = agents.children[0]
    const previousMessage = original.message
    await h.theater.updateSettings({ runMode: 'auto' }, sessionId)
    await h.theater.state(sessionId)
    notices.length = 0
    const result = await h.theater.tool('message', { projectId: h.projectId, nodeId: 'developer', text: 'Repair default autoplay' }, sessionId)
    assert.equal(result.ok, true)
    assert.equal(result.workers[0].delivery, 'scheduled')
    await repairing.promise
    assert.equal(notices.length, 0, JSON.stringify(notices))
    release.resolve()
    await waitUntil(async () => (await h.theater.state(sessionId)).project.nodes.find((node) => node.id === 'result').body === 'Repaired output', 'repair message to complete through the graph')
    await waitUntil(() => notices.length === 1, 'only the repaired output reports completion')
    assert.equal(original.message, previousMessage)
    assert.equal(agents.children.length, 2)
    assert.ok(outcomes.every((outcome) => outcome.ok))
    assert.equal(await readFile(path.join(h.dir, 'result.txt'), 'utf8'), 'repaired')
  } finally { release.resolve(); await h.close() }
})

test('observing a live child after the stale threshold preserves its active execution', async () => {
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  const agents = mockAgents({ perform: async ({ tools }) => {
    entered.resolve()
    await release.promise
    await tools.get('edit_node').execute({ body: 'Finished live work' })
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  const originalNow = Date.now
  try {
    await harness.theater.upsertNodes(harness.projectId, [{ id: 'worker', type: 'agent' },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], 'session-main')
    const running = harness.theater.generate(harness.projectId, 'worker', 'session-main')
    await entered.promise
    Date.now = () => originalNow() + 25 * 60000
    const observed = await harness.theater.workflowStatus(harness.projectId, 'session-main')
    Date.now = originalNow
    const worker = observed.nodes.find((node) => node.id === 'worker')
    assert.equal(worker.status, 'generating')
    assert.equal(worker.attempts, 0)
    assert.equal(worker.error, '')
    release.resolve()
    assert.equal((await running).ok, true)
  } finally {
    Date.now = originalNow
    release.resolve()
    await harness.close()
  }
})

test('a queued child message cannot bypass an unfinished source or the completed loop cap', async () => {
  const agents = mockAgents()
  const h = await setup({ agents: agents.registry, workspace: true })
  const sessionId = 'session-main'
  agents.parent.session.header.agentPreset = 'theater'
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'source', type: 'record' },
      { id: 'writer', type: 'agent', upstream: [{ id: 'source', role: 'source' }], context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
    ], sessionId, undefined, { enabled: true, mode: 'loop', maxRounds: 1 })
    const queued = await h.theater.tool('message', { projectId: h.projectId, nodeId: 'writer', text: 'Use the required input' }, sessionId)
    assert.equal(queued.ok, true)
    assert.equal(queued.workers[0].delivery, 'scheduled')
    assert.equal(agents.children.length, 0)
    await h.theater.upsertNode(h.projectId, { id: 'source', body: 'Required input', frozen: true }, sessionId)
    await waitUntil(async () => (await h.theater.workflowStatus(h.projectId, sessionId)).workflow.status === 'complete', 'one declared round')
    assert.equal(agents.children.length, 1)
    assert.match(JSON.stringify(agents.children[0].message), /Use the required input/)
    const refused = await h.theater.tool('message', { projectId: h.projectId, nodeId: 'writer', text: 'Another run' }, sessionId)
    assert.equal(refused.error, 'workflow-complete')
    assert.equal(agents.children.length, 1)
  } finally { await h.close() }
})

test('repairing a completed producer cancels its active consumer before rerunning unchanged output', { timeout: 12000 }, async () => {
  const consumerEntered = Promise.withResolvers()
  const releaseConsumer = Promise.withResolvers()
  const repairEntered = Promise.withResolvers()
  const releaseRepair = Promise.withResolvers()
  let consumerTarget, lateWrite, producerRuns = 0, consumerRuns = 0, repaired = false
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    if (target.agentId === 'producer') {
      producerRuns += 1
      if (producerRuns > 1) {
        repairEntered.resolve()
        await releaseRepair.promise
        repaired = true
      }
      await tools.get('edit_node').execute({ body: 'Same artifact summary' })
    } else {
      consumerRuns += 1
      if (consumerRuns === 1) {
        consumerTarget = target
        consumerEntered.resolve()
        await releaseConsumer.promise
        lateWrite = await tools.get('edit_node').execute({ body: 'Stale evidence' })
      } else {
        assert.equal(repaired, true)
        await tools.get('edit_node').execute({ body: 'Fresh evidence' })
      }
    }
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  const owner = 'session-main'
  agents.parent.session.header.agentPreset = 'theater'
  try {
    await harness.theater.upsertNodes(harness.projectId, [
      { id: 'producer', type: 'agent', body: 'Implement artifact' },
      { id: 'artifact', type: 'record', upstream: [{ id: 'producer', role: 'target' }] },
      { id: 'consumer', type: 'agent', body: 'Verify the artifact', context: { mode: 'explicit', nodeIds: [], excludeNodeIds: ['artifact'] }, upstream: [{ id: 'artifact', role: 'source' }] },
      { id: 'evidence', type: 'record', upstream: [{ id: 'consumer', role: 'target' }] },
    ], owner, undefined, { enabled: true, mode: 'loop', maxRounds: 1 })
    await consumerEntered.promise
    const repair = await harness.theater.tool('message', { projectId: harness.projectId, nodeId: 'producer', text: 'Repair the artifact geometry' }, owner)
    assert.equal(repair.ok, true)
    assert.equal(consumerTarget.signal.aborted, true)
    releaseConsumer.resolve()
    await repairEntered.promise
    await waitUntil(() => lateWrite, 'cancelled consumer write')
    assert.equal(lateWrite.error, 'stale-run')
    assert.equal(consumerRuns, 1)
    const held = await harness.theater.workflowStatus(harness.projectId, owner)
    assert.notEqual(held.nodes.find((node) => node.id === 'consumer').status, 'done')
    releaseRepair.resolve()
    await waitUntil(async () => (await harness.theater.workflowStatus(harness.projectId, owner)).workflow.status === 'complete', 'fresh evidence after producer repair')
    assert.equal(producerRuns, 2)
    assert.equal(consumerRuns, 2)
    const final = (await harness.theater.state(owner)).project
    assert.equal(final.nodes.find((node) => node.id === 'evidence').body, 'Fresh evidence')
  } finally {
    releaseConsumer.resolve()
    releaseRepair.resolve()
    await harness.close()
  }
})

test('an atomic graph and workflow starts in a fresh auto session without a manual generate', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    if (tools.has('git_read')) assert.equal((await tools.get('git_read').execute({ command: 'status' })).ok, true)
    await tools.get('edit_node').execute({ body: tools.has('git_read') ? 'pass\nActual changes inspected.' : 'A real session output.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  const sessionId = 'session-main'
  agents.parent.session.header.agentPreset = 'theater'
  agents.parent.session.header.createdAt = 100
  try {
    await promisify(execFile)('/usr/bin/git', ['init', '-q', h.dir])
    await h.theater.updateSettings({ runMode: 'auto' }, sessionId)
    const graph = minimalWorkflow()
    const configured = await h.tool.execute({ action: 'upsert_nodes', nodes: graph.nodes, workflow: graph.workflow }, { agent: agents.parent })
    assert.equal(configured.ok, true, configured.error)
    const status = await waitUntil(async () => {
      const status = await h.theater.workflowStatus(h.projectId, sessionId)
      return status.workflow.status === 'complete' && status
    }, 'fresh automatic workflow completion')
    const project = (await h.theater.state(sessionId)).project
    assert.equal(status.events.filter((event) => event.kind === 'workflow.configured').length, 1)
    assert.equal(agents.children.length, 3)
    for (const node of project.nodes.filter((node) => node.type === 'agent')) {
      assert.equal(node.runs.length, 1)
      assert.equal(node.runs[0].workflowId, status.workflow.executionId)
    }
  } finally { await h.close() }
})

test('invalid workflow configuration rolls back the entire graph batch', async () => {
  const h = await setup()
  try {
    const graph = minimalWorkflow()
    const result = await h.tool.execute({ action: 'upsert_nodes', nodes: graph.nodes,
      workflow: { ...graph.workflow, reviewIds: ['missing-review'] } })
    assert.equal(result.ok, false)
    assert.equal((await h.theater.state()).project.nodes.some((node) => node.id === 'worker'), false)
    assert.equal((await h.theater.workflowStatus()).workflow.enabled, false)
  } finally { await h.close() }
})

test('an atomic workflow honors its initial pause until an explicit resume', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    if (tools.has('git_read')) await tools.get('git_read').execute({ command: 'status' })
    await tools.get('edit_node').execute({ body: tools.has('git_read') ? 'pass\nReviewed actual changes.' : 'A session result.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  agents.parent.session.header.agentPreset = 'theater'
  try {
    await promisify(execFile)('/usr/bin/git', ['init', '-q', h.dir])
    await h.theater.updateSettings({ runMode: 'auto' }, 'session-main')
    const graph = minimalWorkflow()
    const configured = await h.theater.upsertNodes(h.projectId, graph.nodes, 'session-main', undefined, { ...graph.workflow, status: 'paused' })
    assert.equal(configured.ok, true)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(agents.children.length, 0)
    assert.equal((await h.theater.workflowStatus(h.projectId, 'session-main')).workflow.status, 'paused')
    await h.theater.configureWorkflow(h.projectId, { status: 'running' }, 'session-main')
    await waitUntil(async () => (await h.theater.workflowStatus(h.projectId, 'session-main')).workflow.status === 'complete', 'explicitly resumed workflow')
  } finally { await h.close() }
})

test('a newer team child cannot claim the lead or execute another canvas node', async () => {
  const agents = mockAgents()
  const child = { id: 'mirror-child', status: 'idle', session: { id: 'mirror-child', header: { parentSession: 'session-main', createdAt: 200, agentPreset: 'theater' } } }
  const get = agents.registry.get.bind(agents.registry)
  agents.registry.get = (id) => id === child.id ? child : get(id)
  const h = await setup({ agents: agents.registry, workspace: true })
  agents.parent.session.header.agentPreset = 'theater'
  agents.parent.session.header.createdAt = 100
  child.session.header.cwd = h.dir
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent', context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    h.theater.rememberLead(child)
    assert.equal((await h.tool.execute({ action: 'generate', nodeId: 'writer' }, { agent: child })).error, 'lead-only')
    assert.equal((await h.theater.startGenerate(h.projectId, 'writer', child.id)).error, 'canvas-lead-required')
    assert.equal((await h.theater.generate(h.projectId, 'writer', child.id)).error, 'canvas-lead-required')
    assert.equal((await h.theater.configureWorkflow(h.projectId, {}, child.id)).error, 'canvas-lead-required')
    await h.theater.updateSettings({ runMode: 'auto' }, 'session-main')
    await waitUntil(async () => (await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'writer').status === 'done', 'real lead resumes')
    const state = await h.theater.state('session-main')
    assert.equal(state.scheduler.ownerSessionId, 'session-main')
    assert.equal(agents.children.length, 1)
  } finally { await h.close() }
})

test('team messages only persist a channel and never spawn mirrors or start extra turns', async () => {
  let spawns = 0
  let sends = 0
  const agents = mockAgents({ perform: async ({ tools }) => {
    assert.deepEqual([...tools.keys()].sort(), ['edit_node', 'team_post'])
    assert.equal((await tools.get('team_post').execute({ text: 'One new fact.' })).ok, true)
    assert.equal((await tools.get('team_post').execute({ text: 'One new fact.' })).duplicate, true)
    await tools.get('edit_node').execute({ body: 'Completed output.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true, agentTeams: {
    tryMembership: () => ({ role: 'lead' }), listMembers: () => [],
    spawnTeammate() { spawns += 1 }, sendMessage() { sends += 1 },
  } })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'channel', type: 'team' },
      { id: 'writer', type: 'agent', upstream: [{ id: 'channel', role: 'source' }], context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    assert.equal((await h.theater.generate(h.projectId, 'writer', 'session-main')).ok, true)
    assert.equal(spawns, 0)
    assert.equal(sends, 0)
    assert.equal(agents.children.length, 1)
    const channel = (await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'channel')
    assert.equal(channel.channel.length, 1)
  } finally { await h.close() }
})

test('two root sessions in one workspace share the same node execution lock', async () => {
  let release
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools }) => { entered(); await gate; await tools.get('edit_node').execute({ body: 'Only one execution.' }) } })
  const other = { id: 'session-other', session: { id: 'session-other', header: { createdAt: 1 } } }
  const get = agents.registry.get.bind(agents.registry)
  agents.registry.get = (id) => id === other.id ? other : get(id)
  const h = await setup({ agents: agents.registry, workspace: true })
  other.session.header.cwd = h.dir
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent', context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    const first = h.theater.generate(h.projectId, 'writer', 'session-main')
    await started
    const second = h.theater.generate(h.projectId, 'writer', other.id)
    assert.equal(first, second)
    release()
    assert.equal((await first).ok, true)
    assert.equal(agents.children.length, 1)
  } finally { release(); await h.close() }
})

test('generating an output and its writer shares the same execution slot', async () => {
  let release
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools }) => { entered(); await gate; await tools.get('edit_node').execute({ body: 'One writer run.' }) } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent' },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    const first = h.theater.generate(h.projectId, 'result', 'session-main')
    await started
    const second = h.theater.generate(h.projectId, 'writer', 'session-main')
    assert.equal(first, second)
    assert.equal((await h.theater.state('session-main')).scheduler.activeJobs, 1)
    release()
    assert.equal((await first).ok, true)
    assert.equal(agents.children.length, 1)
  } finally { release(); await h.close() }
})

test('opening a newer root never takes over a project or its downstream execution and notifications', async () => {
  let release
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools }) => {
    if (agents.children.length === 1) { entered(); await gate }
    await tools.get('edit_node').execute({ body: 'A completed dependency.' })
  } })
  const other = { id: 'session-other', session: { id: 'session-other', header: { createdAt: 200, agentPreset: 'theater' } } }
  const received = { main: [], other: [] }
  agents.parent.steer = (message) => received.main.push(message)
  other.steer = (message) => received.other.push(message)
  const get = agents.registry.get.bind(agents.registry)
  agents.registry.get = (id) => id === other.id ? other : get(id)
  const h = await setup({ agents: agents.registry, workspace: true })
  agents.parent.session.header.createdAt = 100
  agents.parent.session.header.agentPreset = 'theater'
  other.session.header.cwd = h.dir
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'first', type: 'agent', context: { includeSkills: false } },
      { id: 'first-result', type: 'record', upstream: [{ id: 'first', role: 'target' }] },
      { id: 'second', type: 'agent', upstream: [{ id: 'first-result', role: 'source' }], context: { includeSkills: false } },
      { id: 'second-result', type: 'record', upstream: [{ id: 'second', role: 'target' }] },
    ], 'session-main')
    await h.theater.updateSettings({ runMode: 'auto' }, 'session-main')
    await started
    h.theater.rememberLead(other)
    release()
    await waitUntil(async () => (await h.theater.state(other.id)).project.nodes.find((node) => node.id === 'second').status === 'done', 'original root schedules downstream')
    assert.equal(agents.children.length, 2)
    assert.equal(agents.children[0].session.header.parentSession, 'session-main')
    assert.equal(agents.children[1].session.header.parentSession, 'session-main')
    await waitUntil(() => received.main.length > 0, 'completion delivered to original root')
    assert.equal(received.other.length, 0)
    const state = await h.theater.state(other.id)
    assert.equal(state.project.executionSessionId, 'session-main')
    assert.equal(state.scheduler.ownerSessionId, 'session-main')
    assert.equal(state.scheduler.status, 'another-lead')
  } finally { release(); await h.close() }
})

test('live writer reuse and replies stay isolated between imported workspaces with identical project and node IDs', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools }) => { await gate; await tools.get('edit_node').execute({ body: 'Workspace-local result.' }) } })
  const other = { id: 'session-other', session: { id: 'session-other', header: {} } }
  const get = agents.registry.get.bind(agents.registry)
  agents.registry.get = (id) => id === other.id ? other : get(id)
  const h = await setup({ agents: agents.registry, workspace: true })
  const otherDir = await mkdtemp(path.join(tmpdir(), 'canvas-other-workspace-'))
  other.session.header.cwd = otherDir
  try {
    await h.theater.updateSettings({ runMode: 'manual' }, other.id)
    assert.notEqual((await h.theater.state(other.id)).activeProjectId, h.projectId)
    const imported = await loadCanvas(h.dir)
    imported.activeProjectBySession = {}
    imported.projects[h.projectId].executionSessionId = other.id
    await saveCanvas(otherDir, imported)
    const otherProjectId = (await h.theater.state(other.id)).activeProjectId
    assert.equal(otherProjectId, h.projectId)
    const projectIds = new Map([['session-main', h.projectId], [other.id, otherProjectId]])
    for (const sessionId of ['session-main', other.id]) await h.theater.upsertNodes(projectIds.get(sessionId), [
      { id: 'writer', type: 'agent', body: 'first task', context: { session: 'reuse', includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
    ], sessionId)
    const first = h.theater.generate(h.projectId, 'writer', 'session-main')
    const second = h.theater.generate(otherProjectId, 'writer', other.id)
    await waitUntil(() => agents.children.length === 2, 'independent workspace writers')
    assert.equal(agents.disposed(), 0)
    const one = await h.theater.preview(h.projectId, 'writer', 'session-main')
    const two = await h.theater.preview(otherProjectId, 'writer', other.id)
    assert.notEqual(one.workers[0].sessionId, two.workers[0].sessionId)
    assert.equal((await h.theater.replyWorker({ projectId: otherProjectId, nodeId: 'writer',
      workerSessionId: one.workers[0].sessionId, sessionId: other.id, text: 'Must not cross workspaces.' })).error, 'no-agent')
    release()
    assert.equal((await first).ok, true)
    assert.equal((await second).ok, true)
    for (const sessionId of ['session-main', other.id]) {
      await h.theater.upsertNode(projectIds.get(sessionId), { id: 'writer', body: 'second task' }, sessionId)
      assert.equal((await h.theater.generate(projectIds.get(sessionId), 'writer', sessionId)).ok, true)
    }
    assert.equal(agents.children.length, 2)
    assert.equal(agents.disposed(), 0)
  } finally { release(); await h.close(); await rm(otherDir, { recursive: true, force: true }) }
})

test('two projects in the same directory execute and notify their own sessions with identical node IDs', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    await gate
    await tools.get('edit_node').execute({ body: `Output for ${child.session.header.parentSession}` })
  } })
  const received = { main: [], other: [] }
  agents.parent.steer = (message) => received.main.push(message)
  agents.parent.session.header.agentPreset = 'theater'
  const other = { id: 'session-other', session: { id: 'session-other', header: { agentPreset: 'theater', createdAt: 200 } },
    steer: (message) => received.other.push(message) }
  const get = agents.registry.get.bind(agents.registry)
  agents.registry.get = (id) => id === other.id ? other : get(id)
  const h = await setup({ agents: agents.registry, workspace: true })
  other.session.header.cwd = h.dir
  try {
    const created = await h.theater.createProject('Other root project', other.id)
    const projects = new Map([['session-main', h.projectId], [other.id, created.activeProjectId]])
    for (const sessionId of projects.keys()) {
      await h.theater.upsertNodes(undefined, [{ id: 'writer', type: 'agent', context: { includeSkills: false } },
        { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], sessionId)
    }
    h.theater.rememberLead(other)
    h.theater.rememberLead(agents.parent)
    for (const sessionId of projects.keys()) await h.theater.updateSettings({ runMode: 'auto' }, sessionId)
    await waitUntil(() => agents.children.length === 2, 'both independent projects start')
    assert.equal((await h.theater.replyWorker({ projectId: h.projectId, nodeId: 'writer', text: 'Wrong root', sessionId: other.id })).error,
      'canvas-owned-by-another-session')
    release()
    await waitUntil(async () => {
      const states = await Promise.all([...projects.keys()].map((id) => h.theater.state(id)))
      return states.every((state) => state.project.nodes.find((node) => node.id === 'writer').status === 'done')
    }, 'both independent projects complete')
    for (const [sessionId, projectId] of projects) {
      const state = await h.theater.state(sessionId)
      assert.equal(state.activeProjectId, projectId)
      assert.equal(state.scheduler.ownerSessionId, sessionId)
      assert.equal(state.project.nodes.find((node) => node.id === 'result').body, `Output for ${sessionId}`)
      const preview = await h.theater.preview(projectId, 'writer', sessionId)
      assert.equal(preview.parentSessionId, sessionId)
      assert.equal(agents.children.find((child) => child.id === preview.workers[0].sessionId).session.header.parentSession, sessionId)
    }
    await waitUntil(() => received.main.length > 0 && received.other.length > 0, 'each owner receives its completion')
    assert.equal(agents.children.length, 2)
  } finally { release(); await h.close() }
})

test('an in-flight writer stays in its captured directory and never resumes a copied canvas after a directory switch', async () => {
  let release, entered
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools }) => {
    entered()
    await gate
    await tools.get('edit_node').execute({ body: 'Output for the original directory' })
  } })
  agents.parent.session.header.agentPreset = 'theater'
  const h = await setup({ agents: agents.registry, workspace: true })
  const otherDir = path.join(h.dir, 'different-workspace')
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent', context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    const copied = await loadCanvas(h.dir)
    copied.runMode = 'auto'
    await saveCanvas(otherDir, copied)
    const running = h.theater.generate(undefined, 'writer', 'session-main')
    await started
    agents.parent.session.header.cwd = otherDir
    release()
    assert.equal((await running).ok, true)
    await h.theater.revision('session-main')
    const original = (await loadCanvas(h.dir)).projects[h.projectId]
    const other = (await loadCanvas(otherDir)).projects[h.projectId]
    assert.equal(original.nodes.find((node) => node.id === 'result').body, 'Output for the original directory')
    assert.equal(other.nodes.find((node) => node.id === 'result').body, '')
    assert.equal(other.nodes.find((node) => node.id === 'writer').status, 'idle')
    assert.equal(agents.children.length, 1, 'Finishing an old run must not schedule the new directory.')
  } finally { release(); await h.close() }
})

test('a developer receives its declared local tools even when inherited tools are hidden', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    assert.deepEqual([...tools.keys()].sort(), ['edit_node', 'glob', 'read_file', 'read_image', 'run_check', 'write_file'])
    assert.equal((await tools.get('write_file').execute({ path: 'change.js', content: 'export const changed = true\n' })).ok, true)
    assert.deepEqual((await tools.get('glob').execute({ pattern: '*.js' })).files, ['change.js'])
    assert.match((await tools.get('read_file').execute({ path: 'change.js' })).content, /changed/)
    assert.equal((await tools.get('run_check').execute({ command: 'git status' })).ok, true)
    await tools.get('edit_node').execute({ body: 'Actual changes and checks completed.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await promisify(execFile)('/usr/bin/git', ['init', '-q', h.dir])
    await h.theater.upsertNodes(h.projectId, [{ id: 'developer', type: 'agent', role: 'developer', checks: ['git status'] },
      { id: 'result', type: 'record', upstream: [{ id: 'developer', role: 'target' }] }], 'session-main')
    assert.equal((await h.theater.generate(h.projectId, 'developer', 'session-main')).ok, true)
  } finally { await h.close() }
})

test('saving a node waits for the child turn to finish and does not manufacture a user abort', async () => {
  let cancels = 0
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    child.cancel = () => { cancels += 1 }
    await tools.get('edit_node').execute({ body: 'Saved before the final answer.' })
    await new Promise((resolve) => setTimeout(resolve, 2200))
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent' },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    assert.equal((await h.theater.generate(h.projectId, 'writer', 'session-main')).ok, true)
    assert.equal(agents.children[0].status, 'idle')
    assert.equal(cancels, 0)
  } finally { await h.close() }
})

for (const mode of ['fresh', 'reuse']) test(`${mode} sessions execute actual edit_node and preserve per-run provenance`, async () => {
  const agents = mockAgents()
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    assert.equal((await h.theater.upsertNodes(h.projectId, [
      { id: 'writer', type: 'agent', body: 'first task', context: { session: mode } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
    ], 'session-main')).ok, true)
    assert.equal((await h.theater.generate(h.projectId, 'writer', 'session-main')).ok, true)
    agents.children[0].session.append('turn/end', { reason: { kind: 'error', error: 'old run error' } })
    await h.theater.upsertNode(h.projectId, { id: 'writer', body: 'second task' }, 'session-main')
    assert.equal((await h.theater.generate(h.projectId, 'writer', 'session-main')).ok, true)
    assert.equal(agents.children.length, mode === 'fresh' ? 2 : 1)
    if (mode === 'reuse') assert.equal(agents.disposed(), 0)
    const node = (await h.theater.state('session-main')).project.nodes.find((item) => item.id === 'writer')
    assert.equal(node.runs.length, 2)
    assert.ok(node.runs.every((run) => run.sessionId && run.contextManifest?.hash))
    assert.ok(node.runs.every((run) => run.status === 'done' && run.tools.some((tool) => tool.name === 'edit_node' && tool.ok)))
  } finally { await h.close() }
})

test('a developer cannot be simulated by a tool-free model response', async () => {
  const h = await setup()
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'developer', type: 'agent', role: 'developer', checks: ['node --test'] },
      { id: 'result', type: 'record', upstream: [{ id: 'developer', role: 'target' }] }])
    const result = await h.theater.generate(h.projectId, 'developer')
    assert.equal(result.ok, false)
    assert.equal(result.error, 'agent-runtime-required')
    assert.ok((await h.theater.workflowStatus()).diagnostics.some((item) => item.message.includes('agent-runtime-required')))
  } finally { await h.close() }
})

test('a developer graph completes two rounds without requiring redundant writes or undeclared checks', { timeout: 10000 }, async () => {
  const writes = []
  const agents = mockAgents({ perform: async ({ tools }) => {
    writes.push(await tools.get('write_file').execute({ path: 'page.html', content: '<html>Complete</html>' }))
    await tools.get('edit_node').execute({ body: 'The workspace artifact satisfies the task.' })
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    const imported = await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      nodes: [{ id: 'worker', type: 'agent', role: 'developer' }, { id: 'result', type: 'record' }],
      edges: [{ from: 'worker', to: 'result', role: 'target' }], workflow: { enabled: true, mode: 'loop', maxRounds: 2 } }, '', 'session-main')
    assert.equal(imported.ok, true)
    await waitUntil(async () => (await harness.theater.workflowStatus(imported.project.id, 'session-main')).workflow.status === 'complete', 'idempotent developer loop')
    assert.deepEqual(writes.map((result) => result.changed), [true, false])
  } finally { await harness.close() }
})

test('a failed declared check can be repaired and rerun successfully in the same child turn', async () => {
  const command = 'node --test test/page.test.js'
  const agents = mockAgents({ perform: async ({ tools }) => {
    const file = { path: 'test/page.test.js', content: "import test from 'node:test'; test('repaired', () => { throw new Error('broken') })" }
    assert.equal((await tools.get('run_check').execute({ command: 'npm test' })).error, 'not-allowed')
    await tools.get('write_file').execute(file)
    assert.equal((await tools.get('run_check').execute({ command })).ok, false)
    await tools.get('write_file').execute({ ...file, content: "import test from 'node:test'; test('repaired', () => {})" })
    assert.equal((await tools.get('run_check').execute({ command: `  ${command}  ` })).ok, true)
    await tools.get('edit_node').execute({ body: 'Repaired and verified.' })
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    assert.equal((await harness.theater.upsertNodes(harness.projectId, [{ id: 'worker', type: 'agent', role: 'developer', checks: [command] },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], 'session-main')).ok, true)
    const result = await harness.theater.generate(harness.projectId, 'worker', 'session-main')
    assert.equal(result.ok, true, JSON.stringify(result))
    const node = (await harness.theater.state('session-main')).project.nodes.find((item) => item.id === 'worker')
    assert.ok(node.runs.at(-1).tools.some((item) => item.name === 'run_check' && !item.ok))
    assert.ok(node.runs.at(-1).tools.some((item) => item.name === 'run_check' && item.ok))
    assert.equal((await harness.theater.state('session-main')).project.diagnostics.some((item) => item.nodeId === 'worker' && item.status === 'open'), false)
  } finally { await harness.close() }
})

for (const repair of [false, true]) test(`a failed file write ${repair ? 'can recover with a corrected path' : 'cannot be replaced by a completion claim'}`, async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    assert.equal((await tools.get('write_file').execute({ path: '../outside.html', content: 'artifact' })).ok, false)
    if (repair) assert.equal((await tools.get('write_file').execute({ path: 'inside.html', content: 'artifact' })).ok, true)
    await tools.get('edit_node').execute({ body: 'Artifact complete.' })
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    await harness.theater.upsertNodes(harness.projectId, [{ id: 'worker', type: 'agent', role: 'developer' },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], 'session-main')
    const result = await harness.theater.generate(harness.projectId, 'worker', 'session-main')
    assert.equal(result.ok, repair, JSON.stringify(result))
    if (!repair) {
      assert.match(result.error, /bad-path/)
      assert.notEqual((await harness.theater.state('session-main')).project.nodes.find((node) => node.id === 'result').status, 'done')
    }
  } finally { await harness.close() }
})

test('invalid check declarations reject the whole graph without silently removing checks', async () => {
  const harness = await setup()
  try {
    for (const checks of [['node -e "1"'], ['node --test; echo pass'], 'node --test', Array(5).fill('node --test')]) {
      const nodes = [{ id: 'worker', type: 'agent', role: 'developer', checks }]
      const batch = await harness.theater.upsertNodes(harness.projectId, nodes)
      assert.equal(batch.error, 'unsupported-check')
      assert.match(batch.detail, /node --test/)
      assert.equal((await harness.theater.state()).project.nodes.some((node) => node.id === 'worker'), false)
      assert.equal((await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1, nodes, edges: [] })).error, 'unsupported-check')
    }
    assert.equal((await harness.theater.upsertNode(harness.projectId, { id: 'writer', type: 'agent', role: 'writer', checks: ['node --test'] })).error, 'check-role-mismatch')
  } finally { await harness.close() }
})

test('a narrower successful diff check cannot erase failure of the declared whole-workspace check', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    await tools.get('write_file').execute({ path: 'bad.txt', content: 'trailing whitespace  \n' })
    assert.equal((await tools.get('run_check').execute({ command: 'git diff --check' })).ok, false)
    assert.equal((await tools.get('run_check').execute({ command: 'git diff --check -- clean.txt' })).ok, true)
    await tools.get('edit_node').execute({ body: 'Checked one file.' })
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    const git = promisify(execFile)
    await git('/usr/bin/git', ['init', '-q', harness.dir])
    await writeFile(path.join(harness.dir, 'bad.txt'), 'original\n')
    await writeFile(path.join(harness.dir, 'clean.txt'), 'clean\n')
    await git('/usr/bin/git', ['-C', harness.dir, 'add', 'bad.txt', 'clean.txt'])
    await harness.theater.upsertNodes(harness.projectId, [{ id: 'worker', type: 'agent', role: 'developer', checks: ['git diff --check'] },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], 'session-main')
    const result = await harness.theater.generate(harness.projectId, 'worker', 'session-main')
    assert.equal(result.ok, false)
    assert.match(result.error, /trailing whitespace/)
  } finally { await harness.close() }
})

test('a successful full diff check clears a repaired narrower check without losing failure history', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    await tools.get('write_file').execute({ path: 'bad.txt', content: 'trailing whitespace  \n' })
    assert.equal((await tools.get('run_check').execute({ command: 'git diff --check -- bad.txt' })).ok, false)
    await tools.get('write_file').execute({ path: 'bad.txt', content: 'fixed whitespace\n' })
    assert.equal((await tools.get('run_check').execute({ command: 'git diff --check' })).ok, true)
    await tools.get('edit_node').execute({ body: 'Repaired and checked the complete diff.' })
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    const git = promisify(execFile)
    await git('/usr/bin/git', ['init', '-q', harness.dir])
    await writeFile(path.join(harness.dir, 'bad.txt'), 'original\n')
    await git('/usr/bin/git', ['-C', harness.dir, 'add', 'bad.txt'])
    await harness.theater.upsertNodes(harness.projectId, [{ id: 'worker', type: 'agent', role: 'developer', checks: ['git diff --check'] },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], 'session-main')
    const result = await harness.theater.generate(harness.projectId, 'worker', 'session-main')
    assert.equal(result.ok, true, JSON.stringify(result))
    const run = (await harness.theater.state('session-main')).project.nodes.find((node) => node.id === 'worker').runs.at(-1)
    assert.ok(run.tools.some((tool) => tool.name === 'run_check' && !tool.ok))
  } finally { await harness.close() }
})

test('recoverable loop check failures notify the lead while downstream waits and read-only evidence remains available', async () => {
  const notifications = []
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    if (child.ctx.__aitBox.target.agentId === 'runner') {
      assert.ok(tools.has('glob') && tools.has('read_file') && tools.has('read_image'))
      assert.equal(tools.has('write_file'), false)
      await tools.get('run_check').execute({ command: 'node --test failure.test.js' })
      await tools.get('edit_node').execute({ body: 'The check failed; artifact needs repair.' })
    } else await tools.get('edit_node').execute({ body: 'Must wait for a passing producer.' })
  } })
  agents.parent.followup = (message) => notifications.push(message)
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    await writeFile(path.join(harness.dir, 'failure.test.js'), "const test=require('node:test'); test('broken page',()=>{throw new Error('artifact-load-failed')})")
    const imported = await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      workflow: { enabled: true, mode: 'loop', maxRounds: 2 },
      nodes: [{ id: 'runner', type: 'agent', role: 'runner', checks: ['node --test failure.test.js'] }, { id: 'report', type: 'record' },
        { id: 'reviewer', type: 'agent' }, { id: 'review', type: 'record' }],
      edges: [{ from: 'runner', to: 'report', role: 'target' }, { from: 'report', to: 'reviewer', role: 'source' }, { from: 'reviewer', to: 'review', role: 'target' }] }, '', 'session-main')
    assert.equal(imported.ok, true)
    await waitUntil(() => notifications.some((message) => JSON.stringify(message).includes('artifact-load-failed')), 'recoverable failure delivered to lead')
    const project = (await harness.theater.state('session-main')).project
    assert.equal(project.nodes.find((node) => node.id === 'reviewer').status, 'idle')
    assert.equal(project.workflow.round, 1)
    assert.equal(project.workflow.status, 'running')
  } finally { await harness.close() }
})

test('custom check failures wake the root and graph messages repair the same round before downstream review', { timeout: 20000 }, async () => {
  const notifications = []
  const order = []
  let repaired = false
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    const repair = target.agentId === 'builder' && child.message.content.some(part => part.text?.includes('repair-marker'))
    order.push(`${target.agentId}:${repair ? 'repair' : 'run'}`)
    if (target.agentId === 'builder') {
      const source = repair ? "const test=require('node:test'); test('browser output',()=>{})"
        : "const test=require('node:test'); test('browser output',()=>{throw new Error('browser-json-parse-failed')})"
      assert.equal((await tools.get('write_file').execute({ path: 'browser.test.js', content: source })).ok, true)
      repaired ||= repair
      await tools.get('edit_node').execute({ body: repair ? 'Repaired browser output parsing.' : 'Browser check created.' })
    } else if (target.agentId === 'prover') {
      assert.equal(tools.has('write_file'), false)
      const result = await tools.get('run_check').execute({ command: 'node --test browser.test.js' })
      assert.equal(result.ok, repaired)
      await tools.get('edit_node').execute({ body: result.ok ? 'Browser check passed.' : 'Browser JSON parsing failed.' })
    } else {
      assert.equal(repaired, true)
      await tools.get('edit_node').execute({ body: 'Reviewed after the repaired check passed.' })
    }
  } })
  agents.parent.status = 'idle'
  agents.parent.steer = message => notifications.push(message)
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    const imported = await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      workflow: { enabled: true, mode: 'loop', maxRounds: 1 },
      nodeTypes: [{ id: 'custom-proof', group: 'text', autoRun: false, card: { version: 1, layout: 'stack', fields: [{ label: 'Evidence', path: ['body'], display: 'text' }] } }],
      nodes: [{ id: 'builder', type: 'agent', role: 'developer', body: 'Write the browser test.' }, { id: 'build', type: 'custom-proof' },
        { id: 'prover', type: 'agent', role: 'runner', checks: ['node --test browser.test.js'] }, { id: 'proof', type: 'custom-proof' },
        { id: 'critic', type: 'agent', role: 'reviewer' }, { id: 'review', type: 'custom-proof' }],
      edges: [{ from: 'builder', to: 'build', role: 'target' }, { from: 'build', to: 'prover', role: 'source' },
        { from: 'prover', to: 'proof', role: 'target' }, { from: 'proof', to: 'critic', role: 'source' },
        { from: 'critic', to: 'review', role: 'target' }, { from: 'proof', to: 'builder', role: 'feedback' }] }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await waitUntil(() => notifications.some(message => JSON.stringify(message).includes('browser-json-parse-failed')), 'custom failure delivered to idle root')
    const failure = notifications.find(message => JSON.stringify(message).includes('browser-json-parse-failed')).content.find(part => part.type === 'text').text
    assert.match(failure, /"nodeId":"proof"/)
    assert.match(failure, /"workerId":"prover"/)
    assert.match(failure, /"repairCandidates":\[\{"nodeId":"builder"/)
    assert.match(failure, /本轮修复任务/)
    const waiting = (await harness.theater.state('session-main')).project
    assert.equal(waiting.nodes.find(node => node.id === 'critic').status, 'idle')
    assert.equal(waiting.workflow.round, 1)
    await waitUntil(async () => (await harness.theater.state('session-main')).project.nodes.find(node => node.id === 'prover').runs.length >= 2, 'automatic retry retains failure')
    const repeated = notifications.filter(message => JSON.stringify(message).includes('browser-json-parse-failed'))
    assert.equal(repeated.length, 1, JSON.stringify(repeated))
    const sent = await harness.tool.execute({ action: 'message', projectId: imported.project.id, nodeId: 'builder', text: 'repair-marker: correct the browser test JSON parser; preserve the original check.' }, { agent: agents.parent })
    assert.equal(sent.ok, true, JSON.stringify(sent))
    await waitUntil(async () => (await harness.theater.workflowStatus(imported.project.id, 'session-main')).workflow.status === 'complete', 'same round repaired and reviewed')
    const final = (await harness.theater.state('session-main')).project
    assert.equal(final.workflow.round, 1)
    assert.equal(final.nodes.find(node => node.id === 'proof').body, 'Browser check passed.')
    assert.deepEqual(final.nodes.find(node => node.id === 'prover').checks, ['node --test browser.test.js'])
    assert.equal(order.indexOf('critic:run') > order.indexOf('builder:repair'), true)
    assert.ok(final.nodes.find(node => node.id === 'prover').runs.some(run => run.error.includes('browser-json-parse-failed')))
  } finally { await harness.close() }
})

test('restored custom failures notify on resume without waking a paused workflow', { timeout: 20000 }, async () => {
  const notices = []
  const agents = mockAgents({ perform: async ({ tools }) => {
    await tools.get('run_check').execute({ command: 'node --test failure.test.js' })
    await tools.get('edit_node').execute({ body: 'The current check needs repair.' })
  } })
  agents.parent.steer = message => notices.push(message)
  const harness = await setup({ agents: agents.registry, workspace: true })
  let reopened
  try {
    await writeFile(path.join(harness.dir, 'failure.test.js'), "const test=require('node:test'); test('failure',()=>{throw new Error('restore-parser-failure')})")
    const imported = await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      workflow: { enabled: true, mode: 'loop', maxRounds: 1 },
      nodeTypes: [{ id: 'restored-proof', group: 'text', autoRun: false }],
      nodes: [{ id: 'prover', type: 'agent', role: 'runner', checks: ['node --test failure.test.js'] }, { id: 'proof', type: 'restored-proof' }],
      edges: [{ from: 'prover', to: 'proof', role: 'target' }] }, '', 'session-main')
    assert.equal(imported.ok, true)
    await waitUntil(() => notices.some(message => JSON.stringify(message).includes('restore-parser-failure')), 'initial failure reported')
    assert.equal((await harness.theater.workflowControl(imported.project.id, 'pause', {}, 'session-main')).ok, true)
    await harness.theater.dispose()
    notices.length = 0
    reopened = createTheater(harness.ctx, createStore(), harness.extensions)
    reopened.rememberLead(agents.parent)
    assert.equal((await reopened.state('session-main')).project.workflow.status, 'paused')
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(notices.length, 0)
    assert.equal((await reopened.workflowControl(imported.project.id, 'resume', {}, 'session-main')).ok, true)
    await waitUntil(() => notices.some(message => JSON.stringify(message).includes('restore-parser-failure')), 'persisted custom failure reported after resume')
  } finally { await reopened?.dispose(); await harness.close() }
})

test('empty no-op outputs are corrected immediately and verdicts preserve supplied text', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    const empty = await tools.get('edit_node').execute({ verdict: 'unchanged' })
    assert.equal(empty.error, 'empty-output')
    assert.match(empty.message, /body/)
    assert.equal((await tools.get('edit_node').execute({ verdict: 'pass', body: 'Verified result with evidence.' })).ok, true)
  } })
  const harness = await setup({ agents: agents.registry, workspace: true })
  try {
    await harness.theater.upsertNodes(harness.projectId, [{ id: 'worker', type: 'agent', role: 'planner' },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], 'session-main')
    assert.equal((await harness.theater.generate(harness.projectId, 'worker', 'session-main')).ok, true)
    assert.equal((await harness.theater.state('session-main')).project.nodes.find((node) => node.id === 'result').body, 'Verified result with evidence.')
  } finally { await harness.close() }
})

test('a failed child turn cannot be hidden by saving an output first', async () => {
  const agents = mockAgents({ endReason: { kind: 'error', error: 'session failed after edit' } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'writer', type: 'agent', body: 'write a result' },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
    ], 'session-main')
    const result = await h.theater.generate(h.projectId, 'writer', 'session-main')
    assert.equal(result.ok, false)
    assert.match(result.error, /session failed after edit/)
    const writer = (await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'writer')
    assert.equal(writer.runs.at(-1).status, 'error')
    assert.match(writer.runs.at(-1).error, /session failed after edit/)
  } finally { await h.close() }
})

for (const kind of ['aborted', 'max-tokens']) test(`a ${kind} child turn cannot report a saved draft as successful`, async () => {
  const agents = mockAgents({ endReason: { kind } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent' },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    const result = await h.theater.generate(h.projectId, 'writer', 'session-main')
    assert.equal(result.ok, false)
    const project = (await h.theater.state('session-main')).project
    assert.notEqual(project.nodes.find((node) => node.id === 'writer').runs.at(-1).status, 'done')
    assert.notEqual(project.nodes.find((node) => node.id === 'result').status, 'done')
  } finally { await h.close() }
})

test('failed checks persist their real command output, not only a generic missing-check error', async () => {
  const agents = mockAgents({ async perform({ tools }) {
    assert.equal((await tools.get('run_check').execute({ command: 'git status' })).ok, false)
    await tools.get('edit_node').execute({ body: 'The check failed.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  const sessionId = 'session-main'
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'runner', type: 'agent', role: 'runner', checks: ['git status'] },
      { id: 'result', type: 'record', upstream: [{ id: 'runner', role: 'target' }] },
    ], sessionId)
    const result = await h.theater.generate(h.projectId, 'runner', sessionId)
    assert.equal(result.ok, false)
    assert.match(result.error, /git status: exit 128/)
    assert.match(result.error, /not a git repository/)
    assert.doesNotMatch(result.error, /checks-not-completed/)
    const state = (await h.theater.state(sessionId)).project
    assert.ok(state.diagnostics.some((diagnostic) => /not a git repository/.test(diagnostic.message)))
    assert.match(state.nodes.find((node) => node.id === 'runner').runs.at(-1).tools.find((tool) => tool.name === 'run_check').error, /not a git repository/)
  } finally { await h.close() }
})

test('the service completes a workflow only after real child sessions and a git review tool call', { timeout: 10000 }, async () => {
  const agents = mockAgents({ async perform({ tools, events }) {
    const review = events.some((event) => event.type === 'subagent/descriptor' && event.data.label === 'Review evidence')
    if (review) assert.equal((await tools.get('git_read').execute({ command: 'status' })).ok, true)
    await tools.get('edit_node').execute({ body: review ? 'pass\nInspected the repository.' : 'Completed result' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  const sessionId = 'session-main'
  try {
    await promisify(execFile)('/usr/bin/git', ['init', '-q', h.dir])
    await h.theater.upsertNodes(h.projectId, [
      { id: 'worker', type: 'agent', body: 'produce specification' },
      { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] },
      { id: 'reviewer', type: 'agent', role: 'reviewer', upstream: [{ id: 'result', role: 'source' }] },
      { id: 'review', type: 'record', title: 'Review evidence', upstream: [{ id: 'reviewer', role: 'target' }] },
      { id: 'recorder', type: 'agent', upstream: [{ id: 'review', role: 'source' }] },
      { id: 'record', type: 'record', upstream: [{ id: 'recorder', role: 'target' }] },
    ], sessionId)
    const configured = await h.theater.configureWorkflow(h.projectId, { enabled: true, workerIds: ['worker'], reviewIds: ['review'], recordId: 'record', requireAcceptance: false }, sessionId)
    assert.equal(configured.ok, true)
    for (const id of ['worker', 'reviewer', 'recorder']) {
      const result = await h.theater.generate(h.projectId, id, sessionId)
      assert.equal(result.ok, true, result.error)
    }
    const project = (await h.theater.state(sessionId)).project
    const reviewer = project.nodes.find((node) => node.id === 'reviewer')
    assert.equal(reviewer.runs.at(-1).workflowId, configured.workflow.executionId)
    assert.equal(reviewer.runs.at(-1).round, 1)
    assert.ok(reviewer.runs.at(-1).tools.some((tool) => tool.name === 'git_read' && tool.ok))
    await h.theater.updateSettings({ runMode: 'auto' }, sessionId)
    let status
    for (let n = 0; n < 100; n += 1) {
      status = await h.theater.workflowStatus(h.projectId, sessionId)
      if (status.workflow.status === 'complete') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(status.workflow.status, 'complete', JSON.stringify(status))
    assert.equal(status.diagnostics.length, 0)
  } finally { await h.close() }
})

test('upstream edits cancel custom executors and discard late output', { timeout: 5000 }, async () => {
  const h = await setup()
  const removeType = h.extensions.registerNodeType({ id: 'cancel-transform', group: 'config', executable: true })
  let started
  let finish
  const ready = new Promise((resolve) => { started = resolve })
  const removeExecutor = h.extensions.registerNodeExecutor('cancel-transform', () => {
    started()
    return new Promise((resolve) => { finish = resolve })
  })
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'input', type: 'record', body: 'original' },
      { id: 'transform', type: 'cancel-transform', context: { mode: 'explicit', nodeIds: ['input'] } },
    ])
    const run = h.theater.generate(h.projectId, 'transform')
    await ready
    await h.theater.upsertNode(h.projectId, { id: 'input', data: { changed: true } })
    assert.equal((await run).error, 'aborted')
    finish({ ok: true, data: { stale: true } })
    await new Promise((resolve) => setTimeout(resolve, 10))
    const transform = (await h.theater.state()).project.nodes.find((node) => node.id === 'transform')
    assert.deepEqual(transform.output, {})
    assert.equal(transform.status, 'idle')
  } finally { removeExecutor(); removeType(); await h.close() }
})

test('editing target instructions cancels its writer and discards the stale draft', { timeout: 5000 }, async () => {
  let release
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools }) => {
    entered()
    await gate
    await tools.get('edit_node').execute({ body: 'Generated from old instructions.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent' },
      { id: 'result', type: 'record', prompt: 'Old instructions.', upstream: [{ id: 'writer', role: 'target' }] }], 'session-main')
    const run = h.theater.generate(h.projectId, 'writer', 'session-main')
    await started
    const rejected = await h.theater.upsertNode(h.projectId, { id: 'result', prompt: 'New instructions.' }, 'session-main')
    assert.deepEqual(rejected, { ok: false, error: 'lead-write' })
    assert.equal((await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'result').prompt, 'Old instructions.')
    release()
    const finished = await run
    assert.equal(finished.ok, true, finished.error)
    assert.notEqual(finished.error, 'aborted')
    const result = (await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'result')
    assert.equal(result.prompt, 'Old instructions.')
    assert.equal(result.body, 'Generated from old instructions.')
  } finally { release(); await h.close() }
})

test('replacement generation drains an aborted reused child and coalesces concurrent requests', { timeout: 5000 }, async () => {
  let entered
  let release
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const tasks = []
  const signals = []
  const writes = []
  let active = 0
  let maximum = 0
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    const task = target.project.nodes.find((node) => node.id === 'writer').body
    tasks.push(task)
    signals.push(target.signal)
    active += 1
    maximum = Math.max(maximum, active)
    try {
      if (tasks.length === 1) { entered(); await gate }
      writes.push(await tools.get('edit_node').execute({ body: `Output: ${task}` }))
    } finally { active -= 1 }
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'writer', type: 'agent', body: 'Original task', context: { session: 'reuse', includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target', loopLimit: 1 }] }], 'session-main')
    const original = h.theater.generate(h.projectId, 'writer', 'session-main')
    await started
    const changed = await h.theater.upsertNode(h.projectId, { id: 'writer', body: 'Replacement task' }, 'session-main')
    assert.equal(changed.ok, true, JSON.stringify(changed))
    assert.equal(signals[0].aborted, true)
    const replacement = h.theater.generate(h.projectId, 'writer', 'session-main')
    const duplicate = h.theater.generate(h.projectId, 'writer', 'session-main')
    assert.notEqual(replacement, original)
    assert.equal(duplicate, replacement)
    assert.equal((await original).error, 'aborted')
    assert.deepEqual(tasks, ['Original task'])
    assert.equal(active, 1)
    release()
    const result = await replacement
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(tasks, ['Original task', 'Replacement task'])
    assert.notEqual(signals[0], signals[1])
    assert.equal(signals[1].aborted, false)
    assert.equal(maximum, 1)
    assert.equal(writes[0].error, 'stale-run')
    assert.equal(writes[1].ok, true)
    assert.equal(agents.children.length, 1)
    const project = (await h.theater.state('session-main')).project
    assert.equal(project.nodes.find((node) => node.id === 'result').body, 'Output: Replacement task')
    assert.equal(project.nodes.find((node) => node.id === 'writer').attempts, 0)
  } finally { release(); await h.close() }
})

test('replacement executors wait for canceled handlers to exit before publishing updated input', { timeout: 5000 }, async () => {
  const h = await setup()
  const removeType = h.extensions.registerNodeType({ id: 'drain-transform', group: 'config', executable: true })
  let entered
  let release
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const seen = []
  let active = 0
  let maximum = 0
  const removeExecutor = h.extensions.registerNodeExecutor('drain-transform', async ({ node, signal }) => {
    seen.push({ prompt: node.prompt, signal })
    active += 1
    maximum = Math.max(maximum, active)
    try {
      if (seen.length === 1) { entered(); await gate }
      return { ok: true, body: node.prompt }
    } finally { active -= 1 }
  })
  try {
    await h.theater.upsertNode(h.projectId, { id: 'transform', type: 'drain-transform', prompt: 'Original' })
    const original = h.theater.generate(h.projectId, 'transform')
    await started
    assert.equal((await h.theater.upsertNode(h.projectId, { id: 'transform', prompt: 'Replacement' })).ok, true)
    assert.equal(seen[0].signal.aborted, true)
    const replacement = h.theater.generate(h.projectId, 'transform')
    assert.notEqual(replacement, original)
    assert.equal(h.theater.generate(h.projectId, 'transform'), replacement)
    assert.equal((await original).error, 'aborted')
    assert.equal(seen.length, 1)
    release()
    assert.equal((await replacement).ok, true)
    assert.deepEqual(seen.map((item) => item.prompt), ['Original', 'Replacement'])
    assert.equal(maximum, 1)
    assert.equal((await h.theater.state()).project.nodes.find((node) => node.id === 'transform').body, 'Replacement')
  } finally { release(); removeExecutor(); removeType(); await h.close() }
})

for (const context of [{}, { mode: 'explicit', nodeIds: ['output', 'required'] }, { mode: 'none' }, { mode: 'explicit', nodeIds: [] }, { excludeNodeIds: ['required', 'output'] }]) {
test(`an imported writer waits for its target source with context ${JSON.stringify(context)}`, { timeout: 5000 }, async () => {
  let entered
  let release
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const project = child.ctx.__aitBox.target.project
    const source = project.nodes.find((node) => node.id === 'required')
    assert.equal(source.status, 'done')
    assert.equal(source.body, 'Required source output')
    const includesSource = context.mode !== 'none' && (context.mode !== 'explicit' || context.nodeIds.includes('required')) && !context.excludeNodeIds?.includes('required')
    assert.equal(JSON.stringify(child.message).includes('Required source output'), includesSource)
    await tools.get('edit_node').execute({ body: `Consumed ${source.body}` })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  const off = h.extensions.registerNodeExecutor('target-source-executor', async () => {
    entered()
    await gate
    return { ok: true, body: 'Required source output' }
  })
  try {
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1, nodeTypes: [{ id: 'target-source-input', group: 'text', executor: 'target-source-executor', autoRun: true }],
      nodes: [{ id: 'required', type: 'target-source-input' }, { id: 'consumer', type: 'agent', body: 'Consume target sources', context: { ...context, includeSkills: false } }, { id: 'output', type: 'record', body: 'Prior feedback' }],
      edges: [{ from: 'required', to: 'output', role: 'source' }, { from: 'consumer', to: 'output', role: 'target', loopLimit: 1 }],
    }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await started
    assert.equal(agents.children.length, 0)
    assert.equal((await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'consumer').status, 'idle')
    release()
    await waitUntil(async () => (await h.theater.state('session-main')).project.nodes.find((node) => node.id === 'output').body === 'Consumed Required source output', 'consumer after its target source')
    assert.equal(agents.children.length, 1)
  } finally { release(); off(); await h.close() }
})
}

test('an imported writer consumes its explicit own feedback automatically', { timeout: 5000 }, async () => {
  let executions = 0
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    assert.equal(target.node.body, 'Prior feedback')
    assert.deepEqual(target.context.nodeIds, ['output'])
    executions += 1
    assert.equal((await tools.get('edit_node').execute({ body: 'Revised feedback' })).ok, true)
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1,
      nodes: [{ id: 'writer', type: 'agent', body: 'Revise the prior feedback', context: { mode: 'explicit', nodeIds: ['output'], includeSkills: false } }, { id: 'output', type: 'record', body: 'Prior feedback' }],
      edges: [{ from: 'writer', to: 'output', role: 'target', loopLimit: 1 }],
    }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await waitUntil(async () => {
      const project = (await h.theater.state('session-main')).project
      return project.nodes.find((node) => node.id === 'output').body === 'Revised feedback' && project.nodes.find((node) => node.id === 'writer').status === 'done'
    }, 'automatic own feedback rewrite')
    assert.equal(executions, 1)
    assert.equal(agents.children.length, 1)
  } finally { await h.close() }
})

test('graph loops accept structured text results and output-free configuration tasks', { timeout: 5000 }, async () => {
  const agents = mockAgents()
  const h = await setup({ agents: agents.registry, workspace: true })
  const calls = []
  const off = h.extensions.registerNodeExecutor('loop-result-contract', async ({ node }) => {
    calls.push(node.id)
    return node.id === 'text' ? { ok: true, data: { answer: 42 } } : { ok: true }
  })
  try {
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1,
      nodeTypes: ['text', 'config'].map((group) => ({ id: 'loop-result-' + group, group, executor: 'loop-result-contract', autoRun: true })),
      nodes: [{ id: 'text', type: 'loop-result-text' }, { id: 'config', type: 'loop-result-config' }], edges: [],
      workflow: { enabled: true, mode: 'loop', maxRounds: 1 },
    }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await waitUntil(async () => (await h.theater.workflowStatus(imported.project.id, 'session-main')).workflow.status === 'complete', 'structured output and side effect completion')
    assert.deepEqual(new Set(calls), new Set(['text', 'config']))
    assert.equal(calls.length, 2)
    const project = (await h.theater.state('session-main')).project
    assert.deepEqual(project.nodes.find((node) => node.id === 'text').output, { answer: 42 })
    assert.equal(agents.children.length, 0)
  } finally { off(); await h.close() }
})

for (const throughMiddle of [false, true]) {
test(`a shared writer retries and orders its targets${throughMiddle ? ' across an intermediate executor' : ''}`, { timeout: 15000 }, async () => {
  const calls = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const agents = mockAgents({ perform: async ({ tools, child }) => {
    const target = child.ctx.__aitBox.target
    calls.push(target.node.id)
    if (target.node.id === 'first') {
      if (calls.length === 1) {
        await gate
        return { endReason: { kind: 'error', error: 'injected-shared-target-fault' } }
      }
      await tools.get('edit_node').execute({ body: 'Current first result' })
    } else {
      assert.equal(target.project.nodes.find((node) => node.id === 'first').status, 'done')
      assert.match(JSON.stringify(child.message), /Current first result/)
      assert.doesNotMatch(JSON.stringify(child.message), /Stale first result/)
      await tools.get('edit_node').execute({ body: 'Second after first' })
    }
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  const off = h.extensions.registerNodeExecutor('shared-middle', async ({ project }) => {
    const first = project.nodes.find((node) => node.id === 'first')
    assert.equal(first.status, 'done')
    calls.push('middle')
    return { ok: true, body: first.body }
  })
  try {
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      nodeTypes: [{ id: 'shared-middle-type', group: 'text', executor: 'shared-middle', autoRun: true }],
      nodes: [{ id: 'writer', type: 'agent', body: 'Write ordered outputs', context: { includeSkills: false } },
        { id: 'first', type: 'record', body: 'Stale first result' }, { id: 'second', type: 'record' },
        ...(throughMiddle ? [{ id: 'middle', type: 'shared-middle-type' }] : [])],
      edges: [{ from: 'writer', to: 'second', role: 'target' }, { from: 'writer', to: 'first', role: 'target' },
        ...(throughMiddle ? [{ from: 'first', to: 'middle', role: 'source' }, { from: 'middle', to: 'second', role: 'source' }] : [{ from: 'first', to: 'second', role: 'source' }])],
      workflow: { enabled: true, mode: 'loop', maxRounds: 2 },
    }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    await waitUntil(() => calls.length > 0, 'first shared target starts')
    assert.deepEqual(calls, ['first'])
    release()
    await waitUntil(async () => (await h.theater.workflowStatus(imported.project.id, 'session-main')).workflow.status === 'complete', 'ordered shared targets finish after retry').catch(async (error) => {
      const state = await h.theater.state('session-main')
      assert.fail(`${error.message}\n${JSON.stringify({ calls, workflow: state.project.workflow, scheduler: state.scheduler,
        nodes: state.project.nodes.map(({ id, status, error, body, inputHash, attempts, resumeAt }) => ({ id, status, error, body, inputHash, attempts, resumeAt })), edges: state.project.edges })}`)
    })
    assert.deepEqual(calls, throughMiddle ? ['first', 'first', 'middle', 'second', 'first', 'middle', 'second'] : ['first', 'first', 'second', 'first', 'second'])
  } finally { release(); off(); await h.close() }
})
}

for (const ending of ['drain', 'dispose']) {
  test(`managed concurrency retains a canceled handler permit until ${ending}`, { timeout: 5000 }, async () => {
    const h = await setup()
    const slots = new Set()
    const active = new Set()
    const calls = []
    const releases = []
    let maximum = 0
    let enteredA
    let enteredB
    let releaseA
    let releaseB
    const startedA = new Promise((resolve) => { enteredA = resolve })
    const startedB = new Promise((resolve) => { enteredB = resolve })
    const gateA = new Promise((resolve) => { releaseA = resolve })
    const gateB = new Promise((resolve) => { releaseB = resolve })
    const offType = h.extensions.registerNodeType({ id: 'managed-drain-text', group: 'text', executor: 'managed-drain-executor', autoRun: true })
    const offExecutor = h.extensions.registerNodeExecutor('managed-drain-executor', async ({ node }) => {
      calls.push(node.id)
      active.add(node.id)
      maximum = Math.max(maximum, active.size)
      try {
        if (node.id === 'a') { enteredA(); await gateA }
        else { enteredB(); await gateB }
        return { ok: true, body: node.prompt }
      } finally { active.delete(node.id) }
    })
    const offCapability = h.extensions.registerWorkflowCapability({ id: 'managed-drain-capability' }, {
      matches: (project) => project.id === h.projectId,
      status: () => ({ status: 'running', controls: [] }),
      control: () => ({ ok: true }),
      policy: () => ({ managed: true, concurrency: 1 }),
      acquireSlot(_project, token) {
        if (slots.size >= 1) return false
        slots.add(token)
        return true
      },
      releaseSlot(_projectId, token) { releases.push(token); slots.delete(token) },
    })
    try {
      await h.theater.upsertNodes(h.projectId, [{ id: 'a', type: 'managed-drain-text', prompt: 'Original A' }, { id: 'b', type: 'managed-drain-text', prompt: 'Task B' }])
      const original = h.theater.generate(h.projectId, 'a')
      await startedA
      assert.equal(slots.size, 1)
      assert.equal((await h.theater.upsertNode(h.projectId, { id: 'a', prompt: 'Replacement A' })).ok, true)
      assert.equal((await original).error, 'aborted')
      assert.equal(slots.size, 1)
      assert.deepEqual([...active], ['a'])
      const second = await h.theater.generate(h.projectId, 'b')
      assert.equal(second.error, 'workflow-concurrency-limit', JSON.stringify(second))
      assert.deepEqual(calls, ['a'])
      if (ending === 'dispose') {
        await h.theater.dispose()
        assert.equal(slots.size, 0)
        assert.equal(releases.length, 1)
        assert.equal((await h.theater.generate(h.projectId, 'b')).error, 'disposed')
        releaseA()
      } else {
        releaseA()
        await waitUntil(() => slots.size === 0, 'managed permit released after handler exit')
        const next = h.theater.generate(h.projectId, 'b')
        await startedB
        assert.deepEqual([...active], ['b'])
        releaseB()
        assert.equal((await next).ok, true)
        assert.equal(slots.size, 0)
        assert.equal(releases.length, 2)
        assert.deepEqual(calls, ['a', 'b'])
        const project = (await h.theater.state()).project
        assert.equal(project.nodes.find((node) => node.id === 'a').body, '')
        assert.equal(project.nodes.find((node) => node.id === 'b').body, 'Task B')
      }
      assert.equal(maximum, 1)
    } finally { releaseA(); releaseB(); await h.close(); offCapability(); offExecutor(); offType() }
  })
}

for (const ending of ['drain', 'dispose']) {
  test(`managed failed-child execution holds its permit until ${ending} despite a non-aborted signal`, { timeout: 5000 }, async () => {
    const slots = new Set()
    const releases = []
    const active = new Set()
    const calls = []
    const writes = []
    let maximum = 0
    let cancels = 0
    let enteredA
    let enteredB
    let releaseA
    let releaseB
    let childSignal
    const startedA = new Promise((resolve) => { enteredA = resolve })
    const startedB = new Promise((resolve) => { enteredB = resolve })
    const gateA = new Promise((resolve) => { releaseA = resolve })
    const gateB = new Promise((resolve) => { releaseB = resolve })
    const failure = 'fixture-child-turn-failed'
    const agents = mockAgents({ perform: async ({ tools, events, child }) => {
      const target = child.ctx.__aitBox.target
      const id = target.agentId
      calls.push(id)
      active.add(id)
      maximum = Math.max(maximum, active.size)
      try {
        if (id === 'writer-a') {
          childSignal = target.signal
          child.cancel = () => { cancels += 1 }
          events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: failure } } })
          enteredA()
          await gateA
          writes.push(await tools.get('edit_node').execute({ body: 'Late failed output' }))
        } else {
          enteredB()
          await gateB
          writes.push(await tools.get('edit_node').execute({ body: 'Independent output' }))
        }
      } finally { active.delete(id) }
    } })
    const h = await setup({ agents: agents.registry, workspace: true })
    const offCapability = h.extensions.registerWorkflowCapability({ id: 'managed-failed-child-capability' }, {
      matches: (project) => project.id === h.projectId,
      status: () => ({ status: 'running', controls: [] }),
      control: () => ({ ok: true }),
      policy: () => ({ managed: true, concurrency: 1 }),
      acquireSlot(_project, token) {
        if (slots.size >= 1) return false
        slots.add(token)
        return true
      },
      releaseSlot(_projectId, token) { releases.push(token); slots.delete(token) },
    })
    try {
      await h.theater.setControls({ paused: true }, 'session-main')
      await h.theater.upsertNodes(h.projectId, [
        { id: 'writer-a', type: 'agent', body: 'Fail while still running', context: { includeSkills: false } },
        { id: 'output-a', type: 'record', upstream: [{ id: 'writer-a', role: 'target', loopLimit: 1 }] },
        { id: 'writer-b', type: 'agent', body: 'Independent work', context: { includeSkills: false } },
        { id: 'output-b', type: 'record', upstream: [{ id: 'writer-b', role: 'target', loopLimit: 1 }] },
      ], 'session-main')
      const original = h.theater.generate(h.projectId, 'writer-a', 'session-main')
      await startedA
      assert.equal((await original).error, failure)
      assert.equal(childSignal.aborted, false)
      assert.equal(cancels, 1)
      assert.equal(agents.children[0].status, 'running')
      assert.equal(slots.size, 1)
      const failed = await h.theater.state('session-main')
      assert.equal(failed.scheduler.activeJobs, 1)
      assert.equal(failed.project.nodes.find((node) => node.id === 'output-a').error, failure)
      assert.equal(failed.project.nodes.find((node) => node.id === 'writer-a').runs.at(-1).error, failure)
      assert.equal((await h.theater.generate(h.projectId, 'writer-b', 'session-main')).error, 'workflow-concurrency-limit')
      assert.deepEqual(calls, ['writer-a'])
      assert.equal(releases.length, 0)
      if (ending === 'dispose') {
        await h.theater.dispose()
        assert.equal(slots.size, 0)
        assert.equal(releases.length, 1)
        assert.equal((await h.theater.generate(h.projectId, 'writer-b', 'session-main')).error, 'disposed')
        releaseA()
      } else {
        releaseA()
        await waitUntil(() => slots.size === 0, 'failed child permit released after settlement')
        assert.equal(releases.length, 1)
        const second = h.theater.generate(h.projectId, 'writer-b', 'session-main')
        await startedB
        assert.deepEqual([...active], ['writer-b'])
        assert.equal(slots.size, 1)
        releaseB()
        assert.equal((await second).ok, true)
        assert.equal(slots.size, 0)
        assert.equal(releases.length, 2)
        assert.equal(new Set(releases).size, 2)
        assert.deepEqual(calls, ['writer-a', 'writer-b'])
        const project = (await h.theater.state('session-main')).project
        assert.equal(project.nodes.find((node) => node.id === 'output-a').body, '')
        assert.equal(project.nodes.find((node) => node.id === 'output-a').error, failure)
        assert.equal(project.nodes.find((node) => node.id === 'output-b').body, 'Independent output')
        assert.equal(writes[1].ok, true)
      }
      await waitUntil(() => agents.children[0].status === 'idle', 'failed child released')
      assert.equal(writes[0].error, 'stale-run')
      assert.equal(maximum, 1)
      assert.equal(slots.size, 0)
      assert.equal(releases.length, ending === 'dispose' ? 1 : 2)
    } finally { releaseA(); releaseB(); await h.close(); offCapability() }
  })
}

test('same-id foreign skill-script media declarations leave text service dispatch and media previews isolated', async () => {
  const h = await setup()
  const previousFetch = globalThis.fetch
  let providerCalls = 0
  globalThis.fetch = async () => { providerCalls += 1; throw new Error('Provider forbidden in text isolation fixture') }
  try {
    await h.theater.setControls({ paused: true })
    const id = 'service-scoped-media'
    const text = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1,
      nodeTypes: [{ id, group: 'text', autoRun: true, behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path: ['body'] }, template: '{{text}}', outputs: { body: 'result' } } }],
      nodes: [{ id: 'source', type: 'record', body: 'Scoped text', frozen: true }, { id: 'reader', type: id, prompt: 'Transform source', context: { includeSkills: false } }],
      edges: [{ from: 'source', to: 'reader', role: 'source' }],
    })
    assert.equal(text.ok, true, JSON.stringify(text))
    const before = await h.theater.preview(text.project.id, 'reader')
    assert.equal(before.plan.kind, 'text')
    const media = await h.theater.importOrchestration({
      kind: 'theater-orchestration', version: 1,
      nodeTypes: [{ id, group: 'media', executor: 'skill-script', autoRun: true, script: { skill: 'demo-media', name: 'render.mjs' } }],
      nodes: [{ id: 'reader', type: id, prompt: 'Plan only' }], edges: [],
    })
    assert.equal(media.ok, true, JSON.stringify(media))
    assert.deepEqual((await h.theater.preview(text.project.id, 'reader')).plan, before.plan)
    const mediaPreview = await h.theater.preview(media.project.id, 'reader')
    assert.equal(mediaPreview.plan.kind, 'skill-script')
    assert.equal(mediaPreview.plan.endpoint, 'skill-script:demo-media/render.mjs')
    const result = await h.theater.generate(text.project.id, 'reader')
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.project.nodes.find((node) => node.id === 'reader').body, 'Scoped text')
    assert.equal(providerCalls, 0)
  } finally { globalThis.fetch = previousFetch; await h.close() }
})

test('omitting the project ID resolves the same execution lock and cancellation slot', { timeout: 5000 }, async () => {
  const h = await setup()
  const removeType = h.extensions.registerNodeType({ id: 'active-transform', group: 'config', executable: true })
  let entered
  const started = new Promise((resolve) => { entered = resolve })
  const removeExecutor = h.extensions.registerNodeExecutor('active-transform', () => { entered(); return new Promise(() => {}) })
  try {
    await h.theater.upsertNodes(h.projectId, [
      { id: 'input', type: 'record', body: 'original' },
      { id: 'transform', type: 'active-transform', context: { mode: 'explicit', nodeIds: ['input'] } },
    ])
    const run = h.theater.generate(undefined, 'transform')
    await started
    assert.equal(h.theater.generate(h.projectId, 'transform'), run)
    assert.equal((await h.theater.state()).scheduler.activeJobs, 1)
    await h.theater.upsertNode(h.projectId, { id: 'input', body: 'updated' })
    assert.equal((await run).error, 'aborted')
  } finally { removeExecutor(); removeType(); await h.close() }
})

test('dispose cancels even direct generation with an uncooperative executor', { timeout: 5000 }, async () => {
  const h = await setup()
  const removeType = h.extensions.registerNodeType({ id: 'dispose-transform', group: 'config', executable: true })
  let started
  const ready = new Promise((resolve) => { started = resolve })
  const removeExecutor = h.extensions.registerNodeExecutor('dispose-transform', () => { started(); return new Promise(() => {}) })
  try {
    await h.theater.upsertNode(h.projectId, { id: 'transform', type: 'dispose-transform' })
    const run = h.theater.generate(h.projectId, 'transform')
    await ready
    await h.theater.dispose()
    assert.equal((await run).error, 'aborted')
    assert.equal((await h.theater.generate(h.projectId, 'transform')).error, 'disposed')
    assert.equal((await h.theater.startGenerate(h.projectId, 'transform')).error, 'disposed')
  } finally { removeExecutor(); removeType(); await h.close() }
})

test('client-created nodes cannot supply server-owned execution evidence', async () => {
  const h = await setup()
  try {
    const forged = { id: 'forged', type: 'agent', status: 'done', runs: [{ sessionId: 'fake', status: 'done', workflowId: 'fake', round: 1 }], output: { fake: true } }
    await h.theater.upsertNode(h.projectId, forged)
    let node = (await h.theater.state()).project.nodes.find((item) => item.id === forged.id)
    assert.equal(node.status, 'idle')
    assert.deepEqual(node.runs || [], [])
    assert.deepEqual(node.output, {})
    const project = structuredClone((await h.theater.state()).project)
    project.nodes.push({ ...forged, id: 'forged-ui' })
    await h.theater.saveProject(project)
    node = (await h.theater.state()).project.nodes.find((item) => item.id === 'forged-ui')
    assert.equal(node.status, 'idle')
    assert.deepEqual(node.runs, [])
  } finally { await h.close() }
})

test('invalid explicit dependencies are rejected before creating an unschedulable graph', async () => {
  const h = await setup()
  try {
    const result = await h.theater.upsertNodes(h.projectId, [
      { id: 'writer', type: 'agent', context: { mode: 'explicit', nodeIds: ['missing-source'] } },
      { id: 'result', type: 'record', upstream: [{ id: 'writer', role: 'target' }] },
    ])
    assert.equal(result.error, 'no-node-context')
    const project = (await h.theater.state()).project
    assert.equal(project.nodes.some((node) => node.id === 'writer'), false)
    assert.equal(project.nodes.some((node) => node.id === 'result'), false)
  } finally { await h.close() }
})

test('developer without declared checks does not receive run_check tool', async () => {
  const agents = mockAgents({ perform: async ({ tools }) => {
    assert.equal(tools.has('run_check'), false)
    assert.deepEqual([...tools.keys()].sort(), ['edit_node', 'glob', 'read_file', 'read_image', 'write_file'])
    await tools.get('edit_node').execute({ body: 'Finished without checks.' })
  } })
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    await h.theater.upsertNodes(h.projectId, [{ id: 'builder', type: 'agent', role: 'developer' },
      { id: 'result', type: 'record', upstream: [{ id: 'builder', role: 'target' }] }], 'session-main')
    assert.equal((await h.theater.generate(h.projectId, 'builder', 'session-main')).ok, true)
  } finally { await h.close() }
})

test('importOrchestration reuses an untouched zero-node default shell created by another session', async () => {
  const agents = mockAgents()
  const h = await setup({ agents: agents.registry, workspace: true })
  try {
    const initial = await h.theater.state('session-main')
    const initialId = initial.activeProjectId
    const disk = await loadCanvas(h.dir)
    disk.projects[initialId].nodes = []
    disk.projects[initialId].edges = []
    disk.projects[initialId].executionSessionId = 'session-ui-other'
    await saveCanvas(h.dir, disk)
    const imported = await h.theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: 'Reused Shell',
      autoRun: false,
      nodes: [{ id: 'task', type: 'record', title: 'Task' }],
      edges: [],
    }, '', 'session-main')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.id, initialId)
    assert.equal(imported.projects.length, 1)
  } finally { await h.close() }
})
