import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const type = 'verification-text'
const seed = 'finite service smoke'
const produced = seed + '|produced'
const consumed = produced + '|consumed'

function orchestration() {
  return {
    kind: 'theater-orchestration', version: 1, title: 'Isolated canvas SERVICE smoke',
    nodeTypes: [{ id: type, group: 'text', executor: type, autoRun: true }],
    nodes: [{ id: 'brief', type: 'record', body: seed }, { id: 'producer', type, data: { operation: 'produce' } }, { id: 'consumer', type, data: { operation: 'consume' } }],
    edges: [{ id: 'brief-producer', from: 'brief', to: 'producer', role: 'source' }, { id: 'producer-consumer', from: 'producer', to: 'consumer', role: 'source' }],
  }
}

async function observe(theater, sessionId, projectId, predicate) {
  const deadline = Date.now() + 40000
  let status
  while (Date.now() < deadline) {
    status = await theater.workflowStatus(projectId, sessionId)
    assert.equal(status.ok, true, JSON.stringify(status))
    if (predicate(status)) return status
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error('Service smoke did not reach the expected state: ' + JSON.stringify(status))
}

export async function canvasServiceSmoke() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-formal-service-'))
  const previousProfile = process.env.DSH_PROFILE_DIR
  const previousFetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  let networkCalls = 0
  globalThis.fetch = async () => { networkCalls += 1; throw new Error('Network prohibited in canvas SERVICE smoke') }
  const session = { id: 'session-verification', header: { cwd: root, agentPreset: 'theater' } }
  const sessions = new Map([[session.id, session]])
  const ctx = { get(name) { return name === 'sessions' ? sessions : undefined } }
  const calls = []
  let firstProjectId = ''
  let failedOnce = false
  let theater
  const extensions = createExtensions()
  const removeExecutor = extensions.registerNodeExecutor(type, ({ project, node }) => {
    const incoming = project.edges.filter((edge) => edge.role === 'source' && edge.to === node.id)
    assert.equal(incoming.length, 1)
    const source = project.nodes.find((item) => item.id === incoming[0].from)
    calls.push({ projectId: project.id, nodeId: node.id, sourceStatus: source.status, sourceBody: source.body, at: Date.now() })
    if (node.data.operation === 'produce') {
      assert.equal(source.body, seed)
      if (!failedOnce) { failedOnce = true; throw new Error('injected-recoverable-text-fault') }
      return { ok: true, body: produced }
    }
    assert.equal(source.status, 'done', 'Consumer ran before its producer completed')
    assert.equal(source.body, produced)
    return { ok: true, body: consumed }
  })
  const open = () => {
    const instance = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: '' }), extensions)
    instance.rememberLead({ session })
    return instance
  }
  try {
    theater = open()
    await theater.updateSettings({ runMode: 'auto', skillMode: 'preset', skillAssignments: {} }, session.id)
    const imported = await theater.importOrchestration(orchestration(), '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    firstProjectId = imported.project.id
    assert.equal(imported.settings.autoRetry, null)
    const failed = await observe(
      theater,
      session.id,
      firstProjectId,
      (status) => status.nodes.find((node) => node.id === 'producer')?.status === 'error'
        && status.diagnostics.some((item) => item.message === 'injected-recoverable-text-fault'),
    )
    const waiting = failed.nodes.find((node) => node.id === 'producer')
    assert.equal(waiting.attempts, 1)
    assert.ok(Date.parse(waiting.resumeAt) > calls[0].at, JSON.stringify(waiting))
    assert.equal(failed.nodes.find((node) => node.id === 'consumer').status, 'idle')
    assert.deepEqual(calls.map((call) => call.nodeId), ['producer'])
    const diagnostic = failed.diagnostics.find((item) => item.message === 'injected-recoverable-text-fault')
    assert.ok(diagnostic, JSON.stringify(failed))
    await theater.dispose()
    theater = open()
    const restored = await theater.workflowStatus(firstProjectId, session.id)
    const restoredProducer = restored.nodes.find((node) => node.id === 'producer')
    assert.ok(
      restoredProducer.resumeAt === waiting.resumeAt || restoredProducer.status === 'generating' || restoredProducer.status === 'done',
      JSON.stringify(restoredProducer),
    )
    const first = await observe(theater, session.id, firstProjectId, (status) => status.nodes.filter((node) => node.type === type).every((node) => node.status === 'done'))
    assert.ok(calls[1].at >= Date.parse(waiting.resumeAt), 'Reopen bypassed persisted backoff')
    assert.equal(first.diagnostics.find((item) => item.id === diagnostic.id)?.status, 'resolved')
    const exported = await theater.exportOrchestration(firstProjectId, '', session.id)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.equal(exported.orchestration.nodes.find((node) => node.id === 'consumer').body, consumed)
    const reimported = await theater.importOrchestration(exported.orchestration, '', session.id)
    assert.equal(reimported.ok, true, JSON.stringify(reimported))
    assert.notEqual(reimported.project.id, firstProjectId)
    await observe(theater, session.id, reimported.project.id, (status) => status.nodes.filter((node) => node.type === type).every((node) => node.status === 'done'))
    const roundTrip = await theater.exportOrchestration(reimported.project.id, '', session.id)
    assert.equal(roundTrip.ok, true)
    assert.deepEqual(roundTrip.orchestration, exported.orchestration)
    assert.deepEqual(calls.filter((call) => call.projectId === firstProjectId).map((call) => call.nodeId), ['producer', 'producer', 'consumer'])
    assert.deepEqual(calls.filter((call) => call.projectId !== firstProjectId).map((call) => call.nodeId), ['producer', 'consumer'])
    assert.equal(networkCalls, 0)
    return { status: 'PASS', kind: 'real canvas SERVICE smoke', imports: 2, restarts: 1, injectedRecoverableFaults: 1, persistedBackoffHonored: true, automaticExecutions: calls.length, dependentConsumptions: 2, exactExportRoundTrip: true, networkCalls, childAgentsCreated: 0, evidence: calls.map(({ projectId, at, ...call }) => ({ run: projectId === firstProjectId ? 1 : 2, ...call })), limitations: ['Registered deterministic text executor and passive root session metadata', 'No real DSH child-agent execution', 'No UI or media acceptance', 'Workflow-status observation does not invoke state() or generate()'] }
  } finally {
    try { await theater?.dispose() }
    finally {
      removeExecutor()
      globalThis.fetch = previousFetch
      if (previousProfile == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previousProfile
      await rm(root, { recursive: true, force: true })
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let report
  try {
    report = await canvasServiceSmoke()
  } catch (error) {
    report = { status: 'FAIL', kind: 'real canvas SERVICE smoke', error: String(error?.stack || error).slice(0, 4000) }
  }
  console.log(JSON.stringify(report))
  process.exitCode = report.status === 'PASS' ? 0 : 1
}
