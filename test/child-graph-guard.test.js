import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { loadCanvas, saveCanvas } from '../src/workspace.js'

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-child-graph-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const sessions = new Map()
  const agents = new Map()
  const services = {
    agents: { get: (id) => agents.get(id) },
    sessions: { get: (id) => sessions.get(id) },
    workingDirectory: { get: (session) => session.header.cwd },
  }
  const ctx = { get: (name) => services[name] }
  const store = createStore()
  const theater = createTheater(ctx, store, createExtensions())
  async function session(id, folder, { parentSession, agent = true } = {}) {
    const cwd = path.join(root, folder)
    await mkdir(cwd, { recursive: true })
    const value = { id, header: { id, cwd, ...(parentSession ? { parentSession } : {}) } }
    sessions.set(id, value)
    if (agent) agents.set(id, { id, session: value })
    return value
  }
  return {
    theater, session, agents, sessions,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

function graph(project) {
  return {
    nodes: project.nodes.map((node) => ({ id: node.id, type: node.type, body: node.body || '', prompt: node.prompt || '' }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    edges: project.edges.map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, role: edge.role }))
      .sort((left, right) => `${left.from}:${left.to}:${left.role}`.localeCompare(`${right.from}:${right.to}:${right.role}`)),
  }
}

test('child sessions cannot save, upsert, delete, disconnect, or connect, while a lead still can', async () => {
  const h = await fixture()
  try {
    const lead = await h.session('session-lead', 'lead')
    await h.session('session-child', 'sandbox', { parentSession: 'session-lead' })
    const created = await h.theater.createProject('Lead canvas', 'session-lead')
    const projectId = created.activeProjectId
    assert.equal((await h.theater.upsertNode(projectId, { id: 'outline-a', type: 'record', body: 'lead text' }, 'session-lead')).ok, true)
    assert.equal((await h.theater.upsertNode(projectId, { id: 'outline-b', type: 'record', body: 'other text' }, 'session-lead')).ok, true)
    assert.equal((await h.theater.upsertNode(projectId, { id: 'outline-c', type: 'record', body: 'spare text' }, 'session-lead')).ok, true)
    const connected = await h.theater.connect(projectId, 'outline-a', 'outline-b', 'session-lead', 'source')
    assert.equal(connected.ok, true)
    assert.equal(connected.edge.from, 'outline-a')
    assert.equal(connected.edge.to, 'outline-b')
    const before = graph((await h.theater.state('session-lead')).project)
    const edgeId = before.edges.find((edge) => edge.from === 'outline-a' && edge.to === 'outline-b').id
    const saved = structuredClone((await h.theater.state('session-lead')).project)
    const target = saved.nodes.find((node) => node.id === 'outline-a')
    target.body = 'MUTATED BY CHILD'

    const rejected = [
      await h.theater.saveProject(saved, 'session-child'),
      await h.theater.upsertNode(projectId, { id: 'child-intruder', type: 'record', body: 'SHOULD NOT LAND' }, 'session-child'),
      await h.theater.deleteNode(projectId, 'outline-a', 'session-child'),
      await h.theater.disconnect(projectId, edgeId, 'session-child'),
      await h.theater.connect(projectId, 'outline-b', 'outline-c', 'session-child', 'source'),
    ]
    for (const result of rejected) assert.deepEqual(result, { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(graph((await h.theater.state('session-lead')).project), before)
    assert.deepEqual(graph((await h.theater.state('session-child')).project), before)

    const deleted = await h.theater.deleteNode(projectId, 'outline-b', 'session-lead')
    assert.equal(deleted.ok, true)
    const after = graph((await h.theater.state('session-lead')).project)
    assert.equal(after.nodes.some((node) => node.id === 'outline-a'), true)
    assert.equal(after.nodes.some((node) => node.id === 'outline-b'), false)
    assert.equal(after.nodes.some((node) => node.id === 'child-intruder'), false)
    assert.equal(after.edges.some((edge) => edge.from === 'outline-a' || edge.to === 'outline-b'), false)
    assert.equal((await h.theater.state('session-lead')).project.nodes.find((node) => node.id === 'outline-a').body, 'lead text')

    const canvas = await loadCanvas(lead.header.cwd)
    const failed = canvas.projects[projectId].nodes.find((node) => node.id === 'outline-c')
    failed.status = 'error'
    failed.error = 'gateway-down'
    failed.attempts = 4
    await saveCanvas(lead.header.cwd, canvas)
    const seeded = await h.theater.state('session-lead')
    const seededNode = seeded.project.nodes.find((node) => node.id === 'outline-c')
    assert.equal(seededNode.status, 'error')
    assert.equal(seededNode.error, 'gateway-down')
    assert.equal(seededNode.attempts, 4)
    const stable = {
      revision: seeded.revision,
      title: seeded.project.title,
      activeProjectId: seeded.activeProjectId,
      projectIds: seeded.projects.map((project) => project.id).sort(),
      paused: seeded.settings.paused,
      autoRetry: seeded.settings.autoRetry,
      runMode: seeded.settings.runMode,
      baseUrl: seeded.settings.baseUrl,
      hasKey: seeded.settings.hasKey,
      skillAssignments: seeded.settings.skillAssignments,
    }
    const blocked = [
      await h.theater.assignSkills(projectId, [{ type: 'record', skills: ['intruder'] }], 'session-child'),
      await h.theater.renameProject(projectId, 'Child title', 'session-child'),
      await h.theater.setActive(projectId, 'session-child'),
      await h.theater.createProject('Child project', 'session-child'),
      await h.theater.deleteProject(projectId, 'session-child'),
      await h.theater.updateSettings({ runMode: 'manual', apiKey: 'stolen', baseUrl: 'http://evil.example' }, 'session-child'),
      await h.theater.setControls({ paused: true, autoRetry: 0 }, 'session-child'),
      await h.theater.retry(projectId, 'outline-c', 'session-child'),
    ]
    for (const result of blocked) assert.deepEqual(result, { ok: false, error: 'canvas-lead-required' })
    const kept = await h.theater.state('session-lead')
    const keptNode = kept.project.nodes.find((node) => node.id === 'outline-c')
    assert.equal(kept.revision, stable.revision)
    assert.equal(kept.project.title, stable.title)
    assert.equal(kept.activeProjectId, stable.activeProjectId)
    assert.deepEqual(kept.projects.map((project) => project.id).sort(), stable.projectIds)
    assert.equal(kept.settings.paused, stable.paused)
    assert.equal(kept.settings.autoRetry, stable.autoRetry)
    assert.equal(kept.settings.runMode, stable.runMode)
    assert.equal(kept.settings.baseUrl, stable.baseUrl)
    assert.equal(kept.settings.hasKey, stable.hasKey)
    assert.deepEqual(kept.settings.skillAssignments, stable.skillAssignments)
    assert.equal(keptNode.status, 'error')
    assert.equal(keptNode.error, 'gateway-down')
    assert.equal(keptNode.attempts, 4)
    assert.deepEqual(graph(kept.project), graph(seeded.project))

    const renamed = await h.theater.renameProject(projectId, 'Lead renamed', 'session-lead')
    assert.equal(renamed.ok, true)
    assert.equal(renamed.project.title, 'Lead renamed')
    const controls = await h.theater.setControls({ paused: true, autoRetry: 2 }, 'session-lead')
    assert.equal(controls.ok, true)
    assert.equal(controls.paused, true)
    assert.equal(controls.autoRetry, 2)
    assert.deepEqual(await h.theater.renameProject(projectId, 'Child title', 'session-child'), { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(await h.theater.setControls({ paused: false, autoRetry: 0 }, 'session-child'), { ok: false, error: 'canvas-lead-required' })
    const led = await h.theater.state('session-lead')
    assert.equal(led.project.title, 'Lead renamed')
    assert.equal(led.settings.paused, true)
    assert.equal(led.settings.autoRetry, 2)
    const stillFailed = led.project.nodes.find((node) => node.id === 'outline-c')
    assert.equal(stillFailed.status, 'error')
    assert.equal(stillFailed.error, 'gateway-down')
    assert.equal(stillFailed.attempts, 4)
  } finally { await h.close() }
})

test('an offline child registered only in sessions cannot mutate the lead graph', async () => {
  const h = await fixture()
  try {
    const lead = await h.session('session-lead', 'lead')
    await h.session('session-offline', 'sandbox', { parentSession: 'session-lead', agent: false })
    await h.session('session-plain', 'lead', { agent: false })
    assert.equal(h.agents.has('session-lead'), true)
    assert.equal(h.sessions.has('session-lead'), true)
    assert.equal(h.agents.has('session-offline'), false)
    assert.equal(h.sessions.get('session-offline').header.parentSession, 'session-lead')
    assert.equal(h.agents.has('session-plain'), false)
    assert.equal(h.sessions.get('session-plain').header.parentSession, undefined)
    const created = await h.theater.createProject('Lead canvas', 'session-lead')
    const projectId = created.activeProjectId
    assert.equal((await h.theater.upsertNode(projectId, { id: 'outline-a', type: 'record', body: 'lead text' }, 'session-lead')).ok, true)
    const before = graph((await h.theater.state('session-lead')).project)
    const saved = structuredClone((await h.theater.state('session-lead')).project)
    saved.nodes.find((node) => node.id === 'outline-a').body = 'OFFLINE MUTATION'
    const rejected = [
      await h.theater.saveProject(saved, 'session-offline'),
      await h.theater.upsertNode(projectId, { id: 'offline-node', type: 'record', body: 'SHOULD NOT LAND' }, 'session-offline'),
      await h.theater.deleteNode(projectId, 'outline-a', 'session-offline'),
      await h.theater.connect(projectId, 'outline-a', 'outline-a', 'session-offline', 'source'),
    ]
    for (const result of rejected) assert.deepEqual(result, { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(graph((await h.theater.state('session-lead')).project), before)
    assert.equal((await h.theater.state('session-lead')).project.nodes.find((node) => node.id === 'outline-a').body, 'lead text')

    const renamed = await h.theater.renameProject(projectId, 'Plain lead', 'session-plain')
    assert.equal(renamed.ok, true)
    assert.equal(renamed.project.title, 'Plain lead')
    const controls = await h.theater.setControls({ paused: true, autoRetry: 3 }, lead.id)
    assert.equal(controls.ok, true)
    assert.equal(controls.paused, true)
    assert.equal(controls.autoRetry, 3)
    assert.deepEqual(await h.theater.renameProject(projectId, 'Offline title', 'session-offline'), { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(await h.theater.setControls({ paused: false, autoRetry: 0 }, 'session-offline'), { ok: false, error: 'canvas-lead-required' })
    const after = await h.theater.state('session-lead')
    assert.equal(after.project.title, 'Plain lead')
    assert.equal(after.settings.paused, true)
    assert.equal(after.settings.autoRetry, 3)
    assert.deepEqual(graph(after.project), before)
  } finally { await h.close() }
})

test('live and offline children cannot batch-write nodes, and a lead batch of one outline still succeeds', async () => {
  const h = await fixture()
  try {
    await h.session('session-lead', 'lead')
    await h.session('session-child', 'sandbox', { parentSession: 'session-lead' })
    await h.session('session-offline', 'offline', { parentSession: 'session-lead', agent: false })
    assert.equal(h.agents.has('session-child'), true)
    assert.equal(h.agents.has('session-offline'), false)
    assert.equal(h.sessions.get('session-offline').header.parentSession, 'session-lead')
    const created = await h.theater.createProject('Lead canvas', 'session-lead')
    const projectId = created.activeProjectId
    const before = graph((await h.theater.state('session-lead')).project)
    const live = await h.theater.upsertNodes(projectId, [{ id: 'live-batch', type: 'record', body: 'SHOULD NOT LAND' }], 'session-child')
    const offline = await h.theater.upsertNodes(projectId, [{ id: 'offline-batch', type: 'record', body: 'SHOULD NOT LAND' }], 'session-offline')
    assert.deepEqual(live, { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(offline, { ok: false, error: 'canvas-lead-required' })
    assert.deepEqual(graph((await h.theater.state('session-lead')).project), before)
    assert.equal((await h.theater.state('session-lead')).project.nodes.some((node) => node.id === 'live-batch' || node.id === 'offline-batch'), false)
    const lead = await h.theater.upsertNodes(projectId, [{ id: 'lead-batch', type: 'record', body: 'lead batch' }], 'session-lead')
    assert.equal(lead.ok, true)
    const after = (await h.theater.state('session-lead')).project
    assert.equal(after.nodes.find((node) => node.id === 'lead-batch').body, 'lead batch')
    assert.equal(after.nodes.some((node) => node.id === 'live-batch' || node.id === 'offline-batch'), false)
  } finally { await h.close() }
})

test('a child with no team cannot call team_post, and a child connected to a team can', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-child-team-post-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const parent = { id: 'session-lead', session: { id: 'session-lead', header: { id: 'session-lead', cwd }, append() {} } }
  const children = []
  const reports = []
  let failure = null
  const orchestration = ['send_message', 'list_agents', 'spawn_teammate', 'interrupt_agent', 'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update', 'wait_agent']
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      let guard = () => undefined
      const bag = {
        register(definition) { tools.set(definition.name, definition) },
        guard(fn) { guard = fn },
        restrict() {},
      }
      const child = {
        id: options.sessionId,
        status: 'idle',
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: 1, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: { systemPrompt: { section() {} }, get: (name) => name === 'tools' ? bag : undefined },
        followup() {
          this.status = 'running'
          queueMicrotask(async () => {
            try {
              const report = {
                registered: [...tools.keys()].sort(),
                teamPostDenied: guard({ name: 'team_post' }),
                orchestrationDenied: orchestration.every((name) => !tools.has(name) && typeof guard({ name }) === 'string'),
                posted: null,
              }
              if (tools.has('team_post')) report.posted = await tools.get('team_post').execute({ text: 'One new fact.' })
              await tools.get('edit_node').execute({ body: 'Wrote the node.' })
              reports.push(report)
            } catch (error) {
              failure = error
            } finally {
              events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
              this.status = 'idle'
            }
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, dispose: async () => {} }
    },
  }
  const sessions = new Map([[parent.id, parent.session]])
  const theater = createTheater({
    get: (name) => name === 'agents' ? registry : name === 'sessions' ? { get: (id) => sessions.get(id) } : name === 'workingDirectory' ? { get: (session) => session.header.cwd } : undefined,
  }, createStore(), createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual' }, parent.id)
    const projectId = (await theater.state(parent.id)).activeProjectId
    const inserted = await theater.upsertNodes(projectId, [
      { id: 'solo', type: 'agent', context: { includeSkills: false } },
      { id: 'solo-out', type: 'record', upstream: [{ id: 'solo', role: 'target' }] },
      { id: 'channel', type: 'team' },
      { id: 'member', type: 'agent', upstream: [{ id: 'channel', role: 'source' }], context: { includeSkills: false } },
      { id: 'member-out', type: 'record', upstream: [{ id: 'member', role: 'target' }] },
    ], parent.id)
    assert.equal(inserted.ok, true)
    assert.equal((await theater.generate(projectId, 'solo', parent.id)).ok, true)
    assert.equal((await theater.generate(projectId, 'member', parent.id)).ok, true)
    if (failure) throw failure
    assert.equal(reports.length, 2)
    const [solo, member] = reports
    assert.equal(solo.registered.includes('team_post'), false)
    assert.equal(typeof solo.teamPostDenied, 'string')
    assert.equal(solo.posted, null)
    assert.equal(solo.orchestrationDenied, true)
    assert.equal(member.registered.includes('team_post'), true)
    assert.equal(member.teamPostDenied, undefined)
    assert.equal(member.posted.ok, true)
    assert.equal(member.orchestrationDenied, true)
    const project = (await theater.state(parent.id)).project
    const channel = project.nodes.find((node) => node.id === 'channel')
    assert.equal(channel.channel.length, 1)
    assert.equal(channel.channel[0].text, 'One new fact.')
    assert.equal(project.nodes.find((node) => node.id === 'solo-out').body, 'Wrote the node.')
    assert.equal(project.nodes.find((node) => node.id === 'member-out').body, 'Wrote the node.')
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
