import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply, toolDefinition } from '../index.js'
import { createDshRequire } from '../src/runtime/host-imports.js'
import { createLeadToolScope, leadToolDenial } from '../src/runtime/lead-tools.js'

const require = createDshRequire(import.meta.url)
const { Context } = require('@deepseek-ai/cordis')
const { ToolRuntime, defineTool } = require('@deepseek-ai/dsh-tools')
const { createScope, scopeOf } = require('@deepseek-ai/dsh-scope')
const readsAndPlans = ['read', 'read_image', 'glob', 'grep', 'skill', 'todo_write', 'exit_plan_mode', 'ask_user_question']
const productionTools = ['write', 'edit', 'apply_patch', 'bash', 'terminal_open', 'pwsh', 'write_file', 'edit_node', 'run_check', 'run_code', 'spawn_agent', 'spawn_teammate', 'send_message', 'team_post', 'wait_agent', 'schedule', 'workflow', 'cordis', 'mcp_mutate', 'write_via_plugin']

function fixture(name, calls) {
  return defineTool({
    name,
    description: `Isolated ${name} fixture`,
    parameters: {},
    output: { schema: { type: 'boolean' }, render: () => [] },
    async execute(_args, exec) { calls.push({ name, agent: exec.agent?.id }); return true },
  })
}

async function host({ mode = 'native', initial = [...readsAndPlans, 'write', 'bash'], pinnedPresentation = false } = {}) {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'canvas-lead-boundary-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  const ctx = new Context()
  const calls = []
  const scopes = []
  const agents = new Map()
  ctx.provide('systemPrompt', { tools() {}, section() { return () => {} }, getSectionOrder() { return 1 } })
  ctx.provide('webServer', { register() { return () => {} } })
  ctx.provide('agents', { list: () => [...agents.values()], get: (id) => agents.get(id) })
  ctx.provide('agentPresets', { composedPreset: (agentCtx) => scopeOf(agentCtx)?.preset })
  const tools = new ToolRuntime(ctx, { mode })
  const addAgent = (id, preset, parent) => {
    const agent = { id, preset, session: { id, header: { agentPreset: preset, ...(parent ? { parentSession: parent.id } : {}) } } }
    const scope = createScope(ctx, agent, parent ? { parent } : {})
    agent.ctx = scope.ctx
    scopes.push(scope)
    agents.set(id, agent)
    return agent
  }
  const root = addAgent('session-root', 'theater')
  const normal = addAgent('session-normal', 'standard')
  const child = addAgent('session-child', 'theater', root)
  for (const name of initial) tools.register(fixture(name, calls))
  for (const name of ['edit_node', 'write_file', 'team_post']) child.ctx.tools.register(fixture(name, calls))
  const removePinned = pinnedPresentation ? root.ctx.tools.presentAs('ptc') : null
  let bodyCalls = 0
  ctx.on('tools/execute', (exec, next) => { bodyCalls += 1; return next() })
  const plugin = ctx.plugin(apply, {})
  await plugin
  let callId = 0
  return {
    ctx, tools, calls, root, child, normal, agents, addAgent,
    bodyCalls: () => bodyCalls,
    register(name, agent) { return (agent?.ctx.tools || tools).register(fixture(name, calls)) },
    call(agent, name, args = {}, extra = {}) {
      return tools.execute({ agent, name, arguments: args, callId: `call-${++callId}`, signal: new AbortController().signal, ...extra })
    },
    async select(agent, preset) {
      agent.preset = preset
      agent.session.header.agentPreset = preset
      ctx.emit('agent-preset/selected', agent.id, preset)
      await new Promise(setImmediate)
    },
    unload: () => plugin.dispose(),
    async close() {
      try {
        await plugin.dispose()
        await removePinned?.()
        for (const scope of scopes.reverse()) await scope.dispose()
        await ctx.fiber.dispose()
      } finally {
        if (previous === undefined) delete process.env.DSH_PROFILE_DIR
        else process.env.DSH_PROFILE_DIR = previous
        await rm(profile, { recursive: true, force: true })
      }
    },
  }
}

test('the root boundary defaults to denial without applying to normal sessions or children', () => {
  for (const name of [...readsAndPlans, 'theater_canvas']) assert.equal(leadToolDenial('theater', name), undefined)
  for (const name of [...productionTools, undefined, '', 'READ', 'read_and_write', 'functions.exec']) {
    assert.match(leadToolDenial('theater', name), /Connected children perform production/)
    assert.equal(leadToolDenial('standard', name), undefined)
    assert.equal(leadToolDenial('', name), undefined)
    assert.equal(leadToolDenial('theater', name, true), undefined)
  }
})

test('the actual host denies root production including scope-local aliases before any tool body', async () => {
  const h = await host()
  try {
    for (const name of productionTools.filter((name) => name !== 'run_code')) h.register(name, h.root)
    h.ctx.on('tools/pre-execute', () => Promise.resolve({ kind: 'allow' }))
    for (const name of productionTools) {
      const before = h.bodyCalls()
      const result = await h.call(h.root, name)
      assert.equal(result.isError, true, name)
      if (name !== 'run_code') assert.match(result.error.message, /theater root/, name)
      assert.equal(h.bodyCalls(), before, name)
    }
    assert.deepEqual(h.calls, [])
    assert.ok(h.tools.view(h.root).visible.has('write_via_plugin'))
    for (const name of readsAndPlans) assert.equal((await h.call(h.root, name)).isError, false, name)
    assert.equal((await h.call(h.normal, 'write')).isError, false)
    assert.equal((await h.call(h.normal, 'bash')).isError, false)
    assert.equal(h.calls.filter((call) => call.agent === h.normal.id).length, 2)
    assert.equal(h.tools.guardReason({ name: 'write', arguments: {} }), undefined)
    for (const name of ['edit_node', 'write_file', 'team_post']) assert.equal((await h.call(h.child, name)).isError, false, name)
    assert.equal((await h.call(h.child, 'theater_canvas', { action: 'capabilities' })).isError, true)
    assert.equal((await h.call(h.root, 'theater_canvas', { action: 'capabilities' })).isError, false)
    h.ctx.get('agentPresets').composedPreset = () => 'theater'
    assert.equal(h.tools.guardReason({ name: 'write', arguments: {} }), undefined)
  } finally { await h.close() }
})

test('late safe registrations refresh the root mask while unknown tools and nested aliases stay denied', async () => {
  const h = await host({ initial: ['read', 'bash'] })
  try {
    h.register('skill')
    h.register('todo_write')
    h.register('unknown_mutator')
    assert.equal((await h.call(h.root, 'skill')).isError, false)
    assert.equal((await h.call(h.root, 'todo_write')).isError, false)
    assert.equal(h.tools.view(h.root).visible.has('unknown_mutator'), false)
    h.register('nested_mutator', h.root)
    const before = h.bodyCalls()
    const nested = await h.call(h.root, 'nested_mutator', {}, { parent: {}, rootCallId: 'outer' })
    assert.equal(nested.isError, true)
    assert.match(nested.error.message, /theater root/)
    assert.equal(h.bodyCalls(), before)
    assert.equal((await h.call(h.normal, 'unknown_mutator')).isError, false)
  } finally { await h.close() }
})

test('root presentation becomes native in a PTC host and returns to the host mode after detach', async () => {
  const h = await host({ mode: 'ptc' })
  try {
    assert.equal(h.tools.modeFor(h.root), 'native')
    assert.equal(h.tools.modeFor(h.normal), 'ptc')
    assert.equal(h.tools.view(h.root).visible.has('run_code'), false)
    assert.equal(h.tools.view(h.normal).visible.has('run_code'), true)
    assert.equal((await h.call(h.root, 'skill')).isError, false)
    const before = h.bodyCalls()
    assert.equal((await h.call(h.root, 'run_code', { code: '1', description: 'fixture' })).isError, true)
    assert.equal(h.bodyCalls(), before)
    await h.select(h.root, 'standard')
    assert.equal(h.tools.modeFor(h.root), 'ptc')
    assert.equal(h.tools.guardReason({ agent: h.root, name: 'write' }), undefined)
    await h.select(h.root, 'theater')
    assert.equal(h.tools.modeFor(h.root), 'native')
    await h.unload()
    assert.equal(h.tools.modeFor(h.root), 'ptc')
    assert.equal(h.tools.guardReason({ agent: h.root, name: 'write' }), undefined)
  } finally { await h.close() }
})

test('a host-owned PTC presentation cannot bypass the guard or be removed by plugin cleanup', async () => {
  const h = await host({ pinnedPresentation: true })
  try {
    assert.equal(h.tools.modeFor(h.root), 'ptc')
    assert.equal(h.tools.view(h.root).visible.has('run_code'), true)
    const before = h.bodyCalls()
    const denied = await h.call(h.root, 'run_code', { code: '1', description: 'fixture' })
    assert.equal(denied.isError, true)
    assert.match(denied.error.message, /theater root/)
    assert.equal(h.bodyCalls(), before)
    await h.unload()
    assert.equal(h.tools.modeFor(h.root), 'ptc')
  } finally { await h.close() }
})

test('preset changes, agent creation and disposal lift only this plugin policy', async () => {
  const h = await host()
  try {
    const ownRestriction = h.root.ctx.tools.restrict({ deny: ['bash'] })
    await h.select(h.root, 'standard')
    assert.equal((await h.call(h.root, 'write')).isError, false)
    assert.equal((await h.call(h.root, 'bash')).isError, true)
    await h.select(h.root, 'theater')
    assert.equal((await h.call(h.root, 'write')).isError, true)
    const late = h.addAgent('session-late', 'theater')
    h.ctx.emit('agent/created', { agent: late })
    assert.equal((await h.call(late, 'write')).isError, true)
    const unbound = h.addAgent('session-unbound', '')
    h.ctx.emit('agent/created', { agent: unbound })
    await h.select(unbound, 'theater')
    assert.equal((await h.call(unbound, 'write')).isError, true)
    h.ctx.emit('agent/disposed', { agent: late })
    await new Promise(setImmediate)
    assert.equal(h.tools.view(late).visible.has('write'), true)
    assert.match(h.tools.guardReason({ agent: late, name: 'write' }), /theater root/)
    await h.unload()
    assert.equal((await h.call(h.root, 'write')).isError, false)
    assert.equal((await h.call(h.root, 'bash')).isError, true)
    ownRestriction()
    assert.equal((await h.call(h.root, 'bash')).isError, false)
  } finally { await h.close() }
})

test('creation retries survive an initially missing preset without leaving policy after disposal', async () => {
  const h = await host()
  try {
    const late = h.addAgent('session-late-preset', '')
    h.ctx.emit('agent/created', { agent: late })
    await new Promise((resolve) => setTimeout(resolve, 65))
    late.preset = 'theater'
    late.session.header.agentPreset = 'theater'
    await new Promise((resolve) => setTimeout(resolve, 65))
    assert.equal(h.tools.view(late).visible.has('write'), false)
    h.ctx.emit('agent/disposed', { agent: late })
    await new Promise(setImmediate)
    assert.equal(h.tools.view(late).visible.has('write'), true)
  } finally { await h.close() }
})

test('scoped guard fallback works without restriction or presentation APIs', async () => {
  const guards = new Set()
  const errors = []
  const agent = { ctx: { tools: { guard(fn) { guards.add(fn); return () => guards.delete(fn) } } } }
  const scope = createLeadToolScope(agent, ({ name }) => leadToolDenial('theater', name), (error) => errors.push(error))
  scope.refresh()
  assert.equal(guards.size, 1)
  assert.match([...guards][0]({ name: 'write_alias' }), /theater_canvas/)
  assert.equal([...guards][0]({ name: 'skill' }), undefined)
  assert.deepEqual(errors, [])
  await scope.dispose()
  assert.equal(guards.size, 0)
})

test('an empty restrictable inventory gets an empty mask and keeps scoped tools under the guard', async () => {
  const masks = []
  const errors = []
  const agent = { ctx: { tools: {
    view: () => ({ restrictableNames: new Set() }),
    restrict({ allow }) { masks.push(allow); return () => masks.pop() },
  } } }
  const scope = createLeadToolScope(agent, null, (error) => errors.push(error))
  scope.refresh()
  scope.refresh()
  assert.deepEqual(masks, [[]])
  assert.match(leadToolDenial('theater', 'scoped_writer'), /theater_canvas/)
  assert.deepEqual(errors, [])
  await scope.dispose()
  assert.deepEqual(masks, [])
})

test('export compatibility is preserved and root generation never dispatches', async () => {
  const calls = []
  const tool = toolDefinition({
    async exportOrchestration(...args) { calls.push(args); return { ok: true, file: args[1] } },
  })
  const agent = { id: 'session-root', session: { header: { agentPreset: 'theater' } } }
  const exported = await tool.execute({ action: 'export_orchestration', projectId: 'project', file: 'workflow.json' }, { agent })
  assert.equal(exported.ok, true)
  assert.deepEqual(calls, [['project', 'workflow.json', agent.id]])
  for (const action of ['generate', 'poll_video']) {
    assert.ok(tool.parameters.properties.action.enum.includes(action))
    assert.deepEqual(await tool.execute({ action }, { agent }), { ok: false, error: 'lead-cannot-produce' })
  }
  assert.equal(calls.length, 1)
})

test('schema and preset text describe automatic scheduling and explicit writeback limits', async () => {
  const tool = toolDefinition({})
  const prefix = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(tool.parameters.properties.input.description, /自动.*调度/)
  assert.doesNotMatch(tool.parameters.properties.input.description, /先建草稿/)
  assert.match(tool.parameters.properties.loopLimit.description, /省略或 0/)
  assert.doesNotMatch(tool.parameters.properties.loopLimit.description, /默认 1/)
  assert.match(tool.parameters.properties.action.description, /根会话.*拒绝/)
  assert.match(prefix, /自动调度/)
  assert.doesNotMatch(prefix, /导入后仍是待运行画布|主智能体保留现有工具/)
  assert.match(prefix, /generate\/poll_video 始终被拒绝/)
})
