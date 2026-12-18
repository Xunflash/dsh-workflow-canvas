import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createExtensions } from '../src/extensions.js'
import { getNodeType } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

const ACCENT = '#1A2B3C'
const MARK = '场记'
const TYPE_ID = 'mark-note'
const PLAIN_ID = 'accent-plain'
const NODE_ID = 'mark-node-1'
const TITLE = '一场'
const EMPTY_ID = 'empty-mark'
const LONG_ID = 'long-mark'
const LONG_MARK = '123456789'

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

function textOf(tree) {
  if (tree == null || tree === false) return ''
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  if (typeof tree !== 'object') return String(tree)
  return textOf(tree.children)
}

const t = (key) => key

function headerOf(tree) {
  const header = elements(tree, 'header').find((item) => item.props.className === 'ait-node-h')
  assert.ok(header, 'node card has no header')
  return header
}

function spanByClass(tree, className) {
  return elements(tree, 'span').find((item) => item.props.className === className)
}

test('a type mark shows beside the title and a missing mark does not', () => {
  const { widgets } = loadClient()
  const node = { id: 'mark-card', type: 'record', title: TITLE, x: 12, y: 24 }
  const card = widgets.NodeCard({ t, node, appearance: { accent: ACCENT, mark: MARK } })
  const header = headerOf(card)
  const mark = spanByClass(header, 'ait-node-mark')
  const title = spanByClass(header, 'ait-node-title')
  assert.ok(mark, 'card did not render a type mark')
  assert.ok(title, 'card did not render a title')
  assert.equal(textOf(mark), MARK)
  assert.equal(textOf(title), TITLE)
  assert.equal(header.children.indexOf(title), header.children.indexOf(mark) + 1)
  assert.equal(title.props.style.color, ACCENT)
  assert.equal(card.props.style.borderColor, ACCENT)

  const accentOnly = widgets.NodeCard({ t, node, appearance: { accent: ACCENT } })
  const accentHeader = headerOf(accentOnly)
  const accentTitle = spanByClass(accentHeader, 'ait-node-title')
  assert.equal(spanByClass(accentHeader, 'ait-node-mark'), undefined)
  assert.equal(textOf(accentTitle), TITLE)
  assert.equal(accentTitle.props.style.color, ACCENT)
  assert.equal(accentOnly.props.style.borderColor, ACCENT)

  const missing = widgets.NodeCard({ t, node })
  assert.equal(spanByClass(headerOf(missing), 'ait-node-mark'), undefined)
})

test('a temp theater keeps a type mark across save and reopen and rejects an empty or oversized mark', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'type-mark-'))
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
      if (name === 'llm') return { async *stream() { calls.push('llm'); throw new Error('type mark must not call the model') } }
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
      title: '场记标记',
      nodes: [{ id: NODE_ID, type: TYPE_ID, title: TITLE }],
      edges: [],
      nodeTypes: [
        { id: TYPE_ID, group: 'text', title: '场记卡', autoRun: false, appearance: { accent: ACCENT, mark: MARK } },
        { id: PLAIN_ID, group: 'text', title: '纯色', autoRun: false, appearance: { accent: ACCENT } },
      ],
    }, '', session.id)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.deepEqual(appearanceOf(imported.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })
    assert.deepEqual(appearanceOf(imported.project?.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })
    assert.deepEqual(appearanceOf(imported.nodeTypes, PLAIN_ID), { accent: ACCENT })
    assert.equal(Object.hasOwn(appearanceOf(imported.project?.nodeTypes, PLAIN_ID), 'mark'), false)

    const project = structuredClone((await theater.state(session.id)).project)
    const saved = await theater.saveProject(project, session.id)
    assert.equal(saved.ok, true, JSON.stringify(saved))
    assert.deepEqual(appearanceOf(saved.project?.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })
    assert.deepEqual(appearanceOf(saved.project?.nodeTypes, PLAIN_ID), { accent: ACCENT })

    await theater.dispose()
    theater = createTheater(ctx, store, createExtensions())
    const reopened = await theater.state(session.id)
    assert.deepEqual(appearanceOf(reopened.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })
    assert.deepEqual(appearanceOf(reopened.project?.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })
    assert.deepEqual(getNodeType(TYPE_ID)?.appearance, { accent: ACCENT, mark: MARK })
    assert.deepEqual(appearanceOf(reopened.project?.nodeTypes, PLAIN_ID), { accent: ACCENT })
    assert.equal(Object.hasOwn(appearanceOf(reopened.nodeTypes, PLAIN_ID), 'mark'), false)

    await rejectMark(theater, session.id, '', EMPTY_ID)
    await rejectMark(theater, session.id, LONG_MARK, LONG_ID)
    const after = await theater.state(session.id)
    assert.deepEqual(appearanceOf(after.project?.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })
    assert.deepEqual(appearanceOf(after.nodeTypes, TYPE_ID), { accent: ACCENT, mark: MARK })

    const disk = JSON.parse(await readFile(path.join(root, '.ai-theater', 'canvas.json'), 'utf8'))
    const stored = Object.values(disk.projects || {}).flatMap((item) => item.nodeTypes || [])
    assert.deepEqual(stored.find((item) => item.id === TYPE_ID)?.appearance, { accent: ACCENT, mark: MARK })
    assert.deepEqual(stored.find((item) => item.id === PLAIN_ID)?.appearance, { accent: ACCENT })
    assert.equal(stored.some((item) => item.id === EMPTY_ID || item.id === LONG_ID), false)
    assert.equal(stored.some((item) => item.appearance?.mark === '' || item.appearance?.mark === LONG_MARK), false)
    assert.deepEqual(calls, [])
  } finally {
    await theater.dispose().catch(() => {})
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

function appearanceOf(nodeTypes, id) {
  const item = (nodeTypes || []).find((entry) => entry.id === id)
  assert.ok(item, 'node type ' + id + ' is missing')
  assert.ok(item.appearance, 'node type ' + id + ' has no appearance')
  return item.appearance
}

async function rejectMark(theater, sessionId, mark, id) {
  const rejected = await theater.importOrchestration({
    kind: 'theater-orchestration',
    version: 1,
    templateId: 'mark-reject',
    nodeTypes: [{
      id,
      group: 'text',
      title: '坏',
      appearance: { accent: ACCENT, mark },
    }],
  }, '', sessionId)
  assert.equal(rejected.ok, false, JSON.stringify(rejected))
  assert.equal(rejected.error, 'bad-appearance')
  assert.equal(getNodeType(id), undefined)
}
