import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply, toolDefinition } from '../index.js'

test('upsert_nodes forwards the atomic workflow and caller without a second configure operation', async () => {
  const calls = []
  const theater = {
    async upsertNodes(...args) { calls.push(args); return { ok: true } },
    async configureWorkflow() { assert.fail('atomic creation must not dispatch a separate configure operation') },
  }
  const tool = toolDefinition(theater)
  const agent = { id: 'session-lead', session: { header: {} } }
  const signal = new AbortController().signal
  const nodes = [{ id: 'worker', type: 'agent' }]
  const workflow = { enabled: true, workerIds: ['worker'], maxRounds: 3 }
  assert.equal((await tool.execute({ action: 'upsert_nodes', projectId: 'project', nodes, workflow }, { agent, signal })).ok, true)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], ['project', nodes, 'session-lead', { agent, signal }, workflow])
  assert.match(tool.parameters.properties.workflow.description, /upsert_nodes.*原子/)
  assert.match(tool.parameters.properties.workflow.description, /configure_workflow.*暂停恢复.*验收/)
  assert.match(tool.parameters.properties.nodes.description, /同一次调用必须传顶层 workflow/)
})

test('standalone configure_workflow remains available for pause, resume and acceptance', async () => {
  const calls = []
  const tool = toolDefinition({ async configureWorkflow(...args) { calls.push(args); return { ok: true } } })
  for (const workflow of [{ status: 'paused' }, { status: 'running' }, { acceptance: { projectId: 'acceptance', nodeIds: ['video'] } }]) {
    assert.equal((await tool.execute({ action: 'configure_workflow', projectId: 'project', workflow })).ok, true)
    assert.deepEqual(calls.at(-1), ['project', workflow, ''])
  }
})

test('workflow controls forward declared inputs and confirmation from the lead without altering their values', async () => {
  const calls = []
  const tool = toolDefinition({ async workflowControl(...args) { calls.push(args); return { ok: true } } })
  const agent = { id: 'session-lead', session: { header: {} } }
  const input = { additionalMinutes: 120 }
  assert.equal((await tool.execute({ action: 'workflow_control', projectId: 'experiment', control: 'extend-time', confirmed: true, input }, { agent })).ok, true)
  assert.deepEqual(calls[0], ['experiment', 'extend-time', { confirmed: true, input }, 'session-lead'])
  assert.match(tool.parameters.properties.input.description, /workflow_control.*inputSchema/)
})

test('skill retrieval forwards the capability binding without changing workspace skill lookup', async () => {
  const calls = []
  const tool = toolDefinition({ async getSkill(...args) { calls.push(args); return { ok: true } } })
  const agent = { id: 'session-lead', session: { header: {} } }
  assert.equal((await tool.execute({ action: 'get_skill', capabilityId: 'custom-capability' }, { agent })).ok, true)
  assert.deepEqual(calls.at(-1), [undefined, 'session-lead', 'custom-capability'])
  assert.equal((await tool.execute({ action: 'get_skill', skill: 'user-skill' }, { agent })).ok, true)
  assert.deepEqual(calls.at(-1), ['user-skill', 'session-lead', undefined])
})

test('child sessions cannot invoke orchestration even outside the tool registry guard', async () => {
  const tool = toolDefinition({ async upsertNodes() { assert.fail('a child cannot build another graph') } })
  for (const preset of ['theater', 'custom']) {
    const agent = { id: 'session-child', session: { header: { parentSession: 'session-lead', agentPreset: preset } } }
    const result = await tool.execute({ action: 'upsert_nodes', nodes: [] }, { agent })
    assert.equal(result.ok, false)
    assert.equal(result.error, 'lead-only')
  }
})

test('orchestration prompts share the atomic graph, role and persistent-team contract', async () => {
  const read = (name) => readFile(new URL(`../${name}`, import.meta.url), 'utf8')
  const prefix = await read('cordis.patch.yml')
  for (const name of ['theater-canvas']) {
    const bundled = await read(`agent/${name}/SKILL.md`)
    if (existsSync(new URL(`../.agents/skills/${name}/SKILL.md`, import.meta.url))) {
      assert.equal(await read(`.agents/skills/${name}/SKILL.md`), bundled)
    }
    assert.match(bundled, /upsert_nodes.*nodes.*workflow/)
    assert.match(bundled, /atomic/i)
    assert.match(bundled, /writer.*edit_node/)
    assert.match(bundled, /file.*input node|input node.*file/i)
    assert.match(bundled, /writer[\s\S]*runner/)
    assert.match(bundled, /persistent communication channel/i)
    assert.match(bundled, /child sessions cannot call `?theater_canvas`?/i)
    assert.doesNotMatch(bundled, /同一个团队上的子智能体一起开始|不要把他们的结果节点串成上下游|建图完成后调用 configure_workflow/)
  }
  assert.match(prefix, /compile_graphdown[\s\S]*自动循环的图在同一份声明中原子提交 review_loop 或 workflow/)
  assert.match(prefix, /通过 workflow_status 返回的 execution\.controls 和 workflow_control 管理所有扩展/)
  assert.match(prefix, /不逐条请求确认/)
  assert.doesNotMatch(prefix, /同一个团队上的子智能体一起开始|然后结束这一步/)
})

test('plugin reload disposes root policy while preserving planning, normal sessions and child isolation', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'canvas-prompt-lifecycle-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  const events = new Map()
  const effects = []
  const guards = new Set()
  const known = new Set(['theater_canvas', 'read', 'glob', 'bash', 'edit_node'])
  const makeAgent = (id, parentSession) => {
    const sections = new Map()
    const restrictions = []
    return {
      id, session: { id, header: { agentPreset: 'theater', ...(parentSession ? { parentSession } : {}) } },
      sections, restrictions,
      ctx: {
        preset: 'theater',
        tools: {
          view: () => ({ restrictableNames: known }),
          restrict: ({ allow }) => {
            restrictions.push(allow)
            return () => restrictions.splice(restrictions.indexOf(allow), 1)
          },
        },
        systemPrompt: { section(value) {
          assert.equal(sections.has(value.name), false, 'a stale prompt must not survive plugin reload')
          sections.set(value.name, value)
          return () => sections.delete(value.name)
        } },
      },
    }
  }
  const lead = makeAgent('session-lead')
  const child = makeAgent('session-child', lead.id)
  const normal = makeAgent('session-normal')
  normal.ctx.preset = 'standard'
  normal.session.header.agentPreset = 'standard'
  const agents = new Map([[lead.id, lead], [child.id, child], [normal.id, normal]])
  const registry = { list: () => [...agents.values()], get: (id) => agents.get(id) }
  const ctx = {
    agents: registry,
    webServer: { register: () => () => {} },
    tools: {
      register: () => () => {},
      guard(callback) { guards.add(callback); return () => guards.delete(callback) },
    },
    effect(callback) { const dispose = callback(); effects.push(dispose); return dispose },
    on(name, callback) {
      const handlers = events.get(name) || new Set()
      handlers.add(callback)
      events.set(name, handlers)
      return () => handlers.delete(callback)
    },
    get(name) {
      if (name === 'agents') return registry
      if (name === 'agentPresets') return { composedPreset: (agentCtx) => agentCtx?.preset }
      return undefined
    },
  }
  try {
    for (let round = 0; round < 2; round += 1) {
      apply(ctx, {})
      assert.equal(lead.sections.size, 1)
      assert.equal(child.sections.size, 0)
      assert.equal(lead.restrictions.length, 1)
      assert.deepEqual(lead.restrictions[0], ['theater_canvas', 'read', 'glob'])
      assert.equal(normal.restrictions.length, 0)
      assert.equal(normal.sections.size, 0)
      known.add(`late_tool_${round}`)
      assert.equal(lead.restrictions[0].includes(`late_tool_${round}`), false)
      assert.ok(!child.restrictions.at(-1).includes('theater_canvas'))
      assert.equal(guards.size, 1)
      const guard = [...guards][0]
      assert.match(guard({ agent: lead, name: 'bash' }), /theater_canvas/)
      assert.match(guard({ agent: lead, name: `late_tool_${round}` }), /theater_canvas/)
      assert.equal(guard({ agent: lead, name: 'read' }), undefined)
      assert.equal(guard({ agent: normal, name: 'bash' }), undefined)
      assert.match(guard({ agent: child, name: 'theater_canvas' }), /不能调用 theater_canvas/)
      for (const callback of events.get('agent/created') || []) callback({ agent: child })
      assert.equal(child.sections.size, 0)
      await effects.pop()()
      assert.equal(lead.sections.size, 0)
      assert.equal(guards.size, 0)
      assert.equal(lead.restrictions.length, 0)
      assert.equal(child.restrictions.length, 0)
      assert.equal(normal.restrictions.length, 0)
    }
  } finally {
    while (effects.length) await effects.pop()()
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(profile, { recursive: true, force: true })
  }
})

test('legacy prompt attachment failures are reported without mutating host-owned effects', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'canvas-prompt-migration-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  const effects = []
  const warnings = []
  const oldSection = { name: 'dsh-workflow-canvas', text: 'legacy prompt' }
  const sections = new Map([[oldSection.name, oldSection]])
  const restrictions = [['theater_canvas', 'read']]
  const lead = { id: 'session-legacy', session: { id: 'session-legacy', header: { agentPreset: 'theater' } },
    ctx: { tools: {
      view: () => ({ restrictableNames: new Set(['theater_canvas', 'read', 'bash']) }),
      restrict({ allow }) {
        restrictions.push(allow)
        return () => restrictions.splice(restrictions.indexOf(allow), 1)
      },
    },
      systemPrompt: { section(value) {
        if (sections.has(value.name)) throw new Error(`prompt section "${value.name}" is already registered in this scope`)
        sections.set(value.name, value)
        return () => sections.delete(value.name)
      } } } }
  const registry = { list: () => [lead], get: (id) => id === lead.id ? lead : undefined }
  const ctx = {
    agents: registry,
    logger: { warn: (message) => warnings.push(message) },
    webServer: { register: () => () => {} },
    tools: { register: () => () => {}, guard: () => () => {} },
    effect(callback) { const dispose = callback(); effects.push(dispose); return dispose },
    on: () => () => {},
    get: (name) => name === 'agents' ? registry : undefined,
  }
  try {
    apply(ctx, {})
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /session-legacy.*already registered/)
    assert.match(warnings[0], /公开 API.*新建剧场会话.*热重载不代表迁移成功/)
    assert.equal(sections.get(oldSection.name), oldSection)
    assert.deepEqual(restrictions, [['theater_canvas', 'read'], ['theater_canvas', 'read']])
    await effects.pop()()
    assert.equal(sections.get(oldSection.name), oldSection)
    assert.deepEqual(restrictions, [['theater_canvas', 'read']])
  } finally {
    while (effects.length) await effects.pop()()
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(profile, { recursive: true, force: true })
  }
})
