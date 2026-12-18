import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { nodeInputHash } from '../src/logic.js'
import { toolDefinition } from '../index.js'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { loadCanvas } from '../src/workspace.js'

const execFileAsync = promisify(execFile)

const ACTIONS = [
  'list_projects',
  'get_project',
  'get_skill',
  'preview',
  'capabilities',
  'create_project',
  'upsert_node',
  'upsert_nodes',
  'patch_nodes',
  'delete_node',
  'assign_skills',
  'connect',
  'disconnect',
  'generate',
  'poll_video',
  'message',
  'discuss',
  'configure_workflow',
  'workflow_status',
  'workflow_control',
  'report_diagnostic',
  'list_templates',
  'instantiate_template',
  'export_orchestration',
  'import_orchestration',
  'compile_graphdown',
  'export_graphdown',
  'compile_python',
  'export_python',
]

function modelText(tool, args, value) {
  const rendered = tool.output.render(args, value)
  assert.equal(rendered.length, 1)
  assert.equal(rendered[0].type, 'text')
  const parsed = JSON.parse(rendered[0].text)
  assert.equal(typeof parsed, 'object')
  return parsed
}

async function setup(settings = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ai-theater-tools-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = dir
  const calls = []
  const llm = {
    listProviders() {
      return [{ id: 'mock', name: 'Mock' }]
    },
    async listModels() {
      return [{ id: 'mock-text', name: 'Mock Text' }]
    },
    async resolveModelInfo() {
      return { reasoning: { efforts: [{ id: 'low', name: 'Low' }] } }
    },
    async *stream(request) {
      calls.push(request)
      const system = String(request.system || '')
      const packet = JSON.stringify(request.messages || '')
      const text = system.includes('出口事实')
        ? (settings.exitText || '{"exit":""}')
        : /类型: (script|direction|outline)/.test(packet)
          ? (settings.bodyText || '{"body":"第一场\\n甲：你好。"}')
          : (settings.compilerText || '{"prompt":"编译后的画面","intent":"两人见面","subscribe":[]}')
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const ctx = {
    userQuestions: settings.userQuestions,
    agents: settings.workspace ? {
      get(id) {
        if (id !== 'session-workspace') return undefined
        return { session: { header: { cwd: settings.workspace } } }
      },
    } : settings.agents,
    get(name) {
      if (name === 'agents' && settings.agents) return settings.agents
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text', reasoningEffort: 'low' }) }
      if (name === 'userQuestions') return settings.userQuestions
      return undefined
    },
  }
  const store = createStore({ apiKey: 'test-key', baseUrl: 'http://127.0.0.1:9/v1' })
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  const tool = toolDefinition(theater)
  return {
    calls,
    dir,
    store,
    theater,
    extensions,
    tool,
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('generic extension templates instantiate inert graphs and run through the shared workflow controls', async () => {
  const harness = await setup()
  try {
    let started = 0
    harness.extensions.registerWorkflowCapability({ id: 'test-flow-capability', title: 'Reviewed iteration', skill: 'test-flow' }, {
      matches: (project) => project.workflow?.enabled === true,
      status: (project) => ({ capabilityId: 'test-flow-capability', status: project.templateDraft ? 'draft' : 'running', controls: project.templateDraft ? [{ action: 'start', confirmation: { message: 'workflowStartWarning' } }] : [] }),
      async control() { started += 1; return { ok: true } },
    })
    harness.extensions.registerWorkflowTemplate({ id: 'test-reviewed-graph', version: 1, title: 'Reviewed iteration', capabilityId: 'test-flow-capability' },
      async (input) => ({ nodes: [{ id: 'review-brief', type: 'record', title: input.goal, body: 'Derived from the user request.' }], edges: [], workflow: { enabled: false } }))

    const listed = await harness.theater.listTemplates()
    assert.ok(listed.templates.some((template) => template.id === 'test-reviewed-graph'))
    assert.ok(listed.capabilities.some((capability) => capability.id === 'test-flow-capability'))
    const created = await harness.theater.instantiateTemplate('test-reviewed-graph', { goal: 'Improve scene continuity' }, '')
    assert.equal(created.ok, true, JSON.stringify(created))
    assert.equal(created.project.templateDraft, false)
    assert.equal(created.project.autoRun, true)
    assert.notEqual(created.project.workflow.status, 'paused')
    assert.equal(created.project.execution.capabilityId, 'test-flow-capability')
    assert.equal(created.project.execution.status, 'running')
    assert.deepEqual(created.project.execution.controls, [])
    assert.equal(created.project.nodes.some((node) => node.type === 'evolution'), false)
    assert.equal(created.project.nodes.some((node) => node.videoRequestId || node.status === 'generating' || node.media), false)
    assert.equal(started, 0)
    assert.deepEqual(harness.calls, [])
    const refused = await harness.theater.workflowControl(created.project.id, 'start')
    assert.equal(refused.error, 'workflow-action-unsupported')
    assert.equal(started, 0)
    const confirmed = await harness.theater.workflowControl(created.project.id, 'start', { confirmed: true })
    assert.equal(confirmed.error, 'workflow-action-unsupported')
    assert.equal(started, 0)
    assert.equal(confirmed.execution.status, 'running')
    assert.deepEqual(harness.calls, [])
  } finally { await harness.close() }
})

test('capability methods stay paired with their protocol without overwriting workspace skill customizations', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'canvas-custom-method-'))
  const localFile = path.join(workspace, '.agents/skills/canvas-dev-loop/SKILL.md')
  const localBody = '---\nname: canvas-dev-loop\ndescription: Local customization.\n---\nStop after creating the team.'
  await mkdir(path.dirname(localFile), { recursive: true })
  await writeFile(localFile, localBody)
  const h = await setup({ workspace })
  const exec = { agent: { id: 'session-workspace', session: { header: { cwd: workspace } } } }
  try {
    const local = await h.tool.execute({ action: 'get_skill', skill: 'canvas-dev-loop' }, exec)
    assert.equal(local.skill.body, localBody)
    const paired = await h.tool.execute({ action: 'get_skill', capabilityId: 'review-loop' }, exec)
    assert.equal(paired.ok, true)
    assert.equal(paired.capabilityId, 'review-loop')
    assert.equal(paired.skill.name, 'theater-canvas')
    assert.match(paired.skill.body, /General Tasks & Checks/)
    const generic = await h.tool.execute({ action: 'get_skill', capabilityId: 'graph-loop' }, exec)
    assert.equal(generic.ok, true)
    assert.match(generic.skill.body, /feedback/)
    assert.notEqual(paired.skill.body, localBody)
    assert.equal(await readFile(localFile, 'utf8'), localBody)
    assert.equal((await h.tool.execute({ action: 'get_skill', capabilityId: 'review-loop', skill: 'short-drama' }, exec)).error, 'workflow-skill-mismatch')
    assert.equal((await h.tool.execute({ action: 'get_skill', capabilityId: 'missing-provider' }, exec)).error, 'workflow-capability-unavailable')
    const off = h.extensions.registerWorkflowCapability({ id: 'third-party-method', skill: 'custom-method' }, {
      status: () => ({}), control: () => ({ ok: true }), readSkill: (name) => ({ name, body: 'Provider-specific orchestration.' }),
    })
    assert.equal((await h.tool.execute({ action: 'get_skill', capabilityId: 'third-party-method' }, exec)).skill.body, 'Provider-specific orchestration.')
    off()
    assert.equal((await h.tool.execute({ action: 'get_skill', capabilityId: 'third-party-method' }, exec)).error, 'workflow-capability-unavailable')
  } finally {
    await h.close()
    await rm(workspace, { recursive: true, force: true })
  }
})

test('a protected extension cannot be reconfigured through the legacy review-loop controller', async () => {
  const h = await setup()
  try {
    h.extensions.registerWorkflowCapability({ id: 'protected-method' }, {
      status: () => ({ status: 'ready', controls: [] }), control: () => ({ ok: true }), policy: () => ({ lockGraph: true }),
    })
    h.extensions.registerWorkflowTemplate({ id: 'protected-template', capabilityId: 'protected-method' }, () => ({ nodes: [], edges: [], capabilityState: { stage: 'ready' } }))
    const { project } = await h.theater.instantiateTemplate('protected-template', {})
    const result = await h.tool.execute({ action: 'configure_workflow', projectId: project.id, workflow: { enabled: false } })
    assert.equal(result.error, 'workflow-control-required')
    const current = await h.tool.execute({ action: 'get_project', projectId: project.id })
    assert.equal(current.project.execution.graphLocked, true)
    assert.equal(current.project.execution.status, 'ready')
  } finally { await h.close() }
})

test('lead discovery loads a matching skill on demand and material imports become readable frozen canvas inputs', { timeout: 60000 }, async () => {
  const h = await setup()
  let clipDir = ''
  try {
    const capabilities = await h.tool.execute({ action: 'capabilities' })
    assert.ok(capabilities.skills.some((skill) => skill.name === 'workflow-builder'))
    assert.ok(capabilities.extensions.workflowCapabilities.some((capability) => capability.id === 'graph-loop'))
    const method = await h.tool.execute({ action: 'get_skill', skill: 'workflow-builder' })
    assert.equal(method.skill.name, 'workflow-builder')
    assert.match(method.skill.body, /compile_graphdown/)
    assert.equal((await h.tool.execute({ action: 'get_skill', skill: '../secret' })).error, 'skill-not-found')
    const state = await h.theater.createProject('User materials')
    clipDir = await mkdtemp(path.join(tmpdir(), 'canvas-material-clip-'))
    const clipFile = path.join(clipDir, 'reference.mp4')
    await execFileAsync('ffmpeg', [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=gray:size=64x64:rate=10:duration=1',
      '-an',
      '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p',
      clipFile,
    ])
    const imported = await h.theater.importCanvasMedia(await readFile(clipFile), { projectId: state.project.id, name: 'reference.mp4' })
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const full = await h.tool.execute({ action: 'get_project', projectId: state.project.id, nodeId: imported.node.id })
    assert.equal(full.nodes[0].title, 'reference.mp4')
    assert.equal(full.nodes[0].frozen, true)
    assert.equal(full.nodes[0].media.id, imported.media.id)
    const rejectedImport = await h.theater.importCanvasMedia(Buffer.from('not-a-valid-media-file'), { projectId: state.project.id, name: 'stub.bin' })
    assert.ok(rejectedImport == null || rejectedImport.error === 'unsupported-media', JSON.stringify(rejectedImport))
    assert.notEqual(rejectedImport?.ok, true)
    const listed = await h.tool.execute({ action: 'get_project', projectId: state.project.id })
    assert.equal(listed.nodes.some((node) => node.title === 'stub.bin'), false)
    assert.equal(h.calls.length, 0, 'uploads must not ask a model to generate or evaluate')
  } finally {
    await h.close()
    if (clipDir) await rm(clipDir, { recursive: true, force: true })
  }
})

async function settle(tool, nodeId) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const view = await tool.execute({ action: 'get_project', nodeId })
    const node = view.nodes?.[0]
    if (node && (node.status === 'done' || node.status === 'error')) return node
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`node ${nodeId} did not finish`)
}

async function waitNode(harness, nodeId) {
  const started = await harness.theater.startGenerate(undefined, nodeId)
  assert.equal(started.ok, true, JSON.stringify(started))
  assert.equal(started.accepted, true)
  return settle(harness.tool, nodeId)
}

test('theater_canvas is the only canvas tool and exposes every action', async () => {
  const harness = await setup()
  try {
    assert.equal(harness.tool.name, 'theater_canvas')
    assert.deepEqual(harness.tool.parameters.properties.action.enum, ACTIONS)
    assert.deepEqual(harness.tool.parameters.required, ['action'])
    const result = await harness.tool.execute({ action: 'capabilities' })
    const seen = modelText(harness.tool, { action: 'capabilities' }, result)
    assert.equal(seen.ok, true)
    assert.equal(seen.extensions.team, 'channel')
    assert.equal(seen.extensions.skills, 'nodes')
    assert.match(seen.message, /持久通信频道/)
    assert.doesNotMatch(seen.message, /接入官方智能体团队/)
    assert.doesNotMatch(seen.message, /预留/)
  } finally {
    await harness.close()
  }
})

test('canvas actions create, read, link, and remove nodes without touching another project', async () => {
  const harness = await setup()
  try {
    const created = await harness.tool.execute({ action: 'create_project', title: '核对项目' })
    const createdSeen = modelText(harness.tool, { action: 'create_project' }, created)
    const projectId = createdSeen.activeProjectId
    assert.equal(createdSeen.projects.find((item) => item.id === projectId).title, '核对项目')
    assert.equal(createdSeen.message.includes('test-key'), false)

    const script = await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'scriptnode01', type: 'record', title: '开场', prompt: '写一场见面', x: 10, y: 20 },
    })
    const scriptSeen = modelText(harness.tool, { action: 'upsert_node' }, script)
    assert.equal(scriptSeen.node.id, 'scriptnode01')
    assert.equal(scriptSeen.node.promptExcerpt, '写一场见面')
    const draft = await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'draftnode01', type: 'record', title: '定妆', prompt: '一张见面的画面' },
    })
    assert.equal(draft.node.id, 'draftnode01')

    const linked = await harness.tool.execute({ action: 'connect', from: 'scriptnode01', to: 'draftnode01' })
    assert.equal(linked.ok, true)
    assert.equal(linked.edge.from, 'scriptnode01')
    assert.equal(linked.edge.role, 'source')
    assert.equal(linked.project.edgeCount, 3)
    const edgeId = linked.edge.id
    const cycle = await harness.tool.execute({ action: 'connect', from: 'draftnode01', to: 'scriptnode01' })
    assert.equal(cycle.ok, false)
    assert.equal(cycle.error, 'cycle')
    assert.equal(modelText(harness.tool, { action: 'connect' }, cycle).message, 'cycle')

    const full = await harness.tool.execute({ action: 'get_project' })
    const fullSeen = modelText(harness.tool, { action: 'get_project' }, full)
    assert.equal(fullSeen.nodes.length, 4)
    assert.equal(fullSeen.edges.length, 3)
    const one = await harness.tool.execute({ action: 'get_project', nodeId: 'draftnode01' })
    assert.equal(one.nodes.length, 1)
    assert.equal(one.nodes[0].prompt, '一张见面的画面')
    const missing = await harness.tool.execute({ action: 'get_project', nodeId: 'draftnode99' })
    assert.equal(missing.ok, false)
    assert.equal(missing.error, 'no-node')
    assert.equal(missing.nodes.length, 4)

    const preview = await harness.tool.execute({ action: 'preview', nodeId: 'draftnode01' })
    const previewSeen = modelText(harness.tool, { action: 'preview' }, preview)
    assert.match(previewSeen.prompt, /一张见面的画面/)
    assert.equal(previewSeen.plan.kind, 'text')
    assert.equal(previewSeen.plan.endpoint, 'llm.stream')

    const other = await harness.tool.execute({ action: 'create_project', title: '另一个项目' })
    const otherId = other.activeProjectId
    const missed = await harness.tool.execute({
      action: 'upsert_node',
      projectId: 'missing-project',
      node: { id: 'shouldnotrun', type: 'record', prompt: '不要写到任何项目' },
    })
    assert.equal(missed.ok, false)
    assert.equal(missed.error, 'no-node')
    const missedSeen = modelText(harness.tool, { action: 'upsert_node' }, missed)
    assert.equal(missedSeen.error, 'no-node')
    assert.equal(missedSeen.message, 'no-node')
    const listed = await harness.tool.execute({ action: 'list_projects' })
    assert.equal(listed.projects.find((item) => item.id === projectId).nodeCount, 4)
    assert.equal(listed.projects.find((item) => item.id === otherId).nodeCount, 2)

    const removedEdge = await harness.tool.execute({ action: 'disconnect', projectId, edgeId })
    assert.equal(removedEdge.project.edgeCount, 2)
    const removedNode = await harness.tool.execute({ action: 'delete_node', projectId, nodeId: 'draftnode01' })
    assert.equal(removedNode.project.nodeCount, 3)
    const wrongDelete = await harness.tool.execute({ action: 'delete_node', projectId: otherId, nodeId: 'scriptnode01' })
    assert.equal(wrongDelete.ok, true)
    assert.equal(wrongDelete.project.nodeCount, 2)
    const after = await harness.tool.execute({ action: 'get_project', projectId })
    assert.equal(after.nodes.length, 3)
    assert.equal(after.nodes.some((node) => node.id === 'scriptnode01'), true)
    assert.equal(after.nodes.some((node) => node.type === 'lead'), true)
  } finally {
    await harness.close()
  }
})

test('an explicit start leaves the consumer waiting for its unfinished source', async () => {
  const harness = await setup({ compilerText: '不是 JSON' })
  const removeType = harness.extensions.registerNodeType({ id: 'step-runner', group: 'text', executor: 'step-runner', autoRun: true })
  let called = false
  const removeExec = harness.extensions.registerNodeExecutor('step-runner', () => { called = true; return { ok: true, body: 'ran' } })
  try {
    await harness.tool.execute({ action: 'create_project', title: '依赖核对' })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', type: 'record', prompt: '一场雨', frozen: true } })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'stepnode001', type: 'step-runner', prompt: '雨夜' } })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'stepnode002', type: 'step-runner', prompt: '她走进雨里' } })
    await harness.tool.execute({ action: 'connect', from: 'scriptnode01', to: 'stepnode001' })
    await harness.tool.execute({ action: 'connect', from: 'stepnode001', to: 'stepnode002' })
    const waiting = await harness.theater.startGenerate(undefined, 'stepnode002')
    assert.equal(waiting.error, 'workflow-dependency-not-ready')
    assert.equal(called, false)
    const script = await harness.tool.execute({ action: 'get_project', nodeId: 'scriptnode01' })
    const mid = await harness.tool.execute({ action: 'get_project', nodeId: 'stepnode001' })
    const tail = await harness.tool.execute({ action: 'get_project', nodeId: 'stepnode002' })
    assert.equal(script.nodes[0].status, 'idle')
    assert.equal(mid.nodes[0].status, 'idle')
    assert.equal(tail.nodes[0].status, 'idle')
    assert.equal(tail.nodes[0].error, '')
  } finally {
    removeExec()
    removeType()
    await harness.close()
  }
})

test('a new node links its upstream, stacks with its layer, and receives the assigned skill', async () => {
  const harness = await setup()
  const removeType = harness.extensions.registerNodeType({ id: 'draft-card', group: 'media', executor: 'draft-card', autoRun: true })
  try {
    await harness.tool.execute({ action: 'create_project', title: '排布' })
    const assigned = await harness.tool.execute({ action: 'assign_skills', assignments: [{ type: 'draft-card', skills: ['clear-expression'] }] })
    assert.deepEqual(assigned.assignments['draft-card'], ['clear-expression'])
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', type: 'record', title: '剧本', body: '第1场' } })
    const first = await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'draftnode01', type: 'draft-card', title: '甲', prompt: '甲', upstream: [{ id: 'scriptnode01', role: 'source' }] },
    })
    assert.equal(first.edges.some((edge) => edge.from === 'scriptnode01' && edge.role === 'source'), true)
    assert.equal(first.edges.some((edge) => edge.role === 'skill' && edge.to === 'draftnode01'), true)
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'agentnode001', type: 'agent', title: '写稿' } })
    await harness.tool.execute({ action: 'connect', from: 'agentnode001', to: 'draftnode01', role: 'target' })
    const wired = await harness.tool.execute({ action: 'get_project' })
    assert.equal(wired.edges.some((edge) => edge.role === 'skill' && edge.to === 'agentnode001'), true)
    assert.equal(wired.edges.some((edge) => edge.role === 'skill' && edge.to === 'draftnode01'), true)
    const skill = wired.nodes.find((node) => node.type === 'skill' && node.title === 'clear-expression')
    assert.equal(skill.folderId, '')
    assert.equal(wired.nodes.filter((node) => node.type === 'skill' && node.title === 'clear-expression').length, 1)
    assert.equal(wired.edges.filter((edge) => edge.role === 'skill' && edge.from === skill.id && edge.to === 'agentnode001').length, 1)
    await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'draftnode02', type: 'draft-card', title: '乙', prompt: '乙', upstream: [{ id: 'scriptnode01', role: 'source' }] },
    })
    const left = await harness.tool.execute({ action: 'get_project', nodeId: 'scriptnode01' })
    const alpha = await harness.tool.execute({ action: 'get_project', nodeId: 'draftnode01' })
    const beta = await harness.tool.execute({ action: 'get_project', nodeId: 'draftnode02' })
    assert.ok(alpha.nodes[0].x > left.nodes[0].x)
    assert.equal(alpha.nodes[0].x, beta.nodes[0].x)
    assert.notEqual(alpha.nodes[0].y, beta.nodes[0].y)
  } finally {
    removeType()
    await harness.close()
  }
})

test('generate runs custom executors and rejects unknown tool actions cleanly', async () => {
  const harness = await setup()
  const removeType = harness.extensions.registerNodeType({ id: 'custom-render', group: 'media', executor: 'custom-render', autoRun: true })
  const removeExec = harness.extensions.registerNodeExecutor('custom-render', () => ({ ok: true, media: { id: 'media-test-000001', kind: 'image', mime: 'image/png' } }))
  try {
    await harness.tool.execute({ action: 'create_project', title: '生成核对' })
    await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'scriptnode01', type: 'record', provider: 'mock', model: 'mock-text', prompt: '写一场见面' },
    })
    const script = await waitNode(harness, 'scriptnode01')
    assert.equal(script.status, 'error')
    assert.equal(script.error, 'empty-output')
    assert.equal(script.attempts, 1)
    assert.equal(String(script.body || '').trim(), '')
    assert.equal(harness.calls.length, 0)

    await harness.tool.execute({
      action: 'upsert_node',
      node: { id: 'rendernode01', type: 'custom-render', prompt: '一张见面的画面' },
    })
    const rendered = await waitNode(harness, 'rendernode01')
    assert.equal(rendered.status, 'done')
    assert.equal(rendered.media.id, 'media-test-000001')

    const unknown = await harness.tool.execute({ action: 'not_a_tool' })
    assert.equal(unknown.ok, false)
    assert.equal(unknown.error, 'bad-action')
  } finally {
    removeExec()
    removeType()
    await harness.close()
  }
})

test('a new canvas centers the lead and gives it one outlet', async () => {
  const harness = await setup()
  try {
    await harness.tool.execute({ action: 'create_project', title: '成批' })
    const opened = await harness.tool.execute({ action: 'get_project' })
    const listed = opened.nodes.find((node) => node.type === 'lead')
    const lead = (await harness.tool.execute({ action: 'get_project', nodeId: listed.id })).nodes[0]
    const skill = opened.nodes.find((node) => node.title === 'theater-canvas')
    const skillNode = (await harness.tool.execute({ action: 'get_project', nodeId: skill.id })).nodes[0]
    assert.equal(lead.title, '主智能体')
    assert.ok(lead.x < 700)
    assert.ok(skillNode.x < lead.x)
    assert.equal(opened.edges.some((edge) => edge.from === skill.id && edge.to === lead.id && edge.role === 'skill'), true)
    const batch = await harness.tool.execute({
      action: 'upsert_nodes',
      nodes: [
        { id: 'outlinenode1', type: 'record', title: '原文', prompt: '一场见面' },
        { id: 'scriptnode01', type: 'record', title: '剧本', upstream: [{ id: 'outlinenode1', role: 'source' }] },
        { id: 'agentnode001', type: 'agent', title: '写剧本', upstream: [{ id: 'outlinenode1', role: 'source' }] },
      ],
    })
    assert.equal(batch.ok, true)
    assert.equal(batch.nodes.length, 3)
    const full = await harness.tool.execute({ action: 'get_project' })
    assert.equal(full.edges.filter((edge) => edge.from === lead.id).length, 1)
    assert.equal(full.edges.some((edge) => edge.from === lead.id && edge.to === 'outlinenode1' && edge.role === 'source'), true)
    assert.equal(full.edges.some((edge) => edge.from === 'outlinenode1' && edge.to === 'scriptnode01'), true)
    const extra = await harness.tool.execute({ action: 'connect', from: lead.id, to: 'scriptnode01' })
    assert.equal(extra.ok, false)
    assert.equal(extra.error, 'lead-line')
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'sidenode009', type: 'record', title: '旁路', prompt: '一张' } })
    const inward = await harness.tool.execute({ action: 'connect', from: 'sidenode009', to: lead.id })
    assert.equal(inward.ok, false)
    assert.equal(inward.error, 'lead-skill')
    const preview = await harness.tool.execute({ action: 'preview', nodeId: skill.id })
    assert.match(preview.prompt, /upsert_nodes/)
    const script = (await harness.tool.execute({ action: 'get_project', nodeId: 'scriptnode01' })).nodes[0]
    const outline = (await harness.tool.execute({ action: 'get_project', nodeId: 'outlinenode1' })).nodes[0]
    assert.ok(outline.x > lead.x)
    assert.ok(script.x > outline.x)
  } finally {
    await harness.close()
  }
})

test('a rewrite of several finished nodes still saves when continue is not chosen', async () => {
  const asked = []
  const harness = await setup({
    userQuestions: {
      async ask(request) {
        asked.push(request.questions[0].question)
        return { answers: [{ id: 'rewrite', selected: ['取消'] }] }
      },
    },
  })
  try {
    await harness.tool.execute({ action: 'create_project', title: '门槛' })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', type: 'record', title: '剧本', body: '第一场' } })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'agentimage01', type: 'agent', title: '身份图', upstream: [{ id: 'scriptnode01', role: 'source' }] } })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'targetnode01', type: 'record', title: '沈阙', prompt: '书生', upstream: [{ id: 'agentimage01', role: 'target' }] } })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'targetnode02', type: 'record', title: '崔守拙', prompt: '掌案', upstream: [{ id: 'agentimage01', role: 'target' }] } })
    await harness.store.update((data) => {
      const project = data.projects[data.activeProjectId]
      for (const node of project.nodes) {
        if (['scriptnode01', 'targetnode01', 'targetnode02'].includes(node.id)) node.status = 'done'
        if (['targetnode01', 'targetnode02'].includes(node.id)) node.body = '已完成'
      }
      const agent = project.nodes.find((node) => node.id === 'agentimage01')
      agent.status = 'done'
      agent.inputHash = nodeInputHash(project, agent).hash
    })
    const saved = await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', body: '改过的第一场' } })
    assert.equal(saved.ok, true, JSON.stringify(saved))
    assert.notEqual(saved.error, 'cancelled')
    assert.equal(asked.length, 1)
    assert.match(asked[0], /沈阙/)
    assert.match(asked[0], /崔守拙/)
    const script = (await harness.tool.execute({ action: 'get_project', nodeId: 'scriptnode01' })).nodes[0]
    assert.equal(script.body, '改过的第一场')
  } finally {
    await harness.close()
  }
})

test('drafting uses a tool protocol or JSON, and a long packet is sent whole', async () => {
  const harness = await setup()
  try {
    await harness.theater.updateSettings({ runMode: 'manual' })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', type: 'record', title: '短稿', prompt: '写盖印' } })
    const done = await waitNode(harness, 'scriptnode01')
    assert.equal(done.status, 'error')
    assert.equal(done.error, 'empty-output')
    assert.equal(done.attempts, 1)
    assert.equal(String(done.body || '').trim(), '')
    assert.equal(harness.calls.length, 0)
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'sourcenode01', type: 'record', title: '长文', body: '尾'.repeat(25000) } })
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode02', type: 'record', title: '很长', prompt: '写', upstream: [{ id: 'sourcenode01', role: 'source' }] } })
    const started = await harness.theater.startGenerate(undefined, 'scriptnode02')
    assert.equal(started.ok, true, JSON.stringify(started))
    const drafted = await settle(harness.tool, 'scriptnode02')
    assert.equal(drafted.status, 'error')
    assert.equal(drafted.error, 'empty-output')
    assert.equal(drafted.attempts, 1)
    assert.equal(String(drafted.body || '').trim(), '')
    assert.equal(harness.calls.length, 0)
  } finally {
    await harness.close()
  }
})

test('a tool-backed draft is told to write the node, not to return JSON', async () => {
  const seen = []
  const events = []
  const child = {
    status: 'idle',
    followup(message) {
      seen.push(JSON.stringify(message))
      this.status = 'running'
      setTimeout(() => {
        events.push({ type: 'assistant/message', data: { message: { content: '{"body":"第一场\\n甲：你好。"}' } } })
        this.status = 'idle'
      }, 350)
    },
    session: {
      header: { id: 'session-child-tool', createdAt: 1 },
      appended: [],
      append(type, data) { this.appended.push({ type, data }) },
      snapshotEvents: () => events,
    },
  }
  const parent = { id: 'session-tool', session: { id: 'session-tool', header: { id: 'session-tool' }, appended: [], append(type, data) { this.appended.push({ type, data }) }, snapshotEvents: () => [] } }
  const agents = {
    get(id) {
      if (id !== 'session-tool') return undefined
      return parent
    },
    async create() {
      return { agent: child, dispose: async () => {} }
    },
  }
  const harness = await setup({ agents })
  parent.session.header.cwd = harness.dir
  try {
    await harness.theater.updateSettings({ runMode: 'manual' }, 'session-tool')
    await harness.tool.execute({ action: 'upsert_node', node: { id: 'scriptnode01', type: 'record', title: '短稿', prompt: '写盖印' } }, { agent: parent })
    const projectId = (await harness.theater.state('session-tool')).activeProjectId
    const result = await harness.theater.generate(projectId, 'scriptnode01', 'session-tool')
    assert.equal(result.ok, true)
    assert.equal(harness.calls.length, 0)
    assert.match(seen[0], /使用 edit_node 写回当前节点/)
    assert.equal(seen[0].includes('没有工具'), false)
    assert.deepEqual(child.session.appended[0], { type: 'subagent/descriptor', data: { version: 3, mode: 'continuable', provider: 'dsh-workflow-canvas', label: '短稿', agentProvider: 'mock', agentModel: 'mock-text', agentReasoningEffort: 'low' } })
    assert.equal(parent.session.appended[0].type, 'subagent/catalog')
    assert.equal(parent.session.appended[0].data.childId, 'session-child-tool')
    assert.equal(parent.session.appended[0].data.mode, 'continuable')
  } finally {
    await harness.close()
  }
})

test('a workspace canvas keeps manual after rename and reload', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'ai-theater-manual-'))
  const harness = await setup({ workspace })
  try {
    const sessionId = 'session-workspace'
    const manual = await harness.theater.updateSettings({ runMode: 'manual' }, sessionId)
    assert.equal(manual.ok, true)
    assert.equal(manual.settings.runMode, 'manual')
    const renamed = await harness.theater.renameProject(manual.projectId, '试片', sessionId)
    assert.equal(renamed.settings.runMode, 'manual')
    assert.equal(renamed.projects.find((project) => project.id === manual.projectId).title, '试片')
    const reloaded = await harness.theater.state(sessionId)
    assert.equal(reloaded.settings.runMode, 'manual')
    assert.equal((await loadCanvas(workspace)).runMode, 'manual')

    const auto = await harness.theater.updateSettings({ runMode: 'auto' }, sessionId)
    assert.equal(auto.settings.runMode, 'auto')
    await harness.theater.renameProject(manual.projectId, '试片二', sessionId)
    assert.equal((await loadCanvas(workspace)).runMode, 'auto')
    assert.equal((await harness.theater.state(sessionId)).settings.runMode, 'auto')
  } finally {
    await harness.close()
    await rm(workspace, { recursive: true, force: true })
  }
})
