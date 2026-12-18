import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { attemptsStillOpen } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const REPO = fileURLToPath(new URL('..', import.meta.url))
const SUITE = path.join(REPO, 'test')
const RESULT = '项目内这一次通过'
const LOCAL_TEST = 'project-local.test.js'
const MARKER_NAME = 'ran.marker'
const LOCAL_SOURCE = [
  "const assert = require('node:assert/strict')",
  "const fs = require('node:fs')",
  "const path = require('node:path')",
  "const test = require('node:test')",
  "const marker = path.join(__dirname, 'ran.marker')",
  "test('one project-local failure then pass', () => {",
  '  const cwd = process.cwd()',
  '  if (!fs.existsSync(marker)) {',
  '    fs.writeFileSync(marker, cwd)',
  "    assert.fail('first project-local failure')",
  '  }',
  "  assert.equal(fs.readFileSync(marker, 'utf8'), cwd)",
  '})',
  '',
].join('\n')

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
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-project-check-retry-'))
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

function orchestration() {
  return {
    kind: 'theater-orchestration',
    version: 1,
    title: '项目内测试重试',
    nodes: [
      { id: 'producer', type: 'agent', title: '测试', role: 'runner', checks: ['node --test'], body: '只跑列出的 node --test。失败不要写下游。', x: 40, y: 80 },
      { id: 'producer-out', type: 'record', title: '测试结果', body: '', x: 420, y: 80 },
      { id: 'dependent', type: 'agent', title: '下游', role: 'writer', body: '等测试结束后再写。', x: 800, y: 80 },
      { id: 'dependent-out', type: 'record', title: '下游记录', body: '', x: 1180, y: 80 },
    ],
    edges: [
      { id: 'producer-out-edge', from: 'producer', to: 'producer-out', role: 'target', priority: 1, loopLimit: 1 },
      { id: 'producer-dependent', from: 'producer', to: 'dependent', role: 'source' },
      { id: 'dependent-out-edge', from: 'dependent', to: 'dependent-out', role: 'target', priority: 1, loopLimit: 1 },
    ],
  }
}

async function plantProjectTest(canvasCwd, projectId) {
  const root = canvasCwd
  assert.ok(root, projectId)
  const resolvedRoot = path.resolve(root)
  const resolvedCanvas = path.resolve(canvasCwd)
  const resolvedRepo = path.resolve(REPO)
  assert.equal(resolvedRoot, resolvedCanvas)
  assert.equal(resolvedRoot.startsWith(path.resolve(resolvedRepo, 'test') + path.sep), false)
  await mkdir(resolvedRoot, { recursive: true })
  const file = path.join(resolvedRoot, LOCAL_TEST)
  assert.equal(path.resolve(path.dirname(file)), resolvedRoot)
  assert.equal(existsSync(path.join(resolvedRoot, MARKER_NAME)), false)
  await writeFile(file, LOCAL_SOURCE)
  return { root: resolvedRoot, file }
}

function mentionsSuite(output) {
  const text = String(output || '')
  return text.includes(SUITE)
    || text.includes('producer-artifact-retry.test.js')
    || text.includes('runtime-integration.test.js')
    || text.includes('graph.test.js')
    || text.includes('project-check-retry.test.js')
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
  const project = Object.values(saved.projects || {}).find((item) => item?.nodes?.some((node) => node.id === 'producer'))
  const node = (id) => project?.nodes?.find((item) => item.id === id) || null
  const detail = JSON.stringify({
    label,
    paused: saved.paused === true,
    autoRetry: saved.autoRetry,
    nodes: ['producer', 'producer-out', 'dependent', 'dependent-out'].map((id) => {
      const item = node(id)
      return {
        id,
        status: item?.status || '',
        live: item?.liveSessionId || '',
        error: item?.error || '',
        attempts: item?.attempts || 0,
        checks: item?.checks || [],
        body: item?.body || '',
        runs: (item?.runs || []).map((run) => ({
          status: run.status || '',
          error: run.error || '',
          tools: (run.tools || []).map((tool) => ({ name: tool.name || '', ok: tool.ok === true, error: tool.error || '' })),
        })),
      }
    }),
  })
  return { label, paused: saved.paused === true, autoRetry: saved.autoRetry, project, node, detail }
}

test('ordinary scheduling retries one project-local test failure', { timeout: 40000 }, async () => {

  const previousTestContext = process.env.NODE_TEST_CONTEXT
  delete process.env.NODE_TEST_CONTEXT
  const h = await openTheater()
  let generates = 0
  let producerStarts = 0
  let planted = null
  let projectId = ''
  let firstProducer = null
  let retryShot = null
  const checkResults = []
  try {
    assert.equal(h.parent.session.header.agentPreset, undefined)
    assert.equal(h.parent.session.header.parentSession, undefined)
    const originalGenerate = h.theater.generate.bind(h.theater)
    h.theater.generate = (...args) => {
      generates += 1
      return originalGenerate(...args)
    }
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const handle = await originalCreate(options)
      const target = handle.agent.ctx?.__aitBox?.target
      if (target?.agentId === 'producer' && !planted) {
        projectId = target.projectId
        planted = await plantProjectTest(h.cwd, projectId)
      }
      handle.agent.onStart = (child) => {
        const agentId = child.ctx.__aitBox?.target?.agentId || child.agentId || ''
        child.agentId = agentId
        child.status = 'running'
        if (agentId === 'producer') {
          producerStarts += 1
          const attempt = producerStarts
          if (attempt === 1) firstProducer = child
          if (attempt === 2) retryShot = readShot(h, 'retry')
          child.finished = (async () => {
            const result = await child.tools.get('run_check').execute({ command: 'node --test' })
            checkResults.push(result)
            if (attempt === 1 || result.ok !== true || result.code !== 0) {
              child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
              child.status = 'idle'
              return
            }
            await child.tools.get('edit_node').execute({ body: RESULT })
            child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            child.status = 'idle'
          })().catch((error) => {
            child.failure = error
            child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
            child.status = 'idle'
          })
          return
        }
        if (agentId === 'dependent') {
          child.finished = (async () => {
            await child.tools.get('edit_node').execute({ body: '下游在测试通过后才写。' })
            child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            child.status = 'idle'
          })().catch((error) => {
            child.failure = error
            child.status = 'idle'
          })
        }
      }
      return handle
    }

    await writeFile(path.join(h.cwd, 'project-check.json'), JSON.stringify(orchestration()))
    const imported = await h.theater.importOrchestration(null, 'project-check.json', h.parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.settings?.paused, false)
    assert.equal(imported.project.autoRun, true)
    const importedProducer = imported.project.nodes.find((node) => node.id === 'producer')
    assert.equal(importedProducer.role, 'runner')
    assert.deepEqual(importedProducer.checks, ['node --test'])
    assert.equal(imported.project.nodes.find((node) => node.id === 'producer-out').body || '', '')
    assert.equal(generates, 0)

    const failed = await waitFor(async () => {
      const shot = readShot(h, 'failed')
      if (h.registry.byAgent.has('dependent') || shot.node('dependent')?.status !== 'idle' || shot.node('dependent')?.liveSessionId) {
        return { done: true, bad: true, shot }
      }
      const producer = shot.node('producer')
      const recorded = producer?.status === 'error'
        && attemptsStillOpen(producer.attempts, shot.autoRetry ?? 1)
        && /node --test: exit [1-9]/.test(producer.error || '')
        && (producer.runs || []).some((run) => run.status === 'error' && /first project-local failure/.test(run.error || ''))
        && !(shot.node('producer-out')?.body || '').trim()
      if (recorded && producerStarts === 1) return { done: true, shot }
      return { done: false, detail: shot.detail }
    }, 'recorded non-zero project-local check while the runner is retryable', 20000)
    assert.notEqual(failed.bad, true, failed.shot?.detail)
    assert.ok(planted, failed.shot?.detail)
    assert.equal(planted.file.startsWith(planted.root + path.sep), true)
    assert.equal(path.dirname(planted.file), path.resolve(h.cwd))
    assert.equal(existsSync(path.join(h.cwd, LOCAL_TEST)), true)
    assert.equal(existsSync(path.join(REPO, LOCAL_TEST)), false)
    assert.equal(producerStarts, 1, failed.shot?.detail)
    assert.equal(firstProducer.failure, undefined, firstProducer.failure && (firstProducer.failure.stack || firstProducer.failure.message))
    assert.equal(checkResults.length, 1, failed.shot?.detail)
    const firstCheck = checkResults[0]
    assert.equal(firstCheck.ok, false, firstCheck.output)
    assert.equal(firstCheck.code > 0, true, JSON.stringify({ code: firstCheck.code, output: firstCheck.output }))
    assert.equal(mentionsSuite(firstCheck.output), false, firstCheck.output)
    assert.match(firstCheck.output, /first project-local failure/)
    assert.match(firstCheck.output, /tests 1/)
    assert.doesNotMatch(firstCheck.output, /tests 0/)
    assert.equal(failed.shot.paused, false, failed.shot.detail)
    assert.equal(failed.shot.node('producer-out')?.body || '', '', failed.shot.detail)
    assert.equal(failed.shot.node('producer')?.status, 'error', failed.shot.detail)
    assert.equal(attemptsStillOpen(failed.shot.node('producer')?.attempts, failed.shot.autoRetry ?? 1), true, failed.shot.detail)
    assert.match(failed.shot.node('producer')?.error || '', /node --test: exit [1-9]/, failed.shot.detail)
    assert.equal(mentionsSuite(failed.shot.node('producer')?.error), false, failed.shot.detail)
    const failedRun = (failed.shot.node('producer')?.runs || []).find((run) => run.status === 'error')
    assert.ok(failedRun, failed.shot.detail)
    assert.match(failedRun.error || '', /first project-local failure/)
    assert.equal(mentionsSuite(failedRun.error), false, failedRun.error)
    const failedTool = (failedRun.tools || []).find((tool) => tool.name === 'run_check')
    assert.equal(failedTool?.ok, false, JSON.stringify(failedRun.tools))
    assert.match(failedTool?.error || '', /first project-local failure/)
    assert.equal(failed.shot.node('dependent')?.status, 'idle', failed.shot.detail)
    assert.equal(failed.shot.node('dependent')?.liveSessionId || '', '', failed.shot.detail)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'dependent').length, 0, failed.shot.detail)
    assert.equal(h.registry.byAgent.has('dependent'), false)
    assert.equal(generates, 0)

    const retrying = await waitFor(async () => {
      if (h.registry.byAgent.has('dependent')) return { done: true, bad: true, shot: readShot(h, 'retry-dependent') }
      if (retryShot && producerStarts === 2) return { done: true, shot: retryShot }
      return { done: false, detail: readShot(h, 'retry-wait').detail }
    }, 'ordinary scheduling retries without a dependent child', 20000)
    assert.notEqual(retrying.bad, true, retrying.shot?.detail)
    assert.equal(generates, 0)
    assert.equal(retryShot.node('producer-out')?.body || '', '', retryShot.detail)
    assert.equal(retryShot.node('dependent')?.status, 'idle', retryShot.detail)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'dependent').length, 0, retryShot.detail)
    assert.ok((retryShot.node('producer')?.runs || []).some((run) => run.status === 'error' && /first project-local failure/.test(run.error || '')), retryShot.detail)

    const released = await waitFor(async () => {
      const shot = readShot(h, 'released')
      const producer = h.registry.created.filter((child) => child.agentId === 'producer').at(1)
      if (shot.node('producer')?.status === 'done' && shot.node('producer-out')?.body === RESULT && producer?.finished) {
        return { done: true, shot, producer }
      }
      return { done: false, detail: shot.detail }
    }, 'second project-local test passes and the runner writes one line', 20000)
    assert.equal(released.producer.failure, undefined, released.producer.failure && (released.producer.failure.stack || released.producer.failure.message))
    assert.equal(checkResults.length, 2, checkResults.map((item) => item.code).join(','))
    const secondCheck = checkResults[1]
    assert.equal(secondCheck.ok, true, secondCheck.output)
    assert.equal(secondCheck.code, 0, secondCheck.output)
    assert.equal(mentionsSuite(secondCheck.output), false, secondCheck.output)
    assert.match(secondCheck.output, /tests 1/)
    assert.equal(released.shot.node('producer').status, 'done', released.shot.detail)
    assert.equal(released.shot.node('producer-out').body, RESULT, released.shot.detail)
    assert.equal(RESULT.includes('\n'), false)
    assert.notEqual(released.shot.node('producer-out').body, released.shot.node('producer').body)
    const runs = released.shot.node('producer').runs || []
    const firstFailure = runs.find((run) => run.status === 'error' && /first project-local failure/.test(run.error || ''))
    assert.ok(firstFailure, released.shot.detail)
    assert.equal(runs.filter((run) => run.status === 'error' && /first project-local failure/.test(run.error || '')).length, 1)
    assert.equal(runs.some((run) => run.status === 'done'), true, released.shot.detail)
    assert.equal(mentionsSuite(firstFailure.error), false)
    const marker = path.join(planted.root, MARKER_NAME)
    const markerReal = await realpath(marker)
    const rootReal = await realpath(planted.root)
    assert.equal(markerReal.startsWith(rootReal + path.sep), true, markerReal)
    assert.equal(path.dirname(markerReal), await realpath(h.cwd))
    const recorded = (await readFile(marker, 'utf8')).trim()
    assert.equal(await realpath(recorded), rootReal, recorded)
    assert.equal(generates, 0)
    assert.equal(released.shot.paused, false, released.shot.detail)
    assert.equal(h.registry.created.filter((child) => child.agentId === 'producer').length, 2)
  } finally {
    if (previousTestContext == null) delete process.env.NODE_TEST_CONTEXT
    else process.env.NODE_TEST_CONTEXT = previousTestContext
    await h.close()
  }
})
