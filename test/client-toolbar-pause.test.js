import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    document: { documentElement: { classList: { remove() {} } }, querySelector() { return null } },
    fetch: async (url, options) => {
      calls.push({ url, options })
      const result = await fetchResult?.(url, options)
      return { ok: true, json: async () => result || { ok: true } }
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
    }, unmount() { for (const { cleanup } of owner.effects.values()) cleanup?.() }, owner }
  }
  return { ...parts, calls, timers, intervals, mount }
}

function elements(tree, type) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap((item) => elements(item, type))
  return [...(tree.type === type ? [tree] : []), ...elements(tree.children, type)]
}

function textOf(tree) {
  if (tree == null || tree === false) return ''
  if (Array.isArray(tree)) return tree.map(textOf).join(' ')
  if (typeof tree !== 'object') return String(tree)
  return textOf(tree.children)
}

function button(tree, predicate) {
  return elements(tree, 'native-Button').find(predicate)
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const node = { id: 'n1', type: 'agent', x: 80, y: 80, status: 'idle' }

async function openToolbar(state, onControls) {
  const harness = clientHarness((_url, options) => {
    const { method, params } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    if (method === 'controls') return onControls(params)
    return { ok: true, revision: 1, project: state.project, projects: state.projects || [], settings: state.settings || {}, nodeTypes: [] }
  })
  const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'session-toolbar', embedded: true, useSessions: () => ({}) })
  const page = harness.mount(element.type, element.props)
  page.render()
  await tick()
  return { harness, page, tree: page.render() }
}

function pillOf(tree) {
  return button(tree, (item) => item.props['aria-label'] === 'runDetails')
}

function pauseOf(tree) {
  return button(tree, (item) => String(item.props.className || '').includes('ait-pause-btn'))
}

function stored(page) {
  const hooks = page.owner.hooks.filter((item) => item && typeof item === 'object' && !item.current)
  return {
    meta: hooks.find((item) => item.settings && Object.hasOwn(item, 'projects')),
    project: hooks.find((item) => item.id && Array.isArray(item.nodes) && item.execution),
  }
}

test('paused live execution shows a paused pill and targets the active project', async () => {
  const calls = []
  const state = {
    project: {
      id: 'play', title: 'Paused play', paused: true, viewport: { x: 12, y: 24, zoom: 0.8 },
      nodes: [node], edges: [], execution: { status: 'running', round: 1, maxRounds: 4 },
    },
    settings: { paused: false, autoRetry: 0 },
    projects: [{ id: 'play', title: 'Paused play' }, { id: 'other', title: 'Other' }],
  }
  const responses = [
    { ok: false },
    { ok: true, projectPaused: false, paused: true, autoRetry: 4, projects: [{ id: 'play', title: 'Paused play', paused: false }, { id: 'other', title: 'Other', paused: true }] },
    {
      ok: true, projectPaused: true, paused: false, autoRetry: 4,
      project: {
        id: 'play', title: 'Server title', paused: true, nodes: [node], edges: [],
        viewport: { x: 1, y: 1, zoom: 3 }, execution: { status: 'running', round: 1, maxRounds: 4 },
      },
    },
  ]
  const opened = await openToolbar(state, (params) => {
    calls.push(params)
    return responses[calls.length - 1]
  })
  try {
    const pill = pillOf(opened.tree)
    const pause = pauseOf(opened.tree)
    const dot = elements(pill, 'span').find((item) => String(item.props.className || '').includes('ait-status-dot'))
    assert.equal(pill.props['data-status'], 'paused')
    assert.equal(pill.props['data-run-status'], 'paused')
    assert.match(textOf(pill), /paused/)
    assert.match(textOf(pill), /1\/4/)
    assert.equal(dot.props.className, 'ait-status-dot')
    assert.match(pause.props.className, /is-paused/)
    assert.match(textOf(pause), /resume/)
    await pause.props.onClick()
    assert.deepEqual(calls[0], { sessionId: 'session-toolbar', paused: false, projectId: 'play' })
    let tree = opened.page.render()
    assert.equal(stored(opened.page).project.paused, true)
    assert.equal(pillOf(tree).props['data-run-status'], 'paused')
    assert.match(pauseOf(tree).props.className, /is-paused/)
    await pauseOf(tree).props.onClick()
    tree = opened.page.render()
    assert.equal(pillOf(tree).props['data-status'], undefined)
    assert.equal(pillOf(tree).props['data-run-status'], 'running')
    assert.doesNotMatch(textOf(pillOf(tree)), /paused/)
    assert.match(textOf(pillOf(tree)), /running/)
    assert.match(textOf(pillOf(tree)), /1\/4/)
    assert.doesNotMatch(pauseOf(tree).props.className, /is-paused/)
    assert.match(textOf(pauseOf(tree)), /pause/)
    assert.equal(stored(opened.page).project.paused, false)
    assert.equal(stored(opened.page).meta.settings.paused, true)
    assert.equal(stored(opened.page).meta.settings.autoRetry, 4)
    assert.equal(stored(opened.page).meta.projects[1].paused, true)
    assert.equal(opened.harness.calls.some((call) => JSON.parse(call.options.body).method === 'saveProject'), false)
    await pauseOf(tree).props.onClick()
    tree = opened.page.render()
    assert.equal(pillOf(tree).props['data-status'], 'paused')
    assert.equal(pillOf(tree).props['data-run-status'], 'paused')
    assert.match(textOf(elements(tree, 'span').find((item) => item.props.className === 'ait-project-title')), /Server title/)
    assert.deepEqual(stored(opened.page).project.viewport, { x: 12, y: 24, zoom: 0.8 })
    assert.equal(stored(opened.page).project.paused, true)
    assert.equal(stored(opened.page).meta.settings.paused, false)
    assert.equal(stored(opened.page).meta.projects.find((item) => item.id === 'play').paused, true)
    assert.equal(stored(opened.page).meta.projects.find((item) => item.id === 'other').paused, true)
    assert.deepEqual(calls[2], { sessionId: 'session-toolbar', paused: true, projectId: 'play' })
  } finally { opened.page.unmount() }
})

test('legacy canvas pause and an explicit running project do not hide the real pause state', async () => {
  const calls = []
  const legacy = {
    project: { id: 'legacy', title: 'Legacy', nodes: [node], edges: [], execution: { status: 'revising', round: 2, maxRounds: 5 } },
    settings: { paused: false, autoRetry: 1 },
    projects: [{ id: 'legacy', title: 'Legacy' }, { id: 'keep', title: 'Keep' }],
  }
  const opened = await openToolbar(legacy, (params) => {
    calls.push(params)
    return { ok: true, paused: true, autoRetry: 3 }
  })
  try {
    assert.equal(pillOf(opened.tree).props['data-run-status'], 'revising')
    assert.equal(pillOf(opened.tree).props['data-status'], undefined)
    assert.match(textOf(pauseOf(opened.tree)), /pause/)
    await pauseOf(opened.tree).props.onClick()
    const tree = opened.page.render()
    assert.deepEqual(calls[0], { sessionId: 'session-toolbar', paused: true, projectId: 'legacy' })
    assert.equal(pillOf(tree).props['data-status'], 'paused')
    assert.equal(pillOf(tree).props['data-run-status'], 'paused')
    assert.match(textOf(pillOf(tree)), /paused/)
    assert.match(textOf(pillOf(tree)), /2\/5/)
    assert.match(textOf(pauseOf(tree)), /resume/)
    assert.equal(stored(opened.page).project.paused, true)
    assert.equal(stored(opened.page).meta.settings.paused, true)
    assert.equal(stored(opened.page).meta.settings.autoRetry, 3)
    assert.equal(stored(opened.page).meta.projects.find((item) => item.id === 'legacy').paused, true)
    assert.equal(stored(opened.page).meta.projects.find((item) => item.id === 'keep').paused, undefined)
    assert.equal(opened.harness.calls.filter((call) => JSON.parse(call.options.body).method === 'saveProject').length, 0)
  } finally { opened.page.unmount() }
  const running = await openToolbar({
    project: { id: 'live', title: 'Live', paused: false, nodes: [node], edges: [], execution: { status: 'running', round: 3, maxRounds: 9 } },
    settings: { paused: true, autoRetry: 0 },
    projects: [],
  }, () => ({ ok: true, paused: true }))
  try {
    assert.equal(pillOf(running.tree).props['data-status'], undefined)
    assert.equal(pillOf(running.tree).props['data-run-status'], 'running')
    assert.match(textOf(pillOf(running.tree)), /running/)
    assert.doesNotMatch(pauseOf(running.tree).props.className, /is-paused/)
    assert.match(textOf(pauseOf(running.tree)), /pause/)
  } finally { running.page.unmount() }
  const done = await openToolbar({
    project: { id: 'done', title: 'Done', paused: true, nodes: [node], edges: [], execution: { status: 'complete', round: 4, maxRounds: 4 } },
    settings: { paused: false },
    projects: [],
  }, () => ({ ok: true }))
  try {
    assert.equal(pillOf(done.tree).props['data-status'], undefined)
    assert.equal(pillOf(done.tree).props['data-run-status'], 'complete')
    assert.match(textOf(pillOf(done.tree)), /complete/)
    assert.match(textOf(pillOf(done.tree)), /4\/4/)
    assert.doesNotMatch(textOf(pillOf(done.tree)), /paused/)
    assert.match(pauseOf(done.tree).props.className, /is-paused/)
  } finally { done.page.unmount() }
})

test('workflow paused gate renders Resume calling workflowControl and terminal/settled workflows hide stale Pause', async () => {
  const workflowCalls = []
  const controlCalls = []
  const harness = clientHarness((_url, options) => {
    const { method, params } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    if (method === 'controls') { controlCalls.push(params); return { ok: true, paused: params.paused } }
    if (method === 'workflowControl') { workflowCalls.push(params); return { ok: true } }
    return {
      ok: true,
      revision: 1,
      project: {
        id: 'wf-paused',
        title: 'Workflow Paused',
        paused: false,
        nodes: [node],
        edges: [],
        workflow: { enabled: true, status: 'paused', round: 1, maxRounds: 5 },
        execution: {
          status: 'paused',
          round: 1,
          maxRounds: 5,
          controls: [{ action: 'resume', label: 'Resume' }],
        },
      },
      projects: [{ id: 'wf-paused', title: 'Workflow Paused' }],
      settings: { paused: false, autoRetry: 0 },
      nodeTypes: [],
    }
  })
  const element = harness.page.TheaterPage({ t: (key) => key, sessionId: 'session-wf', embedded: true, useSessions: () => ({}) })
  const page = harness.mount(element.type, element.props)
  page.render()
  await tick()
  try {
    const tree = page.render()
    const pill = pillOf(tree)
    const pause = pauseOf(tree)
    assert.equal(pill.props['data-status'], 'paused')
    assert.equal(pill.props['data-run-status'], 'paused')
    assert.match(pause.props.className, /is-paused/)
    assert.match(textOf(pause), /resume/)
    await pause.props.onClick()
    assert.deepEqual(workflowCalls, [{ sessionId: 'session-wf', projectId: 'wf-paused', action: 'resume' }])
    assert.equal(controlCalls.length, 0)
  } finally { page.unmount() }

  const terminal = await openToolbar({
    project: {
      id: 'wf-done',
      title: 'Workflow Done',
      paused: false,
      nodes: [{ ...node, status: 'done' }],
      edges: [],
      workflow: { enabled: true, status: 'complete', round: 1, maxRounds: 5 },
      execution: { status: 'complete', round: 1, maxRounds: 5 },
    },
    settings: { paused: false },
    projects: [],
  }, () => ({ ok: true }))
  try {
    assert.equal(pillOf(terminal.tree).props['data-run-status'], 'complete')
    assert.equal(pauseOf(terminal.tree), undefined)
  } finally { terminal.page.unmount() }

  const settledHarness = clientHarness((_url, options) => {
    const { method } = JSON.parse(options.body)
    if (method === 'models') return { ok: true, models: [] }
    return {
      ok: true,
      revision: 1,
      scheduler: { status: 'idle', activeJobs: 0 },
      project: {
        id: 'wf-settled',
        title: 'Workflow Settled',
        paused: false,
        nodes: [{ ...node, status: 'done' }, { id: 'n2', type: 'agent', x: 320, y: 80, status: 'skipped' }],
        edges: [],
        workflow: { enabled: true, status: 'running', round: 1, maxRounds: 5 },
        execution: { status: 'running', round: 1, maxRounds: 5 },
      },
      projects: [],
      settings: { paused: false },
      nodeTypes: [],
    }
  })
  const settledEl = settledHarness.page.TheaterPage({ t: (key) => key, sessionId: 'session-settled', embedded: true, useSessions: () => ({}) })
  const settledPage = settledHarness.mount(settledEl.type, settledEl.props)
  settledPage.render()
  await tick()
  try {
    const tree = settledPage.render()
    assert.equal(pillOf(tree).props['data-run-status'], 'complete')
    assert.equal(pauseOf(tree), undefined)
  } finally { settledPage.unmount() }
})

function assetCss() {
  const parts = {}
  const React = { createElement: (type, props, ...children) => ({ type, props: props || {}, children }) }
  const sandbox = vm.createContext({ __aiTheaterParts: parts, window: { __ModuleLoader__: { load: ({ factory, chunk }) => {
    parts[chunk.split('.')[1]] = factory(() => React)
  } } } })
  vm.runInContext(readFileSync(new URL('../src/client/client.assets.js', import.meta.url), 'utf8'), sandbox)
  return parts.assets.CSS
}

function toolbarDocument(css) {
  const icon = '<svg viewBox="0 0 14 14" aria-hidden="true"><rect width="14" height="14"></rect></svg>'
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; padding: 0; }
    ${css}
    .ait-bar button { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; color: #172033; font: 500 13px/20px "Segoe UI", sans-serif; white-space: nowrap; box-sizing: border-box; }
    .ait-bar svg { width: 14px; height: 14px; display: block; flex: none; }
    #samples { position: absolute; left: 0; top: 80px; }
  </style></head><body>
    <div class="ait-root" id="root" style="width:1440px;height:48px">
      <header class="ait-bar">
        <div class="ait-bar-left">
          <button class="ait-project-trigger" type="button">${icon}<span class="ait-project-title">一个很长很长的分镜项目标题用来验证省略号</span>${icon}</button>
          <span class="ait-bar-stats">128 节点 · 96 连线</span>
        </div>
        <div class="ait-bar-center">
          <button class="ait-add-btn ait-bar-action" type="button" aria-label="添加节点" title="添加节点">${icon}<span class="ait-bar-action-label">添加节点</span></button>
          <button class="ait-bar-action" type="button" aria-label="添加素材" title="添加素材">${icon}<span class="ait-bar-action-label">添加素材</span></button>
          <button class="ait-bar-action" type="button" aria-label="自动整理" title="自动整理">${icon}<span class="ait-bar-action-label">自动整理</span></button>
        </div>
        <div class="ait-bar-right">
          <div class="ait-bar-tools">
            <button type="button" aria-label="Find node" title="Find node">${icon}</button>
            <button class="ait-status-pill" type="button" data-run-status="blocked"><span class="ait-status-dot"></span><span>受阻类型 12</span></button>
            <button class="ait-status-pill ait-alert-pill" type="button"><span>已阻断</span></button>
          </div>
          <button class="ait-status-pill" type="button" data-status="paused" data-run-status="paused"><span class="ait-status-dot"></span><span>已暂停</span><span class="ait-status-round">1/4</span></button>
          <button class="ait-pause-btn is-paused" type="button" aria-label="继续" title="继续">${icon}<span>继续</span></button>
          <button class="ait-bar-action" type="button" aria-label="对话" title="对话">${icon}<span class="ait-bar-action-label">对话</span></button>
        </div>
      </header>
    </div>
    <div id="samples">
      <button class="ait-status-pill" id="live" type="button" data-run-status="running"><span class="ait-status-dot"></span></button>
      <button class="ait-status-pill" id="held" type="button" data-status="paused" data-run-status="paused"><span class="ait-status-dot is-live"></span></button>
    </div>
  </body></html>`
}

function messageText(data) {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString()
  if (Buffer.isBuffer(data)) return data.toString()
  return String(data)
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms)
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
}

async function stopProcess(child) {
  if (!child) return
  if (child.exitCode == null && !child.signalCode) {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL')
      else child.kill('SIGKILL')
    } catch {
      try { child.kill('SIGKILL') } catch {}
    }
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 1000))])
  }
  child.stdout?.destroy()
  child.stderr?.destroy()
}

async function measureToolbar(widths) {
  const baseTmp = tmpdir().length > 60 ? '/tmp' : tmpdir()
  const dir = await mkdtemp(join(baseTmp, 'ait-bar-'))
  const chrome = spawn('google-chrome-stable', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
    `--user-data-dir=${dir}`, '--remote-debugging-port=0', 'about:blank',
  ], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: baseTmp } })
  let log = ''
  let socket
  try {
    const browserUrl = await withTimeout(new Promise((resolve, reject) => {
      chrome.once('error', reject)
      chrome.once('exit', (code) => reject(new Error(`chrome exited ${code}: ${log.slice(-500)}`)))
      const take = (chunk) => {
        log += chunk.toString()
        const match = log.match(/DevTools listening on (ws:\/\/\S+)/)
        if (match) resolve(match[1])
      }
      chrome.stdout.on('data', take)
      chrome.stderr.on('data', take)
    }), 25000, 'chrome startup')
    const base = browserUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*$/, '')
    let tab = null
    for (const method of ['PUT', 'GET']) {
      const response = await fetch(`${base}/json/new?about:blank`, { method })
      if (response.ok) { tab = await response.json(); break }
    }
    if (!tab?.webSocketDebuggerUrl) throw new Error(`chrome tab missing: ${log.slice(-500)}`)
    socket = new WebSocket(tab.webSocketDebuggerUrl)
    await withTimeout(new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }) }), 5000, 'chrome socket')
    let nextId = 0
    const pending = new Map()
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(messageText(event.data))
      const waiter = pending.get(message.id)
      if (!waiter) return
      pending.delete(message.id)
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)))
      else waiter.resolve(message.result)
    })
    const send = (method, params) => {
      const id = ++nextId
      return withTimeout(new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, method, params }))
      }), 8000, method)
    }
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false })
    const tree = await send('Page.getFrameTree')
    await send('Page.setDocumentContent', { frameId: tree.frameTree.frame.id, html: toolbarDocument(assetCss()) })
    const boxes = {}
    for (const width of widths) {
      const evaluated = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
        const root = document.getElementById('root')
        root.style.width = '${width}px'
        const bar = root.querySelector('.ait-bar')
        const pause = bar.querySelector('.ait-pause-btn')
        const status = [...bar.querySelectorAll('.ait-status-pill')].find((item) => item.dataset.runStatus === 'paused')
        const title = bar.querySelector('.ait-project-title')
        const stats = bar.querySelector('.ait-bar-stats')
        const label = bar.querySelector('.ait-bar-action-label')
        const box = (item) => { const rect = item.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height } }
        const pauseBox = box(pause)
        const hit = document.elementFromPoint(pauseBox.left + pauseBox.width / 2, pauseBox.top + pauseBox.height / 2)
        return {
          bar: box(bar), pause: pauseBox, status: box(status),
          title: { client: title.clientWidth, scroll: title.scrollWidth },
          statsDisplay: getComputedStyle(stats).display,
          labelDisplay: getComputedStyle(label).display,
          hit: Boolean(hit && hit.closest('.ait-pause-btn') === pause),
          liveAnimation: getComputedStyle(document.querySelector('#live .ait-status-dot')).animationName,
          heldAnimation: getComputedStyle(document.querySelector('#held .ait-status-dot')).animationName,
        }
      })()` })
      if (evaluated.exceptionDetails) throw new Error(JSON.stringify(evaluated.exceptionDetails))
      boxes[width] = evaluated.result.value
    }
    return boxes
  } finally {
    socket?.close()
    await stopProcess(chrome)
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

function fullyInside(inner, outer, width, name) {
  assert.ok(inner.width > 24, `${width} ${name} width ${inner.width}`)
  assert.ok(inner.height > 12, `${width} ${name} height ${inner.height}`)
  assert.ok(inner.left >= outer.left - 1, `${width} ${name} left ${inner.left} outside ${outer.left}`)
  assert.ok(inner.right <= outer.right + 1, `${width} ${name} right ${inner.right} outside ${outer.right}`)
  assert.ok(inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1, `${width} ${name} vertical clip`)
}

test('pause control stays inside the toolbar at split-screen widths', { timeout: 45000 }, async () => {
  const boxes = await measureToolbar([1440, 740, 600, 520])
  assert.notEqual(boxes[1440].labelDisplay, 'none')
  assert.notEqual(boxes[1440].statsDisplay, 'none')
  assert.equal(boxes[1440].liveAnimation.replaceAll('"', ''), 'ait-pulse')
  assert.equal(boxes[1440].heldAnimation, 'none')
  for (const width of [740, 600, 520]) {
    const box = boxes[width]
    assert.ok(Math.abs(box.bar.width - width) <= 1, `${width} bar is ${box.bar.width}`)
    fullyInside(box.pause, box.bar, width, 'pause')
    fullyInside(box.status, box.bar, width, 'status')
    assert.equal(box.hit, true, `${width} pause button is not clickable`)
    assert.equal(box.labelDisplay, 'none')
    assert.equal(box.statsDisplay, 'none')
    assert.equal(box.heldAnimation, 'none')
    assert.ok(box.title.client >= 24, `${width} title collapsed to ${box.title.client}`)
    assert.ok(box.title.scroll > box.title.client, `${width} title did not ellipsize`)
  }
})
