import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { shouldReport } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { loadCanvas, saveCanvas } from '../src/workspace.js'

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(read, label, timeout = 5000) {
  const deadline = Date.now() + timeout
  let last = null
  while (Date.now() < deadline) {
    last = await read()
    if (last) return last
    await delay(20)
  }
  assert.fail(`${label}: ${JSON.stringify(last)}`)
}

function lead(id, cwd) {
  const session = { id, header: { id, cwd, agentPreset: 'theater' } }
  return {
    id,
    status: 'idle',
    followups: [],
    session,
    followup(message) { this.followups.push(message) },
    steer(message) { this.followups.push(message) },
  }
}

function theaterOn(cwd, extensions = createExtensions()) {
  const sessions = new Map()
  const agents = new Map()
  const ctx = { get(name) {
    if (name === 'sessions') return { get: (id) => sessions.get(id)?.session || null }
    if (name === 'agents') return agents
    return undefined
  } }
  const theater = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: 'test-key' }), extensions)
  function bind(id) {
    const agent = lead(id, cwd)
    sessions.set(id, agent)
    agents.set(id, agent)
    theater.rememberLead(agent)
    return agent
  }
  return { theater, sessions, agents, bind }
}

test('auto reports stay quiet while a running round still has work', () => {
  const running = { enabled: true, status: 'running' }
  const done = { status: 'done', review: '' }
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, running, true), false)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, running, false), true)
  assert.equal(shouldReport({ status: 'error', review: '', attempts: 1 }, { report: 'auto' }, false, 0, running, true), true)
  assert.equal(shouldReport({ status: 'done', review: 'needs-review' }, { report: 'auto' }, false, null, running, true), true)
  assert.equal(shouldReport(done, { report: 'always' }, false, null, running, true), true)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, { enabled: true, status: 'complete' }, true), true)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, { enabled: true, status: 'exhausted' }, true), true)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, { enabled: true, status: 'awaiting-acceptance' }, true), true)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, { enabled: true, status: 'paused' }, true), true)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, null, false), true)
  assert.equal(shouldReport(done, { report: 'auto' }, true, null, null, false), false)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, null, true), false)
  assert.equal(shouldReport(done, { report: 'auto' }, false, null, { enabled: false, status: 'idle' }, true), false)
  assert.equal(shouldReport({ status: 'error', review: '', attempts: 1 }, { report: 'auto' }, false, 0, { enabled: false, status: 'idle' }, true), true)
  assert.equal(shouldReport(done, { report: 'always' }, false, null, { enabled: false, status: 'idle' }, true), true)
})

test('pausing one project does not wake or silence another session', async () => {
  const calls = []
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-pause-scope-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const cwd = path.join(root, 'shared')
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({ id: 'pause-probe', group: 'text', executor: 'pause-probe', autoRun: true })
  const removeExec = extensions.registerNodeExecutor('pause-probe', ({ project }) => {
    calls.push(project.id)
    return { ok: true, body: 'ran' }
  })
  const host = theaterOn(cwd, extensions)
  const theater = host.theater
  try {
    for (const id of ['session-a', 'session-b']) {
      host.bind(id)
    }
    const aId = (await theater.createProject('A', 'session-a')).activeProjectId
    const bId = (await theater.createProject('B', 'session-b')).activeProjectId
    assert.notEqual(aId, bId)
    const held = await theater.setControls({ paused: true, projectId: aId }, 'session-a')
    assert.equal(held.paused, true)
    assert.equal((await theater.state('session-a')).settings.paused, false)
    assert.equal((await theater.state('session-a')).canvasPaused, false)
    const hidden = await theater.workflowStatus(aId, 'session-a')
    assert.equal(hidden.paused, true)
    assert.equal(hidden.canvasPaused, false)
    assert.equal(hidden.scheduler.paused, true)
    assert.equal(hidden.scheduler.canvasPaused, false)
    assert.equal((await theater.upsertNodes(aId, [{ id: 'probe-a', type: 'pause-probe' }], 'session-a')).ok, true)
    assert.equal((await theater.upsertNodes(bId, [{ id: 'probe-b', type: 'pause-probe' }], 'session-b')).ok, true)
    await waitFor(async () => calls.includes(bId), 'session B runs')
    await delay(200)
    assert.equal(calls.includes(aId), false)
    await theater.setControls({ paused: false }, 'session-b')
    await delay(200)
    assert.equal(calls.includes(aId), false)
    assert.equal((await theater.workflowStatus(aId, 'session-a')).paused, true)
    const released = await theater.setControls({ paused: false, projectId: aId }, 'session-a')
    assert.equal(released.paused, false)
    assert.equal(released.projectId, aId)
    assert.equal(released.projectPaused, false)
    assert.equal(released.canvasPaused, false)
    assert.deepEqual(Object.keys(released).sort(), ['autoRetry', 'canvasPaused', 'ok', 'paused', 'projectId', 'projectPaused', 'revision'])
    await waitFor(async () => calls.includes(aId), 'session A resumes')
  } finally {
    removeExec()
    removeType()
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('workflow resume clears the pause that was hiding a loop', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-pause-resume-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const cwd = path.join(root, 'shared')
  const host = theaterOn(cwd)
  try {
    host.bind('session-loop')
    await host.theater.setControls({ paused: true, autoRetry: 0 }, 'session-loop')
    const template = JSON.parse(await readFile(new URL('../templates/text-loop.orchestration.json', import.meta.url), 'utf8'))
    const imported = await host.theater.importOrchestration(template, '', 'session-loop')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const projectId = imported.project.id
    assert.equal(imported.paused, true)
    assert.equal(imported.canvasPaused, true)
    const held = await host.theater.workflowStatus(projectId, 'session-loop')
    assert.equal(held.paused, true)
    assert.equal(held.canvasPaused, true)
    assert.equal(held.scheduler.paused, true)
    assert.equal(held.scheduler.canvasPaused, true)
    assert.equal(held.nodes.find((node) => node.id === 'producer').status, 'idle')
    assert.equal((await host.theater.workflowControl(projectId, 'pause', {}, 'session-loop')).ok, true)
    const resumed = await host.theater.workflowControl(projectId, 'resume', {}, 'session-loop')
    assert.equal(resumed.ok, true, JSON.stringify(resumed))
    assert.equal(resumed.paused, false)
    assert.equal(resumed.canvasPaused, false)
    assert.equal(resumed.scheduler.paused, false)
    const done = await waitFor(async () => {
      const status = await host.theater.workflowStatus(projectId, 'session-loop')
      return status.workflow.status === 'complete' ? status : null
    }, 'resumed loop completes', 8000)
    assert.equal(done.paused, false)
    assert.equal(done.nodes.find((node) => node.id === 'producer').status, 'done')
  } finally {
    await host.theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('import reuses a pristine blank theater and honors autoRun false', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-pause-import-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const cwd = path.join(root, 'shared')
  const calls = []
  const extensions = createExtensions()
  const removeType = extensions.registerNodeType({ id: 'import-probe', group: 'text', executor: 'import-probe', autoRun: true })
  const removeExec = extensions.registerNodeExecutor('import-probe', () => {
    calls.push('ran')
    return { ok: true, body: 'ran' }
  })
  const host = theaterOn(cwd, extensions)
  try {
    host.bind('session-import')
    const blankId = (await host.theater.state('session-import')).activeProjectId
    const imported = await host.theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '导入',
      autoRun: false,
      nodes: [{ id: 'probe', type: 'import-probe' }],
      edges: [],
    }, '', 'session-import')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.id, blankId)
    assert.equal(imported.projects.length, 1)
    assert.equal(imported.project.autoRun, false)
    assert.equal(imported.project.paused, false)
    assert.equal(imported.project.scaffoldPaused, true)
    await delay(250)
    assert.deepEqual(calls, [])
  } finally {
    removeExec()
    removeType()
    await host.theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('unpausing one session keeps a legacy project from another session paused', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-pause-legacy-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const cwd = path.join(root, 'shared')
  let host = theaterOn(cwd)
  try {
    host.bind('session-a')
    host.bind('session-b')
    const aId = (await host.theater.createProject('Legacy', 'session-a')).activeProjectId
    const bId = (await host.theater.createProject('Current', 'session-b')).activeProjectId
    await host.theater.setControls({ paused: true }, 'session-a')
    await host.theater.dispose()
    const canvas = await loadCanvas(cwd)
    canvas.paused = true
    canvas.settings = canvas.settings || {}
    canvas.settings.paused = true
    delete canvas.projects[aId].paused
    canvas.projects[bId].paused = false
    canvas.projects[bId].executionSessionId = 'session-b'
    await saveCanvas(cwd, canvas)
    host = theaterOn(cwd)
    try {
      host.bind('session-a')
      host.bind('session-b')
      const released = await host.theater.setControls({ paused: false }, 'session-b')
      assert.equal(released.paused, false)
      const disk = await loadCanvas(cwd)
      assert.equal(disk.paused, false)
      assert.equal(disk.projects[aId].paused, true)
      assert.equal(disk.projects[bId].paused, false)
      const status = await host.theater.workflowStatus(aId, 'session-a')
      assert.equal(status.paused, true)
      assert.equal(status.canvasPaused, false)
      assert.equal(status.scheduler.paused, true)
    } finally {
      await host.theater.dispose()
    }
  } finally {
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

test('workflowControl start returns async yield guidance and compileGraphdown reuses pristine English blank project', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-start-reuse-'))
  const cwd = path.join(root, 'workspace')
  await mkdir(cwd, { recursive: true })
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const host = theaterOn(cwd)
  try {
    host.bind('session-start')
    const created = await host.theater.createProject('Untitled theater', 'session-start')
    const blankId = created.activeProjectId
    const gd = [
      '---',
      'canvas: Start Reuse Check',
      'auto_run: false',
      '---',
      '## graph',
      'brief:record "Brief"',
      'brief -> worker:writer "Worker" => out:record "Out"',
      '## @brief',
      'Hello.',
      '## @worker',
      'Write out.',
    ].join('\n')
    const imported = await host.theater.compileGraphdown(gd, '', false, 'session-start')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.id, blankId)
    assert.equal(imported.projects.length, created.projects.length)
    assert.equal(imported.project.execution.status, 'ready')
    const started = await host.theater.workflowControl(imported.project.id, 'start', {}, 'session-start')
    assert.equal(started.ok, true, JSON.stringify(started))
    assert.equal(started.started, true)
    assert.match(started.hint, /Yield your turn now/i)
  } finally {
    await host.theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
