import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { createExtensions } from '../src/extensions.js'

test('portable scoped roles execute with bounded tools, publish live activity and survive service restart/export', { timeout: 20000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-authoring-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const sessions = new Map([['lead-author', { id: 'lead-author', header: { id: 'lead-author', cwd: root, agentPreset: 'theater' }, snapshotEvents: () => [] }]])
  const parent = { id: 'lead-author', session: sessions.get('lead-author'), status: 'idle', options: { provider: 'fake', model: 'fake' }, followup() {} }
  const ready = Promise.withResolvers()
  const proceed = Promise.withResolvers()
  const children = []
  const agents = {
    get: (id) => id === parent.id ? parent : children.find((child) => child.id === id),
    async create(options) {
      const tools = new Map()
      const listeners = new Map()
      const events = []
      const child = { id: options.sessionId, status: 'idle', session: { id: options.sessionId, header: options.meta, append(type, data) { events.push({ type, data }) }, snapshotEvents: () => events },
        ctx: { get: (name) => name === 'tools' ? { register: (tool) => tools.set(tool.name, tool), restrict() {} } : undefined,
          on(name, listener) { listeners.set(name, listener) }, systemPrompt: { section() {}, getSectionOrder() { return 0 } } },
        followup() {
          if (child.status === 'running') return
          child.status = 'running'
          const emit = (frame) => listeners.get('agent/assistant-stream')?.({ agent: child, frame })
          emit({ type: 'start', attemptId: 'reply' })
          emit({ type: 'chunk', attemptId: 'reply', chunk: { type: 'reasoning-delta', text: 'private hidden' } })
          emit({ type: 'chunk', attemptId: 'reply', chunk: { type: 'text-delta', text: 'Visible streamed reply' } })
          ready.resolve({ child, tools })
          void proceed.promise.then(async () => {
            await tools.get('edit_node').execute({ body: 'Completed scoped role output' })
            events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Completed public reply' }] } } })
            emit({ type: 'end', attemptId: 'reply', outcome: { kind: 'committed' } })
            events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            child.status = 'idle'
          })
        }, cancel() { child.status = 'idle' },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, dispose() {} }
    },
  }
  const ctx = { get: (name) => name === 'sessions' ? sessions : name === 'agents' ? agents : name === 'agentDefaultModel' ? { currentSelection: () => parent.options } : undefined }
  const create = () => {
    const service = createTheater(ctx, createStore({}), createExtensions())
    service.rememberLead(parent)
    return service
  }
  let theater = create()
  try {
    await theater.updateSettings({ skillAssignments: { 'group:agent': [], 'group:text': [] } }, parent.id)
    const imported = await theater.importOrchestration({ kind: 'theater-orchestration', version: 1, title: 'Scoped runtime',
      agentRoles: [{ id: 'compact-planner', label: 'Compact planner', base: 'planner', tools: ['edit_node'], instructions: 'Return concise evidence.' }],
      edgeTypes: [{ id: 'result', label: 'Result', role: 'target', accent: '#55C8BC' }],
      nodes: [{ id: 'worker', type: 'agent', role: 'compact-planner', body: 'Write concise output' }, { id: 'output', type: 'record' }],
      edges: [{ from: 'worker', to: 'output', type: 'result' }],
    }, '', parent.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const capabilities = await theater.capabilities(parent.id)
    assert.ok(capabilities.extensions.agentRoles.some((role) => role.id === 'compact-planner' && role.tools.length === 1))
    assert.equal(capabilities.extensions.edgeTypes[0].id, 'result')
    assert.ok(capabilities.extensions.templates.some((template) => template.id === 'html-delivery'))
    assert.ok(capabilities.skills.some((skill) => skill.name === 'workflow-builder'))
    const opened = await Promise.race([ready.promise, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('No scheduled fake child')), 5000); timer.unref() })])
    assert.deepEqual([...opened.tools.keys()], ['edit_node'])
    const activity = await theater.activity(imported.project.id, ['worker'], parent.id)
    assert.equal(activity.nodes[0].text, 'Visible streamed reply')
    assert.equal(activity.nodes[0].streaming, true)
    assert.doesNotMatch(JSON.stringify(activity), /private hidden/)
    proceed.resolve()
    let state
    for (let attempt = 0; attempt < 300; attempt += 1) {
      state = await theater.state(parent.id)
      if (state.project.nodes.find((node) => node.id === 'worker').status === 'done') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.equal(state.project.nodes.find((node) => node.id === 'output').body, 'Completed scoped role output')
    assert.equal(state.project.nodes.find((node) => node.id === 'worker').status, 'done')
    const exported = await theater.exportOrchestration(imported.project.id, '', parent.id)
    assert.equal(exported.orchestration.edges.find((edge) => edge.type === 'result').role, 'target')
    assert.equal(exported.orchestration.agentRoles[0].id, 'compact-planner')
    await theater.dispose()
    theater = create()
    const restored = await theater.state(parent.id)
    assert.equal(restored.project.nodes.find((node) => node.id === 'output').body, 'Completed scoped role output')
    assert.ok(restored.agentRoles.includes('compact-planner'))
    assert.deepEqual(restored.project.edgeTypes, exported.orchestration.edgeTypes)
    assert.equal((await theater.activity(imported.project.id, ['worker'], parent.id)).nodes[0].text, 'Completed public reply')
    assert.equal(children.length, 1)
  } finally {
    proceed.resolve()
    await theater.dispose()
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
