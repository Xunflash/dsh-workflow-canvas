import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

async function observe(theater, projectId, predicate) {
  const deadline = Date.now() + 20000
  let status
  while (Date.now() < deadline) {
    status = await theater.workflowStatus(projectId, 'loop-lead')
    assert.equal(status.ok, true, JSON.stringify(status))
    if (predicate(status)) return status
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  assert.fail('Loop did not reach the expected state: ' + JSON.stringify(status))
}

test('a JSON text loop runs automatically, retries within its round, resumes after reopen, and round-trips', { timeout: 60000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-graph-loop-'))
  const previousProfile = process.env.DSH_PROFILE_DIR
  const previousFetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const forbidden = []
  globalThis.fetch = async () => { forbidden.push('network'); throw new Error('Network prohibited') }
  const session = { id: 'loop-lead', header: { cwd: root, agentPreset: 'theater' } }
  const sessions = new Map([[session.id, session]])
  const ctx = { get(name) {
    if (name === 'sessions') return sessions
    if (name === 'agents') return { create() { forbidden.push('agent'); throw new Error('Host agent prohibited') } }
    if (name === 'llm') return { async *stream() { forbidden.push('model'); throw new Error('Model prohibited') } }
    return undefined
  } }
  const extensions = createExtensions()
  const lookup = extensions.nodeExecutor.bind(extensions)
  const calls = []
  let failed = false
  let empty = false
  extensions.nodeExecutor = (type, project) => {
    const execute = lookup(type, project)
    if (type !== 'loop-text' || !execute) return execute
    return async (input) => {
      const { project, node } = input
      const round = project.workflow.round
      calls.push({ projectId: project.id, nodeId: node.id, round, at: Date.now() })
      if (node.id === 'consumer') {
        const source = project.nodes.find((item) => item.id === 'producer')
        assert.equal(source.status, 'done')
        assert.equal(source.body, 'Prepared: Reusable input')
        assert.equal(calls.at(-2).nodeId, 'producer')
        assert.equal(calls.at(-2).round, round)
      }
      if (node.id === 'producer' && round === 2 && !failed) {
        failed = true
        throw new Error('injected-loop-fault')
      }
      if (node.id === 'producer' && round === 2 && !empty) {
        empty = true
        assert.equal(node.body, 'Prepared: Reusable input')
        return { ok: true, body: '  ', data: { constructor: 'discarded', text: '', nested: [null, { value: ' ' }] } }
      }
      return execute(input)
    }
  }
  let theater
  const open = () => {
    const instance = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: '' }), extensions)
    instance.rememberLead({ session })
    return instance
  }
  try {
    theater = open()
    await theater.updateSettings({ runMode: 'manual', skillMode: 'preset', skillAssignments: {} }, session.id)
    await theater.setControls({ paused: true, autoRetry: 0 }, session.id)
    const template = JSON.parse(await readFile(new URL('../templates/text-loop.orchestration.json', import.meta.url), 'utf8'))
    const imported = await theater.importOrchestration(template, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const projectId = imported.project.id
    assert.equal((await theater.workflowStatus(projectId, session.id)).workflow.round, 1)
    assert.deepEqual(calls, [])
    await theater.setControls({ paused: false }, session.id)
    const fault = await observe(theater, projectId, (status) => status.nodes.some((node) => node.error === 'injected-loop-fault'))
    assert.equal(fault.execution.capabilityId, 'graph-loop')
    assert.equal(fault.execution.retryLimit, null)
    assert.equal(fault.execution.controls.some((control) => control.action === 'start'), false)
    assert.equal(fault.workflow.round, 2)
    const producer = fault.nodes.find((node) => node.id === 'producer')
    assert.ok(Date.parse(producer.resumeAt) > Date.now())
    assert.equal(fault.nodes.find((node) => node.id === 'consumer').status, 'idle')
    assert.deepEqual(calls.map(({ nodeId, round }) => [nodeId, round]), [['producer', 1], ['consumer', 1], ['producer', 2]])
    assert.equal((await theater.workflowControl(projectId, 'pause', {}, session.id)).ok, true)
    await theater.dispose()
    theater = open()
    const restored = await theater.workflowStatus(projectId, session.id)
    assert.equal(restored.workflow.status, 'paused')
    assert.equal(restored.workflow.round, 2)
    assert.equal(restored.workflow.executionId, fault.workflow.executionId)
    assert.equal(restored.nodes.find((node) => node.id === 'producer').resumeAt, producer.resumeAt)
    assert.equal(calls.length, 3)
    assert.equal((await theater.workflowControl(projectId, 'resume', {}, session.id)).ok, true)
    const emptyOutput = await observe(theater, projectId, (status) => status.nodes.some((node) => node.error === 'empty-output'))
    assert.equal(emptyOutput.workflow.round, 2)
    assert.equal(emptyOutput.nodes.find((node) => node.id === 'consumer').status, 'idle')
    const emptyProducer = emptyOutput.nodes.find((node) => node.id === 'producer')
    assert.equal(emptyProducer.attempts, 2)
    const done = await observe(theater, projectId, (status) => status.workflow.status === 'complete')
    assert.equal(done.workflow.round, 3)
    assert.ok(calls[3].at >= Date.parse(producer.resumeAt))
    assert.ok(calls[4].at >= Date.parse(emptyProducer.resumeAt))
    assert.deepEqual(calls.map(({ nodeId, round }) => [nodeId, round]), [
      ['producer', 1], ['consumer', 1], ['producer', 2], ['producer', 2], ['producer', 2], ['consumer', 2], ['producer', 3], ['consumer', 3],
    ])
    const exported = await theater.exportOrchestration(projectId, '', session.id)
    assert.equal(exported.ok, true)
    assert.deepEqual(exported.orchestration.workflow, template.workflow)
    const reimported = await theater.importOrchestration(exported.orchestration, '', session.id)
    assert.equal(reimported.ok, true, JSON.stringify(reimported))
    const replay = await observe(theater, reimported.project.id, (status) => status.workflow.status === 'complete')
    assert.equal(replay.workflow.round, 3)
    assert.notEqual(replay.workflow.executionId, done.workflow.executionId)
    assert.deepEqual(calls.slice(8).map(({ nodeId, round }) => [nodeId, round]), [
      ['producer', 1], ['consumer', 1], ['producer', 2], ['consumer', 2], ['producer', 3], ['consumer', 3],
    ])
    assert.deepEqual((await theater.exportOrchestration(reimported.project.id, '', session.id)).orchestration, exported.orchestration)
    extensions.registerWorkflowTemplate({ id: 'text-loop-test', capabilityId: 'graph-loop' }, () => ({
      ...structuredClone(template),
      workflow: { ...template.workflow, executionId: 'old-template-run', status: 'complete', round: 3 },
    }))
    const constructed = await theater.instantiateTemplate('text-loop-test', {}, session.id)
    assert.equal(constructed.ok, true, JSON.stringify(constructed))
    const constructedDone = await observe(theater, constructed.project.id, (status) => status.workflow.status === 'complete')
    assert.notEqual(constructedDone.workflow.executionId, 'old-template-run')
    assert.deepEqual(calls.slice(14).map(({ nodeId, round }) => [nodeId, round]), [
      ['producer', 1], ['consumer', 1], ['producer', 2], ['consumer', 2], ['producer', 3], ['consumer', 3],
    ])
    assert.deepEqual(forbidden, [])
  } finally {
    await theater?.dispose()
    globalThis.fetch = previousFetch
    if (previousProfile == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfile
    await rm(root, { recursive: true, force: true })
  }
})
