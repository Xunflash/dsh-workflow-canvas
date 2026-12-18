import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, connectNodes, nodeInputHash, normalizeProject, splitAgentNodes, targetWriteReady } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { executeDeclarativeBehavior } from '../src/canvas/declarative-node.js'
import { compileAgentContext } from '../src/runtime/context.js'
import { advanceGraphLoop } from '../src/workflow/graph-loop-runtime.js'
import { admitWorkflowImport } from '../src/workflow/model.js'
import { captureRoundFeedback } from '../src/workflow/round-feedback.js'
import { resolveNodeType } from '../src/node-types.js'

const template = JSON.parse(await readFile(new URL('../templates/text-skill-evolution.orchestration.json', import.meta.url)))

test('split workers and transforms retain the subscribed scene on current and delayed edges', async () => {
  const definition = { id: 'scene-transform', group: 'text', autoRun: true,
    behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path: ['body'] }, outputs: { body: 'result' } } }
  const project = normalizeProject({ workflow: { enabled: true, mode: 'loop' }, nodeTypes: [definition], nodes: [
    { id: 'script', type: 'record', frozen: true, body: '## First\nAllowed\n## Second\nHidden' }, { id: 'parent', type: 'agent', dispatch: 'split', subscribe: ['scene-1'] },
    { id: 'first', type: 'record' }, { id: 'second', type: 'record' }, { id: 'reader', type: definition.id, subscribe: ['scene-1'] }],
  edges: [{ from: 'script', to: 'parent', role: 'source' }, { from: 'parent', to: 'first', role: 'target' }, { from: 'parent', to: 'second', role: 'target' },
    { from: 'script', to: 'reader', role: 'source' }, { from: 'script', to: 'reader', role: 'feedback' }] })
  const split = splitAgentNodes(project, 'parent').project
  for (const child of split.nodes.filter((node) => node.templateId === 'parent')) {
    assert.deepEqual(child.subscribe, ['scene-1'])
    assert.doesNotMatch(compileAgentContext(split, child).packet, /Hidden/)
  }
  project.workflow.previousRound = captureRoundFeedback(project)
  project.workflow.round = 2
  const node = project.nodes.at(-1)
  const context = compileAgentContext(project, node)
  assert.doesNotMatch(context.packet, /Hidden/)
  assert.equal((await executeDeclarativeBehavior(definition, { project, node, context })).body, '## First\nAllowed\n## First\nAllowed')
})

test('a shared writer checks explicit current and delayed sources for each write separately', () => {
  const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', round: 2, status: 'running', previousRound: { round: 1, values: [{ id: 'input', body: 'Previous' }] } }, nodes: [
    { id: 'input', type: 'record', status: 'generating', body: 'Unfinished' }, { id: 'writer', type: 'agent', context: { mode: 'explicit', nodeIds: ['input'] } },
    { id: 'delayed', type: 'record' }, { id: 'current', type: 'record' }],
  edges: [{ from: 'writer', to: 'current', role: 'target' }, { from: 'writer', to: 'delayed', role: 'target' }, { from: 'input', to: 'delayed', role: 'feedback' }] })
  const [input, writer, delayed, current] = project.nodes
  assert.deepEqual(autoReadyIds(project), ['writer'])
  assert.equal(targetWriteReady(project, writer.id, delayed.id), true)
  assert.equal(targetWriteReady(project, writer.id, current.id), false)
  assert.doesNotMatch(compileAgentContext(project, writer, [], delayed).packet, /Unfinished/)
  assert.match(compileAgentContext(project, writer, [], current).packet, /Unfinished/)
  project.edges.push({ from: input.id, to: delayed.id, role: 'source' })
  assert.deepEqual(autoReadyIds(project), [])
  input.status = 'done'
  assert.equal(targetWriteReady(project, writer.id, current.id), true)
  assert.equal(targetWriteReady(project, writer.id, delayed.id), true)
})

test('agent sources expose only selected written artifacts to current and previous-round transforms', async () => {
  const declaration = { id: 'collect-agent', group: 'text', autoRun: true,
    behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path: ['body'] }, outputs: { body: 'result' } } }
  const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', round: 1, maxRounds: 2 }, nodeTypes: [declaration], nodes: [
    { id: 'producer', type: 'agent', body: 'Instruction only' }, { id: 'first', type: 'record', body: 'First prior', output: { note: 'prior' } },
    { id: 'hidden', type: 'record', body: 'Hidden body', output: { note: 'Hidden data' } }, { id: 'reader', type: declaration.id }],
  edges: [{ from: 'producer', to: 'first', role: 'target' }, { from: 'producer', to: 'hidden', role: 'target' },
    { from: 'producer', to: 'reader', role: 'source' }, { from: 'producer', to: 'reader', role: 'feedback' }] })
  const [, first, , reader] = project.nodes
  project.workflow.previousRound = captureRoundFeedback(project)
  project.workflow.round = 2
  first.body = 'First current'
  first.output.note = 'current'
  for (const filtered of ['subscribe', 'exclude']) {
    reader.subscribe = filtered === 'subscribe' ? ['first'] : []
    reader.context.excludeNodeIds = filtered === 'exclude' ? ['hidden'] : []
    const context = compileAgentContext(project, reader)
    assert.doesNotMatch(context.packet, /Hidden body|Hidden data|Instruction only/)
    assert.deepEqual(context.manifest.sources[0].slotIds, ['first'])
    assert.deepEqual(context.manifest.feedback[0].slotIds, ['first'])
    for (const [path, expected] of [[['body'], 'First current\nFirst prior'], [['output', 'note'], 'current\nprior']]) {
      declaration.behavior.input.path = path
      assert.equal((await executeDeclarativeBehavior(declaration, { project, node: reader, context })).body, expected)
    }
  }
})

test('feedback reads the prior committed output, never a live future or an excluded dependency', async () => {
  const base = JSON.parse(await readFile(new URL('../templates/text-loop.orchestration.json', import.meta.url)))
  const input = normalizeProject(base)
  assert.equal(connectNodes(input, 'consumer', 'producer', 'source').error, 'cycle')
  const { project } = connectNodes(input, 'consumer', 'producer', 'feedback')
  const samePair = connectNodes(project, 'producer', 'consumer', 'feedback')
  assert.deepEqual(normalizeProject(samePair.project).edges.filter((edge) => edge.from === 'producer' && edge.to === 'consumer').map((edge) => edge.role), ['source', 'feedback'])
  project.workflow.status = 'running'
  const [seed, producer, consumer] = project.nodes
  producer.context = { mode: 'explicit', nodeIds: [seed.id, consumer.id] }
  let context = compileAgentContext(project, producer)
  assert.deepEqual(context.manifest.sources.map((source) => source.id), ['brief'])
  assert.equal(context.manifest.feedback, undefined)
  assert.deepEqual(autoReadyIds(project), ['producer'])
  for (const node of [producer, consumer]) {
    Object.assign(node, { status: 'done', body: `finished ${node.id}`, output: { result: { value: node.id } } })
    node.inputHash = nodeInputHash(project, node).hash
  }
  assert.equal(advanceGraphLoop(project).transition, 'next-round')
  consumer.output = { result: { value: 'LIVE' } }
  consumer.body = 'LIVE'
  consumer.status = 'error'
  context = compileAgentContext(project, producer)
  assert.doesNotMatch(context.packet, /LIVE/)
  assert.match(context.packet, /finished consumer/)
  assert.deepEqual(context.manifest.feedback.map(({ id, round }) => [id, round]), [['consumer', 1]])
  const value = await executeDeclarativeBehavior(resolveNodeType(producer.type, project), { node: producer, project, context })
  assert.equal(value.body, 'Prepared: Reusable input\nfinished consumer')
  producer.context.excludeNodeIds = ['consumer']
  assert.equal(compileAgentContext(project, producer).manifest.feedback, undefined)
  seed.body = ''
  assert.deepEqual(autoReadyIds(project), [])
  assert.equal(admitWorkflowImport({ ...project, workflow: {} }).error, 'feedback-requires-graph-loop')
})

test('text skill experiment uses ordinary child writes, reopens after a round-two fault and replays from seed', { timeout: 45000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-text-evolution-'))
  const previousProfile = process.env.DSH_PROFILE_DIR
  const previousFetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const forbidden = []
  globalThis.fetch = async () => { forbidden.push('network'); throw new Error('Network prohibited') }
  const owner = { id: 'text-evolution-owner', session: { id: 'text-evolution-owner', header: { id: 'text-evolution-owner', cwd: root, agentPreset: 'theater' }, append() {} } }
  const children = new Map([[owner.id, owner]])
  const writes = []
  const failures = []
  let inject = true
  const registry = { get: (id) => children.get(id), async create(options) {
    const events = []
    const tools = new Map()
    const child = { id: options.sessionId, status: 'idle', session: { id: options.sessionId, header: { id: options.sessionId, ...options.meta }, append(type, data) { events.push({ type, data }) }, snapshotEvents: () => events },
      ctx: { systemPrompt: { section() {} }, get: () => ({ register(tool) { tools.set(tool.name, tool) }, guard() {}, restrict() {} }) },
      followup(message) {
        child.status = 'running'
        queueMicrotask(async () => {
          const { project, node } = child.ctx.__aitBox.target
          const round = project.workflow.round
          const packet = JSON.stringify(message)
          let reason = { kind: 'completed' }
          try {
            assert.equal(tools.has('write_file'), false)
            if (node.id === 'candidate') {
              assert.equal(packet.includes('PREVIOUS ROUND OUTPUT'), round > 1)
              if (round > 1) for (const id of ['candidate', 'verdict']) assert.match(packet, new RegExp(`${id}@${round - 1}`))
              if (round === 2 && inject) { inject = false; reason = { kind: 'error', error: 'injected-feedback-fault' }; return }
            } else {
              assert.match(packet, new RegExp(`candidate@${round}`))
              if (node.id === 'verdict') assert.match(packet, new RegExp(`sample@${round}`))
            }
            const result = await tools.get('edit_node').execute({ body: `${node.id}@${round}` })
            assert.equal(result.ok, true, JSON.stringify(result))
            writes.push([project.id, node.id, round])
          } catch (error) { failures.push(error); reason = { kind: 'error', error: error.message } }
          finally { events.push({ type: 'turn/end', data: { reason } }); child.status = 'idle' }
        })
      },
    }
    options.setup(child.ctx, child)
    children.set(child.id, child)
    return { agent: child, async dispose() {} }
  } }
  const open = () => {
    const theater = createTheater({ get: (name) => name === 'agents' ? registry : undefined }, createStore(), createExtensions())
    theater.rememberLead(owner)
    return theater
  }
  let theater = open()
  const wait = async (id, ready) => {
    const deadline = Date.now() + 15000
    let status
    while (Date.now() < deadline) {
      if (failures.length) throw failures[0]
      status = await theater.workflowStatus(id, owner.id)
      if (ready(status)) return status
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail(JSON.stringify({ status, writes }))
  }
  try {
    const listed = await theater.listTemplates()
    assert.ok(listed.templates.some((item) => item.id === 'text-skill-evolution'))
    const imported = await theater.importOrchestration(template, '', owner.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.evolution, undefined)
    const id = imported.project.id
    const fault = await wait(id, (state) => state.nodes.some((node) => node.error === 'injected-feedback-fault' && node.resumeAt))
    assert.equal(fault.execution.capabilityId, 'graph-loop')
    assert.equal(fault.workflow.round, 2)
    const snapshot = fault.workflow.previousRound
    assert.deepEqual(snapshot.values.map((value) => value.body), ['candidate@1', 'verdict@1'])
    await theater.dispose()
    theater = open()
    assert.deepEqual((await theater.workflowStatus(id, owner.id)).workflow.previousRound, snapshot)
    const done = await wait(id, (state) => state.workflow.status === 'complete')
    const exported = (await theater.exportOrchestration(id, '', owner.id)).orchestration
    assert.deepEqual(exported.workflow, template.workflow)
    assert.deepEqual(exported.edges.filter((edge) => edge.role === 'feedback'), template.edges.filter((edge) => edge.role === 'feedback'))
    const replay = await theater.importOrchestration(exported, '', owner.id)
    assert.equal(replay.ok, true, JSON.stringify(replay))
    const again = await wait(replay.project.id, (state) => state.workflow.status === 'complete')
    assert.notEqual(again.workflow.executionId, done.workflow.executionId)
    const expected = [1, 2, 3].flatMap((round) => ['candidate', 'sample', 'verdict'].map((target) => [target, round]))
    for (const projectId of [id, replay.project.id]) assert.deepEqual(writes.filter(([written]) => projectId === written).map(([, ...step]) => step), expected)
    assert.deepEqual((await theater.exportOrchestration(replay.project.id, '', owner.id)).orchestration, exported)
    assert.deepEqual(forbidden, [])
  } finally {
    await theater.dispose()
    globalThis.fetch = previousFetch
    if (previousProfile == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfile
    await rm(root, { recursive: true, force: true })
  }
})
