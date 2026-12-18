import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { loadCanvas, saveCanvas } from '../src/workspace.js'

async function observe(theater, projectId, sessionId, predicate, timeout = 10000) {
  const deadline = Date.now() + timeout
  let status
  while (Date.now() < deadline) {
    status = await theater.workflowStatus(projectId, sessionId)
    if (predicate(status)) return status
    await delay(20)
  }
  throw new Error('Scheduler observation timed out: ' + JSON.stringify(status))
}

async function fixture(run, graphLoop = false) {
  const root = await mkdtemp(path.join(tmpdir(), 'scheduler-reentry-'))
  const previous = process.env.DSH_PROFILE_DIR
  const fetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  globalThis.fetch = async () => { throw new Error('No network permitted') }
  const session = { id: 'session-reentry', header: { cwd: root, agentPreset: 'theater' } }
  const ctx = { get: (name) => name === 'sessions' ? new Map([[session.id, session]]) : undefined }
  const extensions = createExtensions()
  const passes = []
  const off = extensions.registerWorkflowCapability({ id: 'reentry-probe', title: 'Reentry probe' }, {
    status: (project) => ({ status: project.capabilityState?.reentry || 'idle', controls: [] }),
    control: async () => ({ ok: true }),
    allowed: () => false,
    policy: () => ({ managed: true, quiet: true, concurrency: 0 }),
    advance(project) {
      passes.push(Date.now())
      if (passes.length <= 2) throw new Error('scheduler-fault-' + passes.length)
      project.capabilityState = { reentry: 'recovered' }
      return { changed: true }
    },
  })
  let theater
  const open = () => {
    theater = createTheater(ctx, createStore(), extensions)
    if (graphLoop) {
      const provider = extensions.workflowCapability('graph-loop')
      const advance = provider.advance
      provider.advance = (...args) => {
        passes.push(Date.now())
        if (passes.length <= 2) throw new Error('scheduler-fault-' + passes.length)
        return advance(...args)
      }
    }
    theater.rememberLead({ session })
    return theater
  }
  try {
    open()
    await run({ theater, open, passes, root, sessionId: session.id, async importGraph() {
      const template = graphLoop ? JSON.parse(await readFile(new URL('../templates/text-loop.orchestration.json', import.meta.url), 'utf8'))
        : { kind: 'theater-orchestration', version: 1, title: 'Reentry', workflowBinding: { capabilityId: 'reentry-probe' }, nodes: [{ id: 'brief', type: 'record', body: 'Static input' }], edges: [] }
      const result = await theater.importOrchestration(template, '', session.id)
      assert.equal(result.ok, true, JSON.stringify(result))
      return result.project.id
    } })
  } finally {
    await theater?.dispose()
    off()
    globalThis.fetch = fetch
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
}

test('repeated scheduler exceptions persist backoff across restart and recover without state polling', { timeout: 16000 }, async () => fixture(async ({ theater, open, passes, sessionId, importGraph }) => {
  const id = await importGraph()
  const failed = await observe(theater, id, sessionId, (status) => status.scheduler.error === 'scheduler-fault-1')
  assert.equal(failed.scheduler.retry.attempts, 1)
  assert.ok(Date.parse(failed.scheduler.retry.resumeAt) > Date.now())
  await theater.dispose()
  theater = open()
  const second = await observe(theater, id, sessionId, (status) => status.scheduler.error === 'scheduler-fault-2')
  assert.equal(second.scheduler.retry.attempts, 2)
  assert.ok(passes[1] >= Date.parse(failed.scheduler.retry.resumeAt))
  const recovered = await observe(theater, id, sessionId, (status) => status.execution.status === 'recovered' && !status.scheduler.error)
  assert.equal(passes.length, 3)
  assert.ok(passes[2] >= Date.parse(second.scheduler.retry.resumeAt))
  assert.deepEqual(recovered.diagnostics.filter((item) => item.kind === 'scheduler').map((item) => item.status), ['resolved', 'resolved'])
  assert.equal(recovered.events.filter((event) => event.kind === 'scheduler.recovered').length, 1)
  await delay(250)
  assert.equal(passes.length, 3)
}))

test('explicit numeric cap is visible and null control migration resumes stopped recovery', { timeout: 13000 }, async () => fixture(async ({ theater, passes, sessionId, importGraph }) => {
  const controls = await theater.setControls({ autoRetry: 1 }, sessionId)
  assert.equal(controls.autoRetry, 1)
  const id = await importGraph()
  await observe(theater, id, sessionId, (status) => status.scheduler.error === 'scheduler-fault-2')
  await delay(4200)
  assert.equal(passes.length, 2)
  const migrated = await theater.setControls({ autoRetry: null }, sessionId)
  assert.equal(migrated.autoRetry, null)
  await observe(theater, id, sessionId, (status) => status.execution.status === 'recovered')
  assert.equal(passes.length, 3)
}))

test('global pause skips provider advancement and cancels deferred retry until resumed', { timeout: 15000 }, async () => fixture(async ({ theater, passes, sessionId, importGraph }) => {
  await theater.setControls({ paused: true }, sessionId)
  const id = await importGraph()
  await delay(100)
  assert.equal(passes.length, 0)
  await theater.setControls({ paused: false }, sessionId)
  await observe(theater, id, sessionId, (status) => status.scheduler.error === 'scheduler-fault-1')
  await theater.setControls({ paused: true }, sessionId)
  await delay(2200)
  assert.equal(passes.length, 1)
  await theater.setControls({ paused: false }, sessionId)
  await observe(theater, id, sessionId, (status) => status.execution.status === 'recovered')
  assert.equal(passes.length, 3)
}))

test('a restored graph loop clears its draft and retries scheduler faults despite a legacy zero retry cap', { timeout: 20000 }, async () => fixture(async ({ theater, open, passes, root, sessionId, importGraph }) => {
  await theater.updateSettings({ runMode: 'manual' }, sessionId)
  await theater.setControls({ paused: true, autoRetry: 0 }, sessionId)
  const id = await importGraph()
  await theater.dispose()
  const saved = await loadCanvas(root)
  saved.paused = false
  saved.projects[id].templateDraft = true
  saved.projects[id].autoRun = false
  await saveCanvas(root, saved)
  theater = open()
  const first = await observe(theater, id, sessionId, (status) => status.scheduler.error === 'scheduler-fault-1')
  assert.equal(first.execution.retryLimit, null)
  assert.equal(first.execution.controls.some((control) => control.action === 'start'), false)
  const second = await observe(theater, id, sessionId, (status) => status.scheduler.error === 'scheduler-fault-2')
  assert.ok(passes[1] >= Date.parse(first.scheduler.retry.resumeAt))
  const complete = await observe(theater, id, sessionId, (status) => status.workflow.status === 'complete')
  assert.ok(passes[2] >= Date.parse(second.scheduler.retry.resumeAt))
  assert.equal(complete.workflow.round, 3)
  assert.equal(complete.scheduler.error, '')
  assert.deepEqual(complete.diagnostics.filter((item) => item.kind === 'scheduler').map((item) => item.status), ['resolved', 'resolved'])
}, true))
