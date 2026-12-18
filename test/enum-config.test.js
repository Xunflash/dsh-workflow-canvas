import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createExtensions } from '../src/extensions.js'
import { getNodeType } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const TYPE_ID = 'enum-tone'
const FIELD_KEY = 'tone'
const FIELD_LABEL = '语气'
const VALUES = ['warm', 'cool', 'flat']
const CHOSEN = 'cool'
const OUTSIDE = 'harsh'
const SIBLING = 'sibling'
const NODE_ID = 'enum-tone-1'

function loadClient() {
  const parts = {}
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment',
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect() {},
    useLayoutEffect() {},
  }
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const sandbox = vm.createContext({
    crypto: { randomUUID },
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
  for (const chunk of ['assets', 'canvas', 'ui', 'widgets', 'workflow']) {
    vm.runInContext(readFileSync(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8'), sandbox)
  }
  return parts
}

function elements(tree, type) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap((item) => elements(item, type))
  return [...(tree.type === type ? [tree] : []), ...elements(tree.children, type)]
}

const t = (key) => key

function enumField() {
  return { key: FIELD_KEY, label: FIELD_LABEL, kind: 'enum', values: [...VALUES] }
}

test('the inspector shows the declared enum values and writes the chosen one beside sibling data', () => {
  const { widgets } = loadClient()
  let patch
  const tree = widgets.Inspector({
    t,
    node: {
      id: 'card-1',
      type: TYPE_ID,
      title: '一场',
      data: { [FIELD_KEY]: VALUES[0], kept: SIBLING, note: 'plain' },
    },
    nodes: [],
    models: [],
    nodeTypes: [{
      id: TYPE_ID,
      label: '语气卡',
      menu: { fields: [FIELD_KEY, 'goal'], actions: ['preview'] },
      configFields: [enumField()],
    }],
    onChange: (value) => { patch = value },
  })
  const select = elements(tree, widgets.MenuSelect).find((item) => item.props.label === FIELD_LABEL)
  assert.ok(select, 'enum field did not render a select')
  assert.equal(select.props.value, VALUES[0])
  assert.equal(select.props.options.length, VALUES.length)
  for (let index = 0; index < VALUES.length; index += 1) {
    assert.equal(select.props.options[index].value, VALUES[index])
    assert.equal(select.props.options[index].label, VALUES[index])
  }
  assert.equal(elements(tree, widgets.DataField).some((item) => item.props.name === FIELD_KEY), false)
  assert.ok(elements(tree, widgets.DataField).some((item) => item.props.name === 'goal'))

  select.props.onChange(OUTSIDE)
  assert.equal(patch, undefined)
  select.props.onChange(CHOSEN)
  assert.deepEqual(Object.keys(patch), ['data'])
  assert.equal(patch.data[FIELD_KEY], CHOSEN)
  assert.equal(patch.data.kept, SIBLING)
  assert.equal(patch.data.note, 'plain')
})

test('a temp theater keeps a chosen enum value and rejects one outside the list', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'enum-config-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const ctx = {
    agents: { get: (id) => id === session.id ? session : undefined },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') return { async *stream() { calls.push('llm'); throw new Error('enum config must not call the model') } }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  let theater = createTheater(ctx, store, createExtensions())
  try {
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, session.id)
    const held = await theater.setControls({ paused: true }, session.id)
    assert.equal(held.paused, true)

    const imported = await theater.importOrchestration({
      kind: 'theater-orchestration',
      version: 1,
      title: '枚举语气',
      nodes: [],
      edges: [],
      nodeTypes: [{
        id: TYPE_ID,
        group: 'text',
        title: '语气卡',
        autoRun: false,
        configFields: [enumField()],
      }],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const declared = getNodeType(TYPE_ID)
    assert.ok(declared, 'enum node type was not declared')
    assert.deepEqual(declared.configFields.find((field) => field.key === FIELD_KEY), enumField())
    const projectId = imported.project.id

    const created = await theater.upsertNode(projectId, {
      id: NODE_ID,
      type: TYPE_ID,
      title: '一场',
      data: { kept: SIBLING },
    }, session.id)
    assert.equal(created.ok, true, JSON.stringify(created))
    const fresh = nodeData(await theater.state(session.id))
    assert.equal(fresh[FIELD_KEY], VALUES[0])
    assert.equal(fresh.kept, SIBLING)

    const chosen = await theater.upsertNode(projectId, {
      id: NODE_ID,
      type: TYPE_ID,
      data: { [FIELD_KEY]: CHOSEN, kept: SIBLING },
    }, session.id)
    assert.equal(chosen.ok, true, JSON.stringify(chosen))
    assert.equal(nodeData(await theater.state(session.id))[FIELD_KEY], CHOSEN)

    const project = structuredClone((await theater.state(session.id)).project)
    const saved = await theater.saveProject(project, session.id)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    assert.equal(saved.project.nodes.find((node) => node.id === NODE_ID).data[FIELD_KEY], CHOSEN)
    assert.equal(saved.project.nodes.find((node) => node.id === NODE_ID).data.kept, SIBLING)

    await theater.dispose()
    theater = createTheater(ctx, store, createExtensions())
    const reopened = nodeData(await theater.state(session.id))
    assert.equal(reopened[FIELD_KEY], CHOSEN)
    assert.equal(reopened.kept, SIBLING)

    const rejected = await theater.upsertNode(projectId, {
      id: NODE_ID,
      type: TYPE_ID,
      data: { [FIELD_KEY]: OUTSIDE, kept: 'replaced' },
    }, session.id)
    assert.equal(rejected.ok, false, JSON.stringify(rejected))
    assert.equal(rejected.error, 'bad-config')
    const after = nodeData(await theater.state(session.id))
    assert.equal(after[FIELD_KEY], CHOSEN)
    assert.equal(after.kept, SIBLING)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function nodeData(state) {
  const node = state?.project?.nodes?.find((item) => item.id === NODE_ID)
  assert.ok(node, 'enum node is missing')
  return node.data || {}
}
