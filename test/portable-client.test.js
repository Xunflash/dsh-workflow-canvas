import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { resolveNodeType } from '../src/node-types.js'

const template = JSON.parse(readFileSync(new URL('../templates/portable-text.orchestration.json', import.meta.url), 'utf8'))

function client() {
  const parts = {}
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment',
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect() {},
    useLayoutEffect() {},
  }
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, 'native-' + name]))
  const sandbox = vm.createContext({
    crypto: { randomUUID }, __aiTheaterParts: parts,
    window: { __ModuleLoader__: { load: ({ factory, chunk }) => {
      parts[chunk.split('.')[1]] = factory((id) => id === 'react' ? React : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
    } } },
  })
  for (const chunk of ['assets', 'canvas', 'ui', 'widgets']) vm.runInContext(readFileSync(new URL('../src/client/client.' + chunk + '.js', import.meta.url), 'utf8'), sandbox)
  return parts
}

function elements(tree, predicate = () => true) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap((item) => elements(item, predicate))
  return [...(predicate(tree) ? [tree] : []), ...elements(tree.children, predicate)]
}

function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join('')
  return tree && typeof tree === 'object' ? text(tree.children) : String(tree ?? '')
}

function editor() {
  const parts = client()
  const type = resolveNodeType('portable-note', template)
  type.menu = { fields: ['format', 'tags'], actions: [] }
  let node = { id: 'edit', type: type.id, title: 'Note', data: { ...structuredClone(type.defaults.data), unrelated: 'untouched' } }
  node.data.format.sibling = { keep: 'yes' }
  let writes = 0
  const render = () => parts.widgets.Inspector({
    node, t: (key) => key, nodes: [], models: [], nodeTypes: [type],
    onChange(patch) { writes += 1; node = { ...node, ...patch } },
  })
  return { parts, render, type, value: () => node, writes: () => writes }
}

test('discussion form submits graph planning input without selecting an arbitrary host session', () => {
  const { widgets } = client()
  let submitted
  const tree = widgets.DiscussDialog({ t: (key) => key, hasSelection: true, onClose() {}, onSend(value) { submitted = value } })
  assert.equal(elements(tree, (el) => el.type === widgets.MenuSelect).length, 0)
  elements(tree, (el) => el.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  assert.deepEqual({ ...submitted }, { note: '', includeUpstream: true })
  assert.equal(elements(tree.props.footer, (el) => el.props.type === 'submit')[0].props.disabled, false)
})

test('nested form edits preserve siblings and falsy values and enforce field constraints', () => {
  const view = editor()
  const control = (label) => elements(view.render(), (el) => el.props['aria-label'] === label && el.type === 'native-Input')[0]
  control('Heading').props.onChange({ target: { value: 'Edited' } })
  let data = view.value().data
  assert.equal(data.format.heading, 'Edited')
  assert.deepEqual(data.format.sibling, { keep: 'yes' })
  assert.equal(data.format.audience, 'internal')
  assert.equal(data.format.approved, false)
  assert.equal(data.format.edition, 0)
  assert.equal(data.unrelated, 'untouched')
  const checkbox = elements(view.render(), (el) => el.type === 'native-Checkbox' && el.props.label === 'Approved')[0]
  checkbox.props.onChange(true)
  elements(view.render(), (el) => el.type === 'native-Checkbox' && el.props.label === 'Approved')[0].props.onChange(false)
  const audience = elements(view.render(), (el) => el.type === view.parts.widgets.MenuSelect && el.props.label === 'Audience')[0]
  audience.props.onChange('public')
  data = view.value().data
  assert.equal(data.format.approved, false)
  assert.equal(data.format.audience, 'public')
  assert.equal(data.format.heading, 'Edited')
  const before = view.writes()
  control('Edition').props.onChange({ target: { value: '-1' } })
  control('Heading').props.onChange({ target: { value: 'x'.repeat(121) } })
  audience.props.onChange('invalid')
  assert.equal(view.writes(), before)
  control('Edition').props.onChange({ target: { value: '0' } })
  assert.equal(view.value().data.format.edition, 0)
  assert.equal(control('Edition').props.min, 0)
  assert.equal(control('Edition').props.max, 100)
})

test('list add, edit and remove preserve object siblings and respect maxItems', () => {
  const view = editor()
  const add = () => elements(view.render(), (el) => el.type === 'native-Button' && text(el) === 'addConfigItem')[0]
  add().props.onClick()
  assert.deepEqual(Array.from(view.value().data.tags), ['release', ''])
  const item = elements(view.render(), (el) => el.type === 'native-Input' && el.props['aria-label'] === 'Tags 2')[0]
  item.props.onChange({ target: { value: 'stable' } })
  assert.deepEqual(Array.from(view.value().data.tags), ['release', 'stable'])
  elements(view.render(), (el) => el.props['aria-label'] === 'removeConfigItem Tags 1')[0].props.onClick()
  assert.deepEqual(Array.from(view.value().data.tags), ['stable'])
  while (view.value().data.tags.length < 8) add().props.onClick()
  assert.equal(add().props.disabled, true)
  const before = view.writes()
  add().props.onClick()
  assert.equal(view.writes(), before)
  assert.deepEqual(view.value().data.format.sibling, { keep: 'yes' })
  assert.equal(view.value().data.unrelated, 'untouched')
})

test('structured list item edits and defaults preserve other rows and undeclared item siblings', () => {
  const view = editor()
  view.type.configFields = [{ key: 'tags', label: 'Rows', kind: 'list', maxItems: 3, items: { kind: 'object', fields: [{ key: 'enabled', label: 'Enabled', kind: 'boolean' }] } }]
  view.value().data.tags = [{ enabled: false, note: 'keep' }, { enabled: true, note: 'other' }]
  const checkboxes = elements(view.render(), (el) => el.type === 'native-Checkbox' && el.props.label === 'Enabled')
  assert.equal(checkboxes.length, 2)
  checkboxes[0].props.onChange(true)
  assert.deepEqual(Array.from(view.value().data.tags, (item) => ({ ...item })), [{ enabled: true, note: 'keep' }, { enabled: true, note: 'other' }])
  elements(view.render(), (el) => el.type === 'native-Button' && text(el) === 'addConfigItem')[0].props.onClick()
  assert.equal(view.value().data.tags[2].enabled, false)
  assert.equal(view.value().data.unrelated, 'untouched')
})

test('declarative cards use owning metadata and render only text children, badge and list elements', () => {
  const { widgets } = client()
  const def = resolveNodeType('portable-note', template)
  const node = {
    id: 'card', type: def.id, status: 'done', title: 'Note',
    data: { format: { audience: 'public' }, tags: ['one', '<img src=x onerror=alert(1)>'] },
    output: { summary: '<script>throw 1</script>' },
  }
  const render = (definition) => widgets.NodeCard({ node, t: (key) => key, typeLabel: () => 'Note', nodeTypes: [definition] })
  const tree = render(def)
  assert.equal(elements(tree, (el) => el.type === 'dl' && el.props.className === 'ait-declared-card grid').length, 1)
  assert.equal(elements(tree, (el) => el.props.className === 'ait-declared-badge')[0].children[0], 'public')
  assert.equal(elements(tree, (el) => el.type === 'li').length, 2)
  assert.ok(text(tree).includes('<script>throw 1</script>'))
  assert.equal(elements(tree, (el) => ['script', 'img'].includes(el.type) || Object.hasOwn(el.props, 'dangerouslySetInnerHTML')).length, 0)
  const alternate = structuredClone(def)
  alternate.card.layout = 'stack'
  alternate.card.fields = [{ label: 'Title only', path: ['title'], display: 'text' }]
  assert.equal(elements(render(alternate), (el) => el.type === 'dl' && el.props.className === 'ait-declared-card stack').length, 1)
  assert.equal(text(render(alternate)).includes('throw 1'), false)
})

test('new client nodes copy nested declaration defaults independently', () => {
  const { canvas } = client()
  const def = resolveNodeType('portable-note', template)
  const first = canvas.blankNode('portable-note', 0, 0, def)
  const second = canvas.blankNode('portable-note', 0, 0, def)
  first.data.format.heading = 'local edit'
  first.data.tags.push('local tag')
  assert.equal(second.data.format.heading, 'Release notes')
  assert.deepEqual(Array.from(second.data.tags), ['release'])
  assert.equal(def.defaults.data.format.heading, 'Release notes')
})

test('rich cards render structured content and safe images without executing HTML or URL schemes', () => {
  const { widgets } = client()
  const node = { id: 'rich', type: 'rich-card', data: { tree: '# Scene\n- Subject\n  - Motion', code: '<script>throw 1</script>', images: ['javascript:alert(1)', 'data:image/svg+xml,<svg/>', { id: 'safe-image.png' }] } }
  const type = { id: node.type, card: { version: 1, layout: 'stack', fields: [
    { label: 'Structure', path: ['data', 'tree'], display: 'mindmap' },
    { label: 'Source', path: ['data', 'code'], display: 'code' },
    { label: 'Preview', path: ['data', 'images'], display: 'image' },
  ] } }
  const tree = widgets.NodeCard({ node, nodeTypes: [type], t: (key) => key })
  assert.equal(elements(tree, (el) => el.type === 'li').length, 3)
  assert.equal(elements(tree, (el) => el.type === 'pre')[0].children[0], '<script>throw 1</script>')
  const images = elements(tree, (el) => el.type === 'img')
  assert.equal(images.length, 1)
  assert.equal(images[0].props.src, '/ai-theater/media/safe-image.png')
  assert.equal(images[0].props.alt, 'Preview')
  assert.equal(elements(tree, (el) => el.type === 'script' || el.props.dangerouslySetInnerHTML).length, 0)
})

test('agent cards show live text and open the owning session, while overview cards omit body details', () => {
  const { widgets } = client()
  const node = { id: 'worker', type: 'agent', body: 'Original task', runs: [{ messages: [{ role: 'assistant', text: 'Earlier reply' }] }] }
  let opened
  const tree = widgets.NodeCard({ node, t: (key) => key, activity: { text: 'Latest streamed reply', sessionId: 'live-session', streaming: true }, onOpen: (id) => { opened = id } })
  assert.match(text(tree), /Latest streamed reply/)
  assert.doesNotMatch(text(tree), /Original task|Earlier reply/)
  elements(tree, (el) => el.type === 'native-Button')[0].props.onClick({ stopPropagation() {} })
  assert.equal(opened, 'live-session')
  assert.equal(elements(tree, (el) => el.props['data-streaming'] === true).length, 1)
  const compact = widgets.NodeCard({ node, t: (key) => key, compact: true })
  assert.doesNotMatch(text(compact), /Original task|Earlier reply/)
  assert.match(compact.props.className, /compact/)
})

test('overview includes the viewport after panning beyond graph bounds and supports keyboard navigation', () => {
  const { widgets } = client()
  let jump
  const view = { x: 5000, y: -4000, zoom: 0.5 }
  const tree = widgets.Overview({ canvasRef: { current: { getBoundingClientRect: () => ({ width: 900, height: 600 }) } },
    nodes: [{ id: 'first', x: 100, y: 100 }, { id: 'second', x: 500, y: 400 }], edges: [{ id: 'wire', from: 'first', to: 'second' }],
    view, label: 'Overview', onJump: (value) => { jump = value } })
  const mask = elements(tree, (el) => el.props.className === 'ait-overview-mask')[0].props
  assert.ok(mask.x >= 0 && mask.y >= 0 && mask.x + mask.width <= 216 && mask.y + mask.height <= 136)
  assert.equal(elements(tree, (el) => el.type === 'line').length, 1)
  tree.props.onKeyDown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} })
  assert.equal(jump.x, view.x - 80)
  assert.equal(jump.zoom, view.zoom)
})

test('typed wire selection changes visual type and retains canonical scheduling semantics', () => {
  const { widgets } = client()
  let patch
  const tree = widgets.EdgeInspector({ t: (key) => key, edge: { role: 'source' }, edgeTypes: [{ id: 'evidence', label: 'Evidence', role: 'source' }], onChange: (value) => { patch = value } })
  const select = elements(tree, (el) => el.type === widgets.MenuSelect)[0]
  select.props.onChange('evidence')
  assert.deepEqual({ ...patch }, { role: 'source', type: 'evidence', scope: 'global' })
  select.props.onChange('target')
  assert.equal(patch.type, '')
  assert.equal(patch.role, 'target')
})
