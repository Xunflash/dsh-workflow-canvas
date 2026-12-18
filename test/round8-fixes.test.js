import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, nodeInputHash, normalizeProject } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { compileGraphdownToOrchestration } from '../src/canvas/graphdown.js'
import { layoutGraph } from '../src/canvas/layout.js'
import { activityPreview, updateStreamPreview } from '../src/runtime/stream-preview.js'
import { prepareWorkflow } from '../src/workflow/controller.js'
import { advanceGraphLoop } from '../src/workflow/graph-loop-runtime.js'
import { validateOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'
import { readOrchestration } from '../src/workflow/orchestration.js'
import { validateProjectConfig } from '../src/workflow/templates.js'

async function withTheater(run, { agents } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-r8-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const cwd = path.join(root, 'workspace')
  await mkdir(cwd, { recursive: true })
  const sessions = new Map()
  const registry = agents || new Map()
  const ctx = {
    agents: registry,
    get(name) {
      if (name === 'agents') return registry
      if (name === 'sessions') return { get: (id) => sessions.get(id)?.session || registry.get?.(id)?.session || null }
      return undefined
    },
  }
  const extensions = createExtensions()
  const theater = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: 'test-key' }), extensions)
  function bind(id) {
    const session = { id, header: { id, cwd, agentPreset: 'theater' } }
    const agent = {
      id,
      status: 'idle',
      followups: [],
      session,
      followup(message) { this.followups.push(message) },
      steer(message) { this.followups.push(message) },
    }
    sessions.set(id, agent)
    if (typeof registry.set === 'function') registry.set(id, agent)
    theater.rememberLead(agent)
    return agent
  }
  try {
    return await run({ theater, extensions, cwd, bind, ctx })
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
}

function finishNode(project, id, patch = {}) {
  const target = project.nodes.find((item) => item.id === id)
  Object.assign(target, { status: 'done', error: '', body: patch.body ?? id, output: patch.output ?? { text: patch.body ?? id }, ...patch })
  if (patch.data) target.data = { ...(target.data || {}), ...patch.data }
  target.inputHash = nodeInputHash(project, target).hash
  return target
}

test('BE-R8-1: snake_case fields round-trip across Graphdown, card paths, menu.fields, and compile_graphdown', async () => {
  const source = [
    '---',
    'canvas: Snake Case Check',
    'auto_run: false',
    '---',
    '',
    '## types',
    '- review-card [text, #C84B31, REV] "Review Card" (layout: stack, auto_run: false):',
    '    page_count: number(1..40)',
    '    report_state: enum(pass, revise) -> badge "State"',
    '    must_fix: list(string(120), max=16) -> list "Must Fix"',
    '    data.page_count -> progress "Pages"',
    '    body -> markdown "Summary"',
    '    defaults: {"data":{"page_count":12,"report_state":"revise"}}',
    '',
    '## graph',
    'brief:record "Brief"',
    'brief -> critic:reviewer "Critic" => review:review-card "Review"',
    '',
    '## @brief',
    'Ship clean deck.',
    '',
    '## @critic',
    'Review output.',
  ].join('\n')

  const compiled = await compileGraphdownToOrchestration(source)
  assert.equal(compiled.ok, true, JSON.stringify(compiled))
  assert.equal(validateProjectConfig(structuredClone(compiled.orchestration)).ok, true)
  const read = readOrchestration(compiled.orchestration)
  assert.equal(read.ok, true, JSON.stringify(read))

  await withTheater(async ({ theater, bind }) => {
    bind('lead-snake')
    const dry = await theater.compileGraphdown(source, '', true, 'lead-snake')
    assert.equal(dry.ok, true, JSON.stringify(dry))
    const imported = await theater.compileGraphdown(source, '', false, 'lead-snake')
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.deepEqual(imported.project.nodeTypeErrors || [], [])
    const reviewNode = imported.project.nodes.find((item) => item.id === 'review')
    assert.equal(reviewNode.type, 'review-card')
    assert.notEqual(reviewNode.status, 'error')
    assert.equal(reviewNode.data.page_count, 12)
    assert.equal(reviewNode.data.report_state, 'revise')
  })
})

test('BE-R8-2: dryRun and import fail closed on round-trip nodeType menu overflow instead of saving unknown-node-type', async () => {
  const menuFields = Array.from({ length: 38 }, (_, index) => `menu_field_${index}`)
  const configFields = [
    { key: 'extra_one', kind: 'string', label: 'Extra 1', maxLength: 80 },
    { key: 'extra_two', kind: 'string', label: 'Extra 2', maxLength: 80 },
    { key: 'extra_three', kind: 'string', label: 'Extra 3', maxLength: 80 },
  ]
  const validation = validateOrchestrationNodeTypes([{ id: 'oversized-card', group: 'text', menu: { fields: menuFields }, configFields }])
  assert.equal(validation.ok, false)
  assert.equal(validation.errors[0].error, 'bad-menu')

  await withTheater(async ({ theater, bind }) => {
    bind('lead-fail-closed')
    const orchestration = {
      kind: 'theater-orchestration',
      version: 1,
      title: 'Overflow Test',
      nodeTypes: [{ id: 'oversized-card', group: 'text', menu: { fields: menuFields }, configFields }],
      nodes: [{ id: 'card', type: 'oversized-card', title: 'Card' }],
      edges: [],
    }
    const imported = await theater.importOrchestration(orchestration, '', 'lead-fail-closed')
    assert.equal(imported.ok, false)
    assert.equal(imported.error, 'bad-menu')
    const state = await theater.state('lead-fail-closed')
    assert.equal(state.project.nodes.some((item) => item.id === 'card'), false)
  })
})

test('BE-R8-3: lane warm sessions expose live activity stream and per-turn tool heartbeats', async () => {
  const events = [
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Round 1 stale text' }] } } },
    { type: 'tool/call', data: { name: 'edit_node', callId: 'c1' } },
    { type: 'tool/result', data: { message: { source: { callId: 'c1' }, content: '{"ok":true}' } } },
    { type: 'turn/end', data: {} },
    { type: 'tool/call', data: { name: 'write_file', callId: 'c2' } },
  ]
  const target = { active: true, eventStart: 4 }
  const live = {
    sessionId: 'lane-child-1',
    target,
    agent: { status: 'running', session: { snapshotEvents: () => events } },
  }
  const beforeDelta = activityPreview({ id: 'synthesizer', status: 'generating' }, live, [{ role: 'assistant', text: 'Round 1 stale text' }])
  assert.equal(beforeDelta.sessionId, 'lane-child-1')
  assert.equal(beforeDelta.text, '')
  assert.equal(beforeDelta.steps, 1)
  assert.deepEqual(beforeDelta.tool, { name: 'write_file', ok: null, active: true })

  updateStreamPreview(target, { type: 'start', attemptId: 'r2' })
  updateStreamPreview(target, { type: 'chunk', attemptId: 'r2', chunk: { type: 'text-delta', text: 'Round 2 live edit' } })
  const duringDelta = activityPreview({ id: 'synthesizer', status: 'generating' }, live, [{ role: 'assistant', text: 'Round 1 stale text' }])
  assert.equal(duringDelta.streaming, true)
  assert.equal(duringDelta.text, 'Round 2 live edit')

  let releaseChild = null
  const childStarted = new Promise((resolve) => {
    releaseChild = resolve
  })
  let finishChild = null
  const childGate = new Promise((resolve) => {
    finishChild = resolve
  })
  const liveEvents = []
  const streamHandlers = []
  const agents = new Map()
  agents.create = async ({ sessionId, setup }) => {
    const tools = new Map()
    const childCtx = {
      session: { id: sessionId, append() {}, snapshotEvents: () => liveEvents },
      get(name) {
        if (name === 'tools') return { register: (def) => tools.set(def.name, def), guard() {}, restrict() {} }
        return undefined
      },
      on(eventName, fn) {
        if (eventName === 'agent/assistant-stream') streamHandlers.push(fn)
      },
    }
    const agent = {
      id: sessionId,
      status: 'idle',
      ctx: childCtx,
      session: childCtx.session,
      followup() {
        this.status = 'running'
        liveEvents.push({ type: 'tool/call', data: { name: 'read_file', callId: 'k1' } })
        for (const fn of streamHandlers) {
          fn({ frame: { type: 'start', attemptId: 'a1' } })
          fn({ frame: { type: 'chunk', attemptId: 'a1', chunk: { type: 'text-delta', text: 'Synthesizing in lane forge' } } })
        }
        releaseChild()
        childGate.then(async () => {
          await tools.get('edit_node').execute({ nodeId: 'build', body: 'Built v1' })
          liveEvents.push({ type: 'turn/end', data: {} })
          this.status = 'idle'
        })
      },
    }
    setup(childCtx, agent)
    return { agent, dispose: async () => {} }
  }

  await withTheater(async ({ theater, bind }) => {
    bind('lead-lane')
    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: 'Lane Activity',
      nodes: [
        { id: 'brief', type: 'record', title: 'Brief', body: 'Make deck', status: 'done' },
        { id: 'synth', type: 'agent', role: 'writer', title: 'Synthesizer', body: 'Build', context: { lane: 'forge' } },
        { id: 'build', type: 'record', title: 'Build' },
      ],
      edges: [
        { from: 'brief', to: 'synth', role: 'source' },
        { from: 'synth', to: 'build', role: 'target' },
      ],
    }, '', 'lead-lane')
    assert.equal(imported.ok, true)
    await childStarted
    const activity = await theater.activity(imported.project.id, ['synth'], 'lead-lane')
    assert.equal(activity.ok, true)
    assert.equal(activity.nodes.length, 1)
    assert.equal(activity.nodes[0].streaming, true)
    assert.equal(activity.nodes[0].text, 'Synthesizing in lane forge')
    assert.deepEqual(activity.nodes[0].tool, { name: 'read_file', ok: null, active: true })
    assert.equal(activity.nodes[0].steps, 1)
    finishChild()
    await new Promise((resolve) => setTimeout(resolve, 250))
  }, { agents })
})

test('BE-R8-4 & BE-R8-5: feedback loop preserves upstream prefix, reports exhausted on unsatisfied until, and allows extension', () => {
  const project = normalizeProject({
    nodes: [
      { id: 'task', type: 'record', title: 'Task', body: 'Initial prompt', status: 'done' },
      { id: 'director', type: 'agent', role: 'writer', title: 'Director', body: 'Write blueprint' },
      { id: 'blueprint', type: 'record', title: 'Blueprint' },
      { id: 'synth', type: 'agent', role: 'writer', title: 'Synthesizer', body: 'Build' },
      { id: 'build', type: 'record', title: 'Build' },
      { id: 'critic', type: 'agent', role: 'writer', title: 'Critic', body: 'Review', until: "review.body == 'pass'" },
      { id: 'review', type: 'record', title: 'Review' },
    ],
    edges: [
      { from: 'task', to: 'director', role: 'source' },
      { from: 'director', to: 'blueprint', role: 'target' },
      { from: 'blueprint', to: 'synth', role: 'source' },
      { from: 'synth', to: 'build', role: 'target' },
      { from: 'build', to: 'critic', role: 'source' },
      { from: 'critic', to: 'review', role: 'target' },
      { from: 'review', to: 'synth', role: 'feedback' },
    ],
    workflow: { enabled: true, mode: 'loop', maxRounds: 2 },
  })
  assert.equal(prepareWorkflow(project, project.workflow).ok, true)
  finishNode(project, 'blueprint', { body: 'Frozen upstream contract' })
  finishNode(project, 'director')
  finishNode(project, 'build', { body: 'Build R1' })
  finishNode(project, 'synth')
  finishNode(project, 'review', { body: 'revise' })
  finishNode(project, 'critic')

  const r1 = advanceGraphLoop(project)
  assert.equal(r1.transition, 'next-round')
  assert.equal(project.workflow.round, 2)
  assert.equal(project.nodes.find((item) => item.id === 'director').status, 'done')
  assert.equal(project.nodes.find((item) => item.id === 'blueprint').status, 'done')
  assert.equal(project.nodes.find((item) => item.id === 'blueprint').body, 'Frozen upstream contract')
  assert.equal(project.nodes.find((item) => item.id === 'synth').status, 'idle')
  assert.equal(project.nodes.find((item) => item.id === 'build').status, 'idle')
  assert.equal(project.nodes.find((item) => item.id === 'build').body, '')
  assert.equal(project.nodes.find((item) => item.id === 'critic').status, 'idle')
  assert.equal(project.nodes.find((item) => item.id === 'review').status, 'idle')
  assert.deepEqual(autoReadyIds(project), ['synth'])

  finishNode(project, 'build', { body: 'Build R2' })
  finishNode(project, 'synth')
  finishNode(project, 'review', { body: 'revise' })
  finishNode(project, 'critic')

  const r2 = advanceGraphLoop(project)
  assert.equal(r2.transition, 'exhausted')
  assert.equal(project.workflow.status, 'exhausted')
  assert.equal(project.events.some((event) => event.kind === 'workflow.exhausted'), true)

  const extended = prepareWorkflow(project, { maxRounds: 3 })
  assert.equal(extended.ok, true)
  assert.equal(project.workflow.status, 'running')
  assert.equal(project.workflow.round, 3)
  assert.equal(project.nodes.find((item) => item.id === 'blueprint').body, 'Frozen upstream contract')
  assert.deepEqual(autoReadyIds(project), ['synth'])

  finishNode(project, 'build', { body: 'Build R3' })
  finishNode(project, 'synth')
  finishNode(project, 'review', { body: 'pass' })
  finishNode(project, 'critic')

  const r3 = advanceGraphLoop(project)
  assert.equal(r3.transition, 'complete')
  assert.equal(project.workflow.status, 'complete')
})

test('FE-R8-1: band wrapping keeps agent target pairs together on the same row', () => {
  const nodes = [
    { id: 'lead', type: 'lead', title: 'Lead' },
    { id: 'task', type: 'record', title: 'Task' },
    { id: 'director', type: 'agent', title: 'Director' },
    { id: 'blueprint', type: 'record', title: 'Blueprint' },
    { id: 'visual', type: 'agent', title: 'Visual' },
    { id: 'editorial', type: 'agent', title: 'Editorial' },
    { id: 'visual-report', type: 'record', title: 'Visual Report' },
    { id: 'shell-report', type: 'record', title: 'Shell Report' },
    { id: 'synth', type: 'agent', title: 'Synth' },
    { id: 'build-report', type: 'record', title: 'Build Report' },
    { id: 'critic', type: 'agent', title: 'Critic' },
    { id: 'review', type: 'record', title: 'Review' },
  ]
  const edges = [
    { from: 'lead', to: 'task', role: 'source' },
    { from: 'task', to: 'director', role: 'source' },
    { from: 'director', to: 'blueprint', role: 'target' },
    { from: 'blueprint', to: 'visual', role: 'source' },
    { from: 'blueprint', to: 'editorial', role: 'source' },
    { from: 'visual', to: 'visual-report', role: 'target' },
    { from: 'editorial', to: 'shell-report', role: 'target' },
    { from: 'visual-report', to: 'synth', role: 'source' },
    { from: 'shell-report', to: 'synth', role: 'source' },
    { from: 'synth', to: 'build-report', role: 'target' },
    { from: 'build-report', to: 'critic', role: 'source' },
    { from: 'critic', to: 'review', role: 'target' },
    { from: 'review', to: 'synth', role: 'feedback' },
  ]
  const laid = layoutGraph(nodes, edges)
  const byId = new Map(laid.map((item) => [item.id, item]))
  for (const [agentId, outputId] of [
    ['director', 'blueprint'],
    ['visual', 'visual-report'],
    ['editorial', 'shell-report'],
    ['synth', 'build-report'],
    ['critic', 'review'],
  ]) {
    const agent = byId.get(agentId)
    const output = byId.get(outputId)
    assert.ok(output.x > agent.x, `${outputId} (${output.x}) should stay right of ${agentId} (${agent.x})`)
    assert.ok(output.x - agent.x <= 420, `${agentId} -> ${outputId} split across bands (${agent.x} -> ${output.x})`)
    assert.ok(Math.abs(output.y - agent.y) <= 120, `${agentId} -> ${outputId} drifted vertically (${agent.y} -> ${output.y})`)
  }
})
