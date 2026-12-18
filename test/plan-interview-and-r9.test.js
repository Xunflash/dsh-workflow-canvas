import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { apply } from '../index.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { createExtensions } from '../src/extensions.js'
import { LEAD_TOOL_ALLOW } from '../src/runtime/lead-tools.js'

function mockHost(cwd) {
  const routes = []
  const tools = []
  const handlers = new Map()
  const agents = new Map()
  const ctx = {
    webServer: { register: (entry) => { routes.push(entry); return () => {} } },
    tools: { register: (entry) => { tools.push(entry); return () => {} }, guard: () => () => {} },
    agents: { get: (id) => agents.get(id), list: () => [...agents.values()] },
    skills: {},
    agentTeams: {},
    get: (name) => {
      if (name === 'agents') return ctx.agents
      if (name === 'workingDirectory') return { get: () => cwd }
      if (name === 'agentPresets') return { composedPreset: () => 'theater' }
      return null
    },
    on: (event, fn) => {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(fn)
      return () => {}
    },
    effect: (fn) => { fn() },
    provide: () => () => {},
  }
  return { ctx, agents, handlers }
}

test('planInterview defaults on, persists in settings, switches root prompt dynamically, and wires ask_user_question', async () => {
  const patchText = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patchText, /@deepseek-ai\/dsh-tool-ask-user/)
  assert.ok(LEAD_TOOL_ALLOW.includes('ask_user_question'))

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ait-interview-'))
  const prevProfile = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(tmp, 'profile')
  try {
    const work = path.join(tmp, 'work')
    const { ctx, agents, handlers } = mockHost(work)
    let section = null
    const leadAgent = {
      id: 'session-lead-1',
      session: { id: 'session-lead-1', header: { cwd: work, agentPreset: 'theater' } },
      ctx: {
        systemPrompt: { section: (spec) => { section = spec; return () => {} } },
        tools: { restrict: () => () => {} },
      },
    }
    agents.set(leadAgent.id, leadAgent)
    apply(ctx, {})
    for (const fn of handlers.get('agent/created') || []) fn({ agent: leadAgent })
    assert.ok(section && typeof section.text === 'function')
    assert.match(section.text(), /构图前需求追问（已开启）/)
    assert.match(section.text(), /ask_user_question/)

    const store = createStore({})
    const theater = createTheater(ctx, store, createExtensions())
    try {
      const capsOn = await theater.capabilities(leadAgent.id)
      assert.equal(capsOn.planInterview, true)
      assert.ok(capsOn.skills.some((item) => item.name === 'plan-interview'))
      const clearSkill = await theater.getSkill('clear-expression', leadAgent.id)
      assert.equal(clearSkill.ok, true)
      assert.match(clearSkill.skill.body, /Zero coined pseudo-literary buzzwords/)
      const interviewSkill = await theater.getSkill('plan-interview', leadAgent.id)
      assert.equal(interviewSkill.ok, true)
      assert.match(interviewSkill.skill.body, /ask_user_question/)

      const updatedOff = await theater.updateSettings({ planInterview: false }, leadAgent.id)
      assert.equal(updatedOff.ok, true)
      assert.equal(updatedOff.settings.planInterview, false)
      assert.equal(theater.planInterviewEnabled(work), false)
      assert.match(section.text(), /构图前需求追问（已关闭）/)

      const capsOff = await theater.capabilities(leadAgent.id)
      assert.equal(capsOff.planInterview, false)

      const updatedOn = await theater.updateSettings({ planInterview: true }, leadAgent.id)
      assert.equal(updatedOn.ok, true)
      assert.equal(updatedOn.settings.planInterview, true)
      assert.match(section.text(), /构图前需求追问（已开启）/)
    } finally {
      await theater.dispose()
    }
  } finally {
    if (prevProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = prevProfile
    await rm(tmp, { recursive: true, force: true })
  }
})

test('CanvasSettings renders planInterview switch and saves toggled value', () => {
  const parts = {}
  const states = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: (initial) => {
      const idx = cursor++
      if (!(idx in states)) states[idx] = typeof initial === 'function' ? initial() : initial
      return [states[idx], (next) => { states[idx] = typeof next === 'function' ? next(states[idx]) : next }]
    },
    useEffect() {},
  }
  const primitives = Object.fromEntries(['Button', 'Checkbox', 'Input', 'Menu', 'Switch', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const sandbox = vm.createContext({
    __aiTheaterParts: parts,
    window: {
      __ModuleLoader__: {
        load: ({ factory, chunk }) => {
          const name = chunk.split('.')[1]
          parts[name] = factory((id) => id === 'react' ? React : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
        },
      },
    },
  })
  for (const chunk of ['assets', 'canvas', 'settings']) {
    vm.runInContext(readFileSync(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8'), sandbox)
  }
  const outer = parts.settings.CanvasSettings({
    t: (key) => parts.assets.ZH[key] || key,
    useSessions: (selector) => selector({ sessions: [{ id: 'sess-s' }], activeSessionId: 'sess-s' }),
  })
  const SessionSettings = outer.type
  cursor = 0
  SessionSettings(outer.props)
  const statusIdx = states.findIndex((value) => value === 'loading')
  states[statusIdx] = 'ready'
  const settingsIdx = states.findIndex((value, idx) => idx > statusIdx && value === null)
  states[settingsIdx] = { baseUrl: 'http://127.0.0.1:9/v1', hasKey: true, runMode: 'auto', planInterview: true, skills: [] }
  cursor = 0
  const tree = SessionSettings(outer.props)
  const switches = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (node.type === 'native-Switch') switches.push(node)
    if (Array.isArray(node.children)) node.children.forEach(walk)
  }
  walk(tree)
  assert.equal(switches.length, 2)
  assert.equal(switches[1].props.checked, true)
  assert.match(switches[1].props.label, /开启/)
})

test('BE-R9-3 and BE-R9-1: viewer session shares same-cwd live lookup and missing-dir glob probe stays out of diagnostics', async () => {
  const { globTool } = await import('../src/runtime/worker-tools.js')
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'ait-r9-'))
  const prevProfile = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(tmp, 'profile')
  try {
    const work = path.join(tmp, 'work')
    const { ctx, agents } = mockHost(work)
    const leadA = { id: 'session-lead-a', session: { id: 'session-lead-a', header: { cwd: work, agentPreset: 'theater' } } }
    const viewerB = { id: 'session-viewer-b', session: { id: 'session-viewer-b', header: { cwd: work, agentPreset: 'theater' } } }
    agents.set(leadA.id, leadA)
    agents.set(viewerB.id, viewerB)
    const store = createStore({})
    const theater = createTheater(ctx, store, createExtensions())
    try {
      const stateA = await theater.state(leadA.id)
      const actB = await theater.activity(stateA.project.id, [], viewerB.id)
      assert.equal(actB.ok, true)
      const probe = await globTool(work).execute({ pattern: '*', path: 'missing-dir' })
      assert.equal(probe.ok, false)
      assert.equal(probe.error, 'bad-path')
      assert.match(probe.detail, /does not exist in the workspace/i)
      const sourceText = readFileSync(new URL('../src/service.js', import.meta.url), 'utf8')
      assert.match(sourceText, /handle\?\.ownerSessionId === sessionId \|\| \(cwd && handle\?\.cwd === cwd\)/)
      assert.match(sourceText, /name === 'glob' && result\?\.error === 'bad-path' && \/does not exist in the workspace\/i/)
      assert.match(sourceText, /planInterview:\s*cached\.settings\?\.planInterview !== false/)
    } finally {
      await theater.dispose()
    }
  } finally {
    if (prevProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = prevProfile
    await rm(tmp, { recursive: true, force: true })
  }
})
