import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import vm from 'node:vm'
import test from 'node:test'

function clientHarness(fetchResult) {
  const parts = {}, calls = [], timers = new Map(), intervals = new Map()
  let mounted, nextTimer = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment', Component: class {},
    useState(initial) {
      const index = mounted.cursor++, owner = mounted
      if (!(index in owner.hooks)) owner.hooks[index] = typeof initial === 'function' ? initial() : initial
      return [owner.hooks[index], (value) => { owner.hooks[index] = typeof value === 'function' ? value(owner.hooks[index]) : value }]
    },
    useRef(value) {
      const index = mounted.cursor++
      return mounted.hooks[index] ||= { current: value }
    },
    useEffect(effect, deps) {
      const index = mounted.cursor++, old = mounted.effects.get(index)
      if (old && deps?.every((value, i) => value === old.deps[i])) return
      mounted.pending.push(() => { old?.cleanup?.(); mounted.effects.set(index, { deps, cleanup: effect() }) })
    },
  }
  React.useLayoutEffect = React.useEffect
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Switch', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const sandbox = vm.createContext({ crypto: { randomUUID }, AbortController, AbortSignal, __aiTheaterParts: parts,
    setTimeout(fn, ms) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id }, clearTimeout: (id) => timers.delete(id),
    setInterval(fn, ms) { const id = ++nextTimer; intervals.set(id, { fn, ms }); return id }, clearInterval: (id) => intervals.delete(id), requestAnimationFrame() {},
    document: { documentElement: { classList: { remove() {} } }, querySelector(selector) {
      assert.notEqual(selector, '[data-conversation-session]', 'Session selection must come from the host binding, never DOM order.')
      return null
    } },
    fetch: async (url, options) => {
      calls.push({ url, options })
      const result = await fetchResult?.(url, options)
      return { ok: true, json: async () => result || { ok: true, media: { id: 'material-1234567890', kind: 'video' } } }
    },
    window: { addEventListener() {}, removeEventListener() {}, __ModuleLoader__: { load: ({ factory, chunk }) => {
      parts[chunk.split('.')[1]] = factory((id) => id === 'react' ? React : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
    } } },
  })
  for (const chunk of ['assets', 'canvas', 'ui', 'widgets', 'workflow', 'page', 'session', 'settings']) vm.runInContext(readFileSync(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8'), sandbox)
  function mount(component, props) {
    const owner = { hooks: [], effects: new Map(), cursor: 0, pending: [] }
    return { render() {
      mounted = owner; owner.cursor = 0
      const tree = component(props)
      for (const effect of owner.pending.splice(0)) effect()
      return tree
    }, unmount() { for (const { cleanup } of owner.effects.values()) cleanup?.() },
    replayEffects() {
      for (const { cleanup } of owner.effects.values()) cleanup?.()
      owner.effects.clear()
    } }
  }
  return { ...parts, calls, timers, intervals, mount }
}

function elements(tree, type) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap((item) => elements(item, type))
  return [...(tree.type === type ? [tree] : []), ...elements(tree.children, type)]
}

const tick = () => new Promise(setImmediate)

test('settings keep sixty-minute limits and preserve explicitly unlimited execution', async () => {
  let settings = { agentTimeoutMs: 3600000, skillMode: 'free', skillAssignments: {} }
  const harness = clientHarness((_url, options) => {
    const { method, params } = JSON.parse(options.body)
    assert.equal(method, 'settings')
    if (params.agentTimeoutMs !== undefined) settings = { ...settings, agentTimeoutMs: params.agentTimeoutMs }
    return { ok: true, settings, nodeTypes: [] }
  })
  const element = harness.settings.CanvasSettings({ t: key => key, useSessions: () => ({ byId: { owner: { id: 'owner', retainedBy: { mainView: 1 } } } }) })
  const page = harness.mount(element.type, element.props)
  try {
    page.render()
    await tick()
    const field = () => elements(page.render(), 'native-Input').find(item => item.props['aria-label'] === 'agentTimeout')
    const save = () => elements(page.render(), 'native-Button').find(item => item.children.includes('save')).props.onClick()
    assert.equal(field().props.value, '60')
    assert.equal(field().props.max, undefined)
    await save()
    assert.equal(settings.agentTimeoutMs, 3600000)
    field().props.onChange({ target: { value: '0' } })
    await save()
    assert.equal(settings.agentTimeoutMs, 0)
    assert.equal(field().props.value, '0')
    field().props.onChange({ target: { value: '120' } })
    await save()
    assert.equal(settings.agentTimeoutMs, 7200000)
    assert.equal(field().props.value, '120')
  } finally { page.unmount() }
})

test('canvas activity consumes public node previews, recovers polling and displays split workers on their parent card', async () => {
  let attempts = 0
  const project = { id: 'stream-project', title: 'Streaming', nodes: [
    { id: 'parent-card', type: 'agent', x: 80, y: 80, status: 'idle' },
    { id: 'split-worker', type: 'agent', templateId: 'parent-card', x: 80, y: 80, status: 'generating' },
  ], edges: [] }
  const harness = clientHarness((_url, options) => {
    const { method, params } = JSON.parse(options.body)
    if (method === 'activity') {
      assert.equal(params.sessionId, 'parent-session')
      assert.equal(params.projectId, project.id)
      assert.deepEqual(params.nodeIds, ['split-worker'])
      if (++attempts === 1) throw new Error('Temporary connection loss')
      return { ok: true, nodes: [{ id: 'split-worker', sessionId: 'child-session', text: 'Live production reply', streaming: true }] }
    }
    if (method === 'models') return { ok: true, models: [] }
    return { ok: true, revision: 1, project, nodeTypes: [] }
  })
  const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'parent-session', useSessions: () => ({}) })
  const page = harness.mount(element.type, element.props)
  try {
    page.render()
    await tick()
    page.render()
    await tick()
    assert.equal(attempts, 1)
    const retry = [...harness.timers.values()].find((timer) => timer.ms === 1800)
    assert.ok(retry)
    await retry.fn()
    const cards = elements(page.render(), harness.widgets.NodeCard)
    assert.equal(cards.length, 1)
    assert.equal(cards[0].props.node.id, 'parent-card')
    assert.equal(cards[0].props.activity.text, 'Live production reply')
    assert.equal(cards[0].props.activity.sessionId, 'child-session')
    assert.equal(cards[0].props.node.status, 'generating')
  } finally { page.unmount() }
})

test('a full-page canvas opens a child through host navigation without a mounted sidebar', () => {
  const calls = [], slots = new Map()
  let boot
  const parts = { assets: {}, canvas: {}, page: { TheaterPage: 'canvas' }, session: {}, settings: {} }
  const sandbox = vm.createContext({ __aiTheaterParts: parts, window: { __ModuleLoader__: { load({ factory }) {
    boot = factory(() => ({ createElement: (type, props) => ({ type, props }) }))
  } } } })
  vm.runInContext(readFileSync(new URL('../src/client/client.boot.js', import.meta.url), 'utf8'), sandbox)
  boot.applyLoaded({
    effect() {}, locale: { bind: () => (key) => key },
    slots: { inject(_name, apply) { apply() }, register(definition, render) { slots.set(definition.name, render) } },
    layout: { selectPanel: (panel) => calls.push({ panel }) },
    uiWorkspace: { openSession: (address) => calls.push({ address }) },
    sidebarRight: { openResource() { assert.fail('The full canvas has no mounted session sidebar') } },
  })
  const page = slots.get('main')({ sessionId: 'parent' })
  page.props.onOpenSubagent('child', 'parent')
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ panel: null }, { address: { parentSessionId: 'parent', childSessionId: 'child', mode: 'continuable' } }])
  for (const pair of [['', 'parent'], ['child', ''], ['parent', 'parent']]) page.props.onOpenSubagent(...pair)
  assert.equal(calls.length, 2)
})

test('canvas selection follows its session binding and host main retention independently of sidebar DOM', () => {
  const h = clientHarness()
  const snapshot = { byId: {
    'session-sidebar': { id: 'session-sidebar', cwd: '/sidebar', retainedBy: { sidebarRight: 1 } },
    'session-main': { id: 'session-main', cwd: '/main', retainedBy: { mainView: 1 } },
  } }
  const props = { t: (key) => key, useSessions: (selector) => selector(snapshot) }
  const first = h.page.TheaterPage(props)
  assert.equal(first.props.sessionId, 'session-main')
  const embedded = h.page.TheaterPage({ ...props, sessionId: 'session-sidebar' })
  assert.equal(embedded.props.sessionId, 'session-sidebar')
  snapshot.byId['session-main'].projectionValues = { workingDirectory: '/changed-directory' }
  assert.notEqual(h.page.TheaterPage(props).props.key, first.props.key)
  snapshot.byId['session-main'].retainedBy = {}
  assert.equal(h.canvas.mainSessionId(snapshot), '')
  assert.equal(h.calls.length, 0, 'The unbound outer view never requests a global canvas.')
  const unboundOverlay = h.page.TheaterPage({ ...props, embedded: true })
  assert.equal(unboundOverlay.type, 'div')
})

test('every request, upload and workflow control retains its captured source session', async () => {
  const h = clientHarness()
  const one = h.canvas.createSessionClient('session-one')
  const two = h.canvas.createSessionClient('session-two')
  try {
    for (const method of ['state', 'revision', 'saveProject', 'generate', 'workflowStatus', 'workflowControl', 'nodeQuote']) {
      await one.rpc(method, { sessionId: 'wrong-session', projectId: 'project-one' })
      await two.rpc(method, { projectId: 'project-two' })
    }
    for (let i = 0; i < h.calls.length; i++) assert.equal(JSON.parse(h.calls[i].options.body).params.sessionId, i % 2 ? 'session-two' : 'session-one')
    await one.uploadMedia({ size: 128, name: 'one.mp4', type: 'video/mp4' }, undefined, 'project-one')
    assert.match(h.calls.at(-1).url, /sessionId=session-one/)
    await assert.rejects(h.canvas.rpc('state'), /no-session/)
    await assert.rejects(h.canvas.uploadMedia({ size: 128 }), /no-session/)
  } finally { one.dispose(); two.dispose() }
})

test('disposing an old session rejects late responses and prevents subsequent saves or controls', async () => {
  let release
  const h = clientHarness(() => new Promise((resolve) => { release = resolve }))
  const old = h.canvas.createSessionClient('session-old')
  const pending = old.rpc('state')
  old.dispose()
  release({ ok: true, project: { id: 'old-project' } })
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(old.rpc('saveProject', { project: { id: 'old-project' } }), { name: 'AbortError' })
  await assert.rejects(old.rpc('workflowControl', { action: 'resume' }), { name: 'AbortError' })
  assert.equal(h.calls.length, 1)
  assert.equal(h.calls[0].options.signal.aborted, true)
})

test('navigation cancels the old delayed viewport save and loads the new canvas without a page refresh', async () => {
  const h = clientHarness((_url, options) => {
    const { method, params } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    return { ok: true, revision: 1, settings: {}, projects: [], project: { id: `project-${params.sessionId}`, title: params.sessionId, viewport: { x: 48, y: 48, zoom: 1 }, nodes: [], edges: [] } }
  })
  const props = (id) => ({ t: (key) => key, sessionId: id, embedded: true, useSessions: (selector) => selector({ byId: {} }) })
  const oldElement = h.page.TheaterPage(props('old'))
  const old = h.mount(oldElement.type, oldElement.props)
  old.render(); await tick()
  const tree = old.render()
  elements(tree, h.widgets.Overview)[0].props.onJump({ x: 100, y: 100, zoom: 1 })
  assert.equal([...h.timers.values()].some((timer) => timer.ms === 450), true)
  old.unmount()
  assert.equal(h.timers.size, 0)
  const currentElement = h.page.TheaterPage(props('current'))
  assert.notEqual(currentElement.props.key, oldElement.props.key)
  const current = h.mount(currentElement.type, currentElement.props)
  current.render(); await tick()
  const currentTree = JSON.stringify(current.render())
  assert.match(currentTree, /"children":\["current"\]/)
  assert.doesNotMatch(currentTree, /"children":\["old"\]/)
  assert.equal(h.calls.some((call) => JSON.parse(call.options.body).method === 'saveProject'), false)
  assert.equal(h.calls.filter((call) => JSON.parse(call.options.body).method === 'state').length, 2)
  current.unmount()
})

test('quoted nodes keep their originating session in the reference instead of whichever chat is visible later', () => {
  const h = clientHarness()
  let reference, scoped
  const shell = { actions: { captureInsertion: () => ({ end: 0, draftRev: 1 }) }, insertReference(value) { reference = value; return true } }
  const ctx = { sessions: { scope(id) { scoped = id; return { get: () => ({ input: { for: () => shell } }) } } } }
  assert.equal(h.session.quoteNodeIntoSession(ctx, 'session-origin', { id: 'node-123', type: 'record', title: 'Chosen node' }, { id: 'project-123' }, (key) => key), true)
  assert.equal(scoped, 'session-origin')
  assert.equal(reference.ref, 'session-origin:project-123:node-123')
})

test('revision polling displays an imported project and saves pending edits only to their original graph', async () => {
  for (const dirty of [false, true]) {
    let active = 'original', revision = 1
    const graphs = Object.fromEntries(['original', 'imported'].map((id) => [id, { id, title: `${id} canvas`, nodes: [], edges: [], viewport: { x: 48, y: 48, zoom: 1 } }]))
    const saved = []
    const harness = clientHarness((_url, options) => {
      const { method, params } = JSON.parse(options.body)
      if (method === 'models') return { ok: true, models: [] }
      if (method === 'revision') return { ok: true, revision, activeProjectId: active }
      if (method === 'saveProject') {
        saved.push(params.project)
        graphs[params.project.id] = params.project
        return { ok: true, revision: ++revision, project: params.project }
      }
      return { ok: true, revision, settings: {}, projects: [], project: graphs[active] }
    })
    const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'import-owner', useSessions: (select) => select({ byId: {} }) })
    const page = harness.mount(element.type, element.props)
    page.render()
    await tick()
    const tree = page.render()
    if (dirty) elements(tree, harness.widgets.Overview)[0].props.onJump({ x: 140, y: 90, zoom: 0.8 })
    active = 'imported'
    revision += 1
    await [...harness.intervals.values()].find((timer) => timer.ms === 4000).fn()
    const displayed = JSON.stringify(page.render())
    assert.match(displayed, /imported canvas/)
    assert.doesNotMatch(displayed, /original canvas/)
    assert.equal(saved.length, dirty ? 1 : 0)
    if (dirty) {
      assert.equal(saved[0].id, 'original')
      assert.equal(saved[0].viewport.zoom, 0.8)
    }
    assert.equal(harness.timers.size, 0)
    page.unmount()
    assert.equal(harness.intervals.size, 0)
  }
})

test('effect replay replaces an aborted session client and still loads the bound canvas', async () => {
  const h = clientHarness((_url, options) => {
    const { method } = JSON.parse(options.body)
    return method === 'models' ? { ok: true, models: [] } : { ok: true, revision: 1, settings: {}, projects: [],
      project: { id: 'project-replayed', title: 'Replayed canvas', nodes: [], edges: [] } }
  })
  const element = h.page.TheaterPage({ t: (key) => key, sessionId: 'session-replayed', embedded: true,
    useSessions: (select) => select({ byId: {} }) })
  const page = h.mount(element.type, element.props)
  page.render()
  page.replayEffects()
  page.render()
  await tick()
  assert.match(JSON.stringify(page.render()), /Replayed canvas/)
  assert.equal(h.calls.filter((call) => JSON.parse(call.options.body).method === 'state').length, 2)
  assert.equal(h.calls[0].options.signal.aborted, true)
  assert.equal(h.calls[1].options.signal.aborted, false)
  page.unmount()
})

test('canvas toolbar surfaces blocked nodeTypeErrors and displays details on click', async () => {
  const project = {
    id: 'broken-types',
    title: 'Blocked types demo',
    nodes: [{ id: 'n1', type: 'missing-type', x: 80, y: 80, status: 'error' }],
    edges: [],
    nodeTypeErrors: [{ index: 0, id: 'missing-type', error: 'installed-node-type-unavailable', detail: 'Plugin missing' }],
  }
  const harness = clientHarness((_url, options) => {
    const { method } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    return { ok: true, revision: 1, project, nodeTypes: [] }
  })
  const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'session-err', useSessions: () => ({}) })
  const page = harness.mount(element.type, element.props)
  try {
    page.render()
    await tick()
    const tree = page.render()
    const warn = elements(tree, 'native-Button').find((btn) => btn.props['data-run-status'] === 'blocked')
    assert.ok(warn)
    warn.props.onClick()
    const after = JSON.stringify(page.render())
    assert.match(after, /missing-type: Plugin missing/)
  } finally {
    page.unmount()
  }
})

test('previewPrompt collects safe declared card screenshots into PreviewDialog media', async () => {
  const nodeTypes = [{
    id: 'evidence-card',
    group: 'text',
    card: { version: 1, layout: 'stack', fields: [{ label: 'Frames', path: ['data', 'frames'], display: 'image' }] },
  }]
  const project = {
    id: 'evidence-proj',
    title: 'Evidence',
    nodes: [{
      id: 'ev-1',
      type: 'evidence-card',
      title: 'Render Proof',
      x: 80,
      y: 80,
      status: 'done',
      body: 'Checked render.',
      data: { frames: ['/ai-theater/media/shot-1.png', 'javascript:nope()'] },
    }],
    edges: [],
  }
  const harness = clientHarness((_url, options) => {
    const { method } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    if (method === 'preview') return { ok: true, prompt: 'Checked render.' }
    return { ok: true, revision: 1, project, nodeTypes }
  })
  const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'session-ev', useSessions: () => ({}) })
  const page = harness.mount(element.type, element.props)
  try {
    page.render()
    await tick()
    const tree = page.render()
    const card = elements(tree, harness.widgets.NodeCard)[0]
    assert.equal(card.props.node.id, 'ev-1')
    const canvasDiv = elements(tree, 'div').find((el) => el.props.className === 'ait-canvas')
    canvasDiv.props.onPointerDown({
      button: 0,
      clientX: 100,
      clientY: 100,
      target: { closest: (sel) => sel === '[data-node]' ? { dataset: { node: 'ev-1' } } : null },
    })
    const selectedTree = page.render()
    const selectedCard = elements(selectedTree, harness.widgets.NodeCard)[0]
    const previewBtn = elements(selectedCard.props.quickBar, 'native-Button').find((btn) => btn.props.title === 'actPreview')
    assert.ok(previewBtn)
    previewBtn.props.onClick({ stopPropagation() {} })
    await tick()
    await tick()
    const previewTree = page.render()
    const modal = elements(previewTree, harness.widgets.PreviewDialog)[0]
    assert.ok(modal)
    assert.deepEqual(Array.from(modal.props.preview.media, (m) => m.url), ['/ai-theater/media/shot-1.png'])
    assert.equal(harness.calls.some((call) => JSON.parse(call.options.body).method === 'saveProject'), false)
  } finally {
    page.unmount()
  }
})

test('CanvasPage auto-opens BlockingAlertDialog on fatal blockingAlert, supports dismiss/reopen, locate, and dismissAlert resume', async () => {
  let alertState = {
    id: 'halt-001',
    code: 'no-key',
    severity: 'fatal',
    nodeId: 'shot-1',
    nodeTitle: '开场帧',
    message: 'no-key',
    action: 'settings',
    pausedCanvas: true,
    at: '2026-11-24T14:00:00.000Z',
  }
  const dismissedCalls = []
  const projectFor = () => ({
    id: 'halt-proj',
    title: 'Halt Demo',
    nodes: [{ id: 'shot-1', type: 'image', title: '开场帧', x: 240, y: 120, status: 'error', error: 'no-key' }],
    edges: [],
    blockingAlert: alertState,
  })
  const harness = clientHarness((_url, options) => {
    const { method, params } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    if (method === 'dismissAlert') {
      dismissedCalls.push(params)
      alertState = null
      return { ok: true, revision: 2, project: projectFor() }
    }
    return { ok: true, revision: 1, project: projectFor() }
  })
  const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'session-halt', useSessions: () => ({}) })
  const page = harness.mount(element.type, element.props)
  try {
    page.render()
    await tick()
    const openedTree = page.render()
    const modal = elements(openedTree, harness.widgets.BlockingAlertDialog)[0]
    assert.ok(modal)
    assert.equal(modal.props.alert.code, 'no-key')
    modal.props.onDismiss()
    const dismissedTree = page.render()
    assert.equal(elements(dismissedTree, harness.widgets.BlockingAlertDialog).length, 0)
    const pill = elements(dismissedTree, 'native-Button').find((btn) => btn.props['data-alert-severity'] === 'fatal')
    assert.ok(pill)
    pill.props.onClick()
    const reopenedTree = page.render()
    const reopened = elements(reopenedTree, harness.widgets.BlockingAlertDialog)[0]
    assert.ok(reopened)
    reopened.props.onLocate('shot-1')
    const locatedTree = page.render()
    assert.equal(elements(locatedTree, harness.widgets.Inspector)[0]?.props.node.id, 'shot-1')
    const pillAgain = elements(locatedTree, 'native-Button').find((btn) => btn.props['data-alert-severity'] === 'fatal')
    pillAgain.props.onClick()
    const readyTree = page.render()
    await elements(readyTree, harness.widgets.BlockingAlertDialog)[0].props.onResume()
    await tick()
    assert.equal(dismissedCalls.length, 1)
    assert.equal(dismissedCalls[0].projectId, 'halt-proj')
    assert.equal(dismissedCalls[0].alertId, 'halt-001')
    assert.equal(dismissedCalls[0].resume, true)
    assert.equal(dismissedCalls[0].retryNode, true)
    const clearedTree = page.render()
    assert.equal(elements(clearedTree, harness.widgets.BlockingAlertDialog).length, 0)
    assert.equal(elements(clearedTree, 'native-Button').some((btn) => btn.props['data-alert-severity']), false)
  } finally {
    page.unmount()
  }
})
