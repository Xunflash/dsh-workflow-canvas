import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, nodeInputHash, normalizeProject } from '../src/logic.js'
import { getNodeType, getNodeTypeReference, listNodeTypes, resolveNodeType } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { exportOrchestration } from '../src/workflow/orchestration.js'
import { loadCanvas, saveCanvas } from '../src/workspace.js'

const file = fileURLToPath(import.meta.url)
const repo = path.resolve(path.dirname(file), '..')
const projectId = 'reference-restart-project'
const sessionId = 'reference-restart-lead'
const missingPlugin = process.env.PORTABLE_REFERENCE_SCENARIO === 'missing'
const typeId = missingPlugin ? 'host-only' : 'restart-host-source'
const consumerType = 'restart-portable-result'
const originalExecutor = 'restart-original-engine'
const upgradedExecutor = 'restart-upgraded-engine'
const originalBody = 'Saved original output'
const repairedBody = 'Rerun from the original handler'
const portable = {
  id: consumerType, group: 'text', autoRun: true,
  behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path: ['body'] }, template: 'Receipt: {{text}}', outputs: { body: 'result', output: { receipt: 'result' } } },
}

async function settled(theater, predicate) {
  const deadline = Date.now() + 8000
  let state
  while (Date.now() < deadline) {
    state = await theater.state(sessionId)
    assert.equal(state.project.id, projectId)
    if (predicate(state) && state.scheduler.status === 'idle' && state.scheduler.activeJobs === 0) return state
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('Reference restart did not settle: ' + JSON.stringify({ scheduler: state?.scheduler, errors: state?.project?.nodeTypeErrors, nodes: state?.project?.nodes.map(({ id, status, error, body }) => ({ id, status, error, body })) }))
}

async function phase(mode, root) {
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const forbidden = []
  globalThis.fetch = async () => { forbidden.push('network'); throw new Error('Network forbidden in reference restart fixture') }
  const extensions = createExtensions()
  const calls = { original: 0, upgraded: 0 }
  const trace = []
  const blockedError = missingPlugin ? 'installed-node-type-unavailable' : 'registered-node-type'
  if (!missingPlugin || mode !== 'upgrade') {
    extensions.registerNodeType(missingPlugin
      ? { id: typeId, group: 'text', autoRun: true }
      : { id: typeId, group: 'config', labelKey: 'Installed source', executable: true, autoRun: true, executor: mode === 'upgrade' ? upgradedExecutor : originalExecutor })
    extensions.registerNodeExecutor(missingPlugin ? typeId : originalExecutor, () => {
      calls.original += 1
      trace.push('source')
      return { ok: true, body: repairedBody, data: { value: repairedBody } }
    })
    if (!missingPlugin) extensions.registerNodeExecutor(upgradedExecutor, () => {
      calls.upgraded += 1
      return { ok: true, body: 'WRONG EXECUTOR', data: { value: 'WRONG EXECUTOR' } }
    })
  }
  const lookup = extensions.nodeExecutor.bind(extensions)
  extensions.nodeExecutor = (type, project) => {
    const execute = lookup(type, project)
    if (type !== consumerType || !execute) return execute
    return async (input) => {
      trace.push(input.node.id)
      if (input.node.id === 'consumer') {
        const source = input.project.nodes.find((node) => node.id === 'source')
        assert.equal(source.status, 'done')
        assert.equal(source.body, repairedBody)
        assert.equal(calls.original, 1)
      }
      return execute(input)
    }
  }
  const storedFile = path.join(root, '.ai-theater', 'canvas.json')
  if (mode === 'seed') {
    const descriptor = exportOrchestration({ nodes: [{ id: 'source', type: typeId }], edges: [] }).nodeTypes[0]
    assert.deepEqual(descriptor, getNodeTypeReference(typeId))
    assert.deepEqual(descriptor.reference, { kind: 'installed', version: 1 })
    const project = normalizeProject({
      id: projectId, autoRun: true, executionSessionId: sessionId, nodeTypes: [descriptor, portable],
      nodes: [
        { id: 'source', type: typeId, status: 'done', body: originalBody, output: { value: originalBody }, attempts: 1 },
        { id: 'consumer', type: consumerType },
        { id: 'sentinel-input', type: 'record', body: 'Independent input', status: 'done', frozen: true },
        { id: 'sentinel', type: consumerType },
      ],
      edges: [{ from: 'source', to: 'consumer', role: 'source' }, { from: 'sentinel-input', to: 'sentinel', role: 'source' }],
    }, extensions.describe().executors)
    assert.deepEqual(project.nodeTypeErrors || [], [])
    const source = project.nodes.find((node) => node.id === 'source')
    source.inputHash = nodeInputHash(project, source).hash
    assert.equal(source.status, 'done')
    assert.equal(source.inputHash.length, 64)
    await saveCanvas(root, { activeProjectId: projectId, activeProjectBySession: { [sessionId]: projectId }, runMode: 'auto', paused: false, skillMode: 'free', projects: { [projectId]: project } })
    assert.deepEqual(calls, { original: 0, upgraded: 0 })
    return { pid: process.pid, descriptor, inputHash: source.inputHash }
  }

  const persisted = JSON.parse(await readFile(storedFile, 'utf8')).projects[projectId]
  const descriptor = persisted.nodeTypes.find((item) => item.id === typeId)
  assert.equal(descriptor.executor, missingPlugin ? 'text' : originalExecutor)
  assert.deepEqual(descriptor.reference, { kind: 'installed', version: 1 })
  const savedSource = persisted.nodes.find((node) => node.id === 'source')
  assert.equal(savedSource.body, originalBody)
  assert.deepEqual(savedSource.output, { value: originalBody })
  const restored = (await loadCanvas(root)).projects[projectId]
  if (mode === 'upgrade') {
    if (missingPlugin) {
      assert.equal(getNodeType(typeId), undefined)
      assert.deepEqual(extensions.describe().executors, [])
    }
    assert.equal(savedSource.status, 'done')
    assert.equal(savedSource.inputHash, nodeInputHash(persisted, savedSource).hash)
    assert.equal(resolveNodeType(typeId, restored), undefined)
    assert.equal(extensions.nodeExecutor(typeId, restored), null)
    assert.deepEqual(autoReadyIds(restored), ['sentinel'])
  } else {
    assert.equal(savedSource.status, 'error')
    assert.equal(savedSource.error, 'unknown-node-type')
    const source = restored.nodes.find((node) => node.id === 'source')
    assert.equal(source.status, 'idle')
    assert.equal(source.error, '')
    assert.equal(source.inputHash, '')
    assert.equal(source.attempts, 0)
    assert.deepEqual(autoReadyIds(restored), ['source'])
  }
  const session = { id: sessionId, header: { cwd: root, agentPreset: 'theater' } }
  const ctx = { get(name) {
    if (name === 'sessions') return new Map([[sessionId, session]])
    if (name === 'llm') return { async *stream() { forbidden.push('model'); throw new Error('Model forbidden in reference restart fixture') } }
    if (name === 'agents') return { create() { forbidden.push('agent'); throw new Error('Host agent forbidden in reference restart fixture') } }
    return undefined
  } }
  const theater = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: '' }), extensions)
  theater.rememberLead({ session })
  try {
    const state = await settled(theater, (value) => value.project.nodes.find((node) => node.id === (mode === 'upgrade' ? 'sentinel' : 'consumer')).status === 'done')
    assert.equal(state.settings.paused, false)
    assert.equal(state.project.autoRun, true)
    assert.deepEqual(state.project.nodeTypes.find((item) => item.id === typeId), descriptor)
    const source = state.project.nodes.find((node) => node.id === 'source')
    const consumer = state.project.nodes.find((node) => node.id === 'consumer')
    const exported = await theater.exportOrchestration(projectId, '', sessionId)
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.deepEqual(exported.orchestration.nodeTypes.find((item) => item.id === typeId), descriptor)
    if (mode === 'upgrade') {
      assert.equal(source.status, 'error')
      assert.equal(source.error, 'unknown-node-type')
      assert.equal(source.body, originalBody)
      assert.equal(consumer.status, 'idle')
      assert.equal(consumer.body, '')
      assert.equal(state.project.nodeTypeErrors.find((error) => error.id === typeId).error, blockedError)
      assert.ok(state.project.diagnostics.some((item) => item.kind === 'node-type' && item.nodeId === 'source' && item.status !== 'resolved' && item.message.includes(blockedError)))
      assert.equal(state.nodeTypes.some((item) => item.id === typeId), false)
      assert.deepEqual(calls, { original: 0, upgraded: 0 })
      assert.deepEqual(trace, ['sentinel'])
      const unchanged = await readFile(storedFile, 'utf8')
      const registry = listNodeTypes()
      const fresh = { ...structuredClone(portable), id: 'restart-unregistered' }
      for (const document of [
        { ...exported.orchestration, nodeTypes: [fresh, ...exported.orchestration.nodeTypes] },
        { kind: 'theater-orchestration', version: 1, nodeTypes: [descriptor], nodes: [{ id: 'source', type: typeId }], edges: [] },
      ]) {
        const rejected = await theater.importOrchestration(document, '', sessionId)
        assert.equal(rejected.ok, false)
        assert.equal(rejected.error, blockedError)
        assert.equal(getNodeType(fresh.id), undefined)
        assert.deepEqual(listNodeTypes(), registry)
        assert.equal(await readFile(storedFile, 'utf8'), unchanged)
      }
      assert.equal((await theater.state(sessionId)).project.id, projectId)
    } else {
      assert.deepEqual(state.project.nodeTypeErrors || [], [])
      assert.equal(source.status, 'done')
      assert.equal(source.error, '')
      assert.equal(source.body, repairedBody)
      assert.deepEqual(source.output, { value: repairedBody })
      assert.equal(consumer.body, 'Receipt: ' + repairedBody)
      assert.deepEqual(consumer.output, { receipt: consumer.body })
      assert.deepEqual(calls, { original: 1, upgraded: 0 })
      assert.deepEqual(trace, ['source', 'consumer'])
      assert.ok(state.project.diagnostics.some((item) => item.kind === 'node-type' && item.nodeId === 'source' && item.status === 'resolved'))
    }
    assert.deepEqual(forbidden, [])
    const saved = JSON.parse(await readFile(storedFile, 'utf8')).projects[projectId]
    assert.deepEqual(saved.nodeTypes.find((item) => item.id === typeId), descriptor)
    assert.equal(saved.nodes.find((node) => node.id === 'source').status, source.status)
    return { pid: process.pid, descriptor, calls, trace, sourceStatus: source.status, consumerStatus: consumer.status }
  } finally { await theater.dispose() }
}

async function runProcess(mode, root, scenario = 'upgrade') {
  const child = spawn(process.execPath, [file], { cwd: repo, env: { ...process.env, PORTABLE_REFERENCE_PHASE: mode, PORTABLE_REFERENCE_ROOT: root, PORTABLE_REFERENCE_SCENARIO: scenario }, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 15000)
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
    assert.equal(code, 0, stdout + '\n' + stderr)
    return JSON.parse(stdout.trim())
  } finally { clearTimeout(timer); child.kill() }
}

if (process.env.PORTABLE_REFERENCE_PHASE) {
  process.stdout.write(JSON.stringify(await phase(process.env.PORTABLE_REFERENCE_PHASE, process.env.PORTABLE_REFERENCE_ROOT)))
} else {
  test('a completed installed reference survives an incompatible process upgrade and reruns before its consumer after repair', { timeout: 50000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-reference-restart-'))
    try {
      const seed = await runProcess('seed', root)
      const upgraded = await runProcess('upgrade', root)
      const repaired = await runProcess('repair', root)
      assert.equal(new Set([seed.pid, upgraded.pid, repaired.pid]).size, 3)
      assert.deepEqual(upgraded.descriptor, seed.descriptor)
      assert.deepEqual(repaired.descriptor, seed.descriptor)
      assert.equal(upgraded.sourceStatus, 'error')
      assert.equal(upgraded.consumerStatus, 'idle')
      assert.equal(repaired.sourceStatus, 'done')
      assert.equal(repaired.consumerStatus, 'done')
      assert.deepEqual(upgraded.calls, { original: 0, upgraded: 0 })
      assert.deepEqual(repaired.calls, { original: 1, upgraded: 0 })
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('an installed text reference stays blocked in a fresh process without its plugin and resumes only after restoration', { timeout: 50000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-reference-missing-'))
    try {
      const seed = await runProcess('seed', root, 'missing')
      const missing = await runProcess('upgrade', root, 'missing')
      const repaired = await runProcess('repair', root, 'missing')
      assert.equal(new Set([seed.pid, missing.pid, repaired.pid]).size, 3)
      assert.deepEqual(seed.descriptor.reference, { kind: 'installed', version: 1 })
      assert.equal(seed.descriptor.id, 'host-only')
      assert.equal(seed.descriptor.executor, 'text')
      assert.deepEqual(missing.descriptor, seed.descriptor)
      assert.deepEqual(repaired.descriptor, seed.descriptor)
      assert.equal(missing.sourceStatus, 'error')
      assert.equal(missing.consumerStatus, 'idle')
      assert.equal(repaired.sourceStatus, 'done')
      assert.equal(repaired.consumerStatus, 'done')
      assert.deepEqual(missing.calls, { original: 0, upgraded: 0 })
      assert.deepEqual(repaired.calls, { original: 1, upgraded: 0 })
    } finally { await rm(root, { recursive: true, force: true }) }
  })
}
