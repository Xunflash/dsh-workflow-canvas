import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID, webcrypto } from 'node:crypto'
import vm from 'node:vm'
import test from 'node:test'

function loadClient({ crypto = { randomUUID }, freezeEntropy = false } = {}) {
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
    crypto,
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
  if (crypto === null) delete sandbox.crypto
  if (freezeEntropy) vm.runInContext('Date.now = () => 1761955200000; Math.random = () => 0;', sandbox)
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
  if (Array.isArray(tree)) return tree.map(textOf).join(' ')
  if (typeof tree !== 'object') return String(tree)
  return textOf(tree.children)
}

const t = (key) => key

test('client IDs retain the native UUID generator when available', () => {
  const crypto = { randomUUID() { assert.equal(this, crypto); return 'native-uuid' } }
  const { canvas } = loadClient({ crypto })
  assert.equal(canvas.createId(), 'native-uuid')
  assert.equal(canvas.blankNode('agent', 0, 0).id, 'native-uuid')
})

test('LAN HTTP creates distinct UUID-v4 canvas IDs without the secure-context-only randomUUID API', () => {
  const crypto = { getRandomValues(array) { assert.equal(this, crypto); return webcrypto.getRandomValues(array) } }
  const { canvas } = loadClient({ crypto })
  const ids = Array.from({ length: 1000 }, () => canvas.createId())
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.every((id) => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)))
  assert.match(canvas.blankNode('agent', 1, 2).id, /^[a-f0-9-]{36}$/)
})

test('UI ID fallback stays unique without any Web Crypto, even in a single clock tick with repeated random values', () => {
  for (const crypto of [null, {}]) {
    const { canvas } = loadClient({ crypto, freezeEntropy: true })
    const ids = Array.from({ length: 1000 }, () => canvas.createId())
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(ids.every((id) => /^[A-Za-z0-9-]{1,80}$/.test(id)))
    assert.ok(canvas.blankNode('agent', 0, 0).id)
  }
})

test('frontend context defaults isolate sessions and preserve explicit policy', () => {
  const { canvas } = loadClient()
  const defaults = canvas.contextDefaults()
  assert.equal(defaults.mode, 'linked')
  assert.equal(defaults.session, 'fresh')
  assert.equal(defaults.maxChars, 64000)
  assert.equal(defaults.includeTarget, false)
  const explicit = canvas.contextDefaults({ mode: 'explicit', nodeIds: ['source-1'], excludeNodeIds: ['private-1'], session: 'reuse', includeSkills: false, maxChars: 9000 })
  assert.equal(explicit.mode, 'explicit')
  assert.equal(explicit.nodeIds[0], 'source-1')
  assert.equal(explicit.excludeNodeIds[0], 'private-1')
  assert.equal(explicit.includeSkills, false)
  assert.equal(explicit.maxChars, 9000)
  assert.equal(canvas.blankNode('agent', 5, 6).context.session, 'fresh')
})

test('frontend custom type and role labels do not collapse to builtin defaults', () => {
  const { canvas } = loadClient()
  assert.equal(canvas.typeLabel(t, { id: 'research', label: 'Research notes' }, 'research'), 'Research notes')
  assert.equal(canvas.typeLabel(t, { id: 'research' }, 'research'), 'research')
  const roles = canvas.roleOptions(t, ['writer', 'researcher'], 'external-reviewer')
  assert.equal(roles.find((item) => item.value === 'researcher').label, 'researcher')
  assert.ok(roles.some((item) => item.value === 'external-reviewer'))
  const defaults = {
    prompt: 'Research this', title: 'Kept title', body: 'Kept body',
    data: { nested: { limit: 3 } }, context: { mode: 'none', nodeIds: ['source-1', { id: 'not-a-string' }], excludeNodeIds: ['private-1'] },
    paused: true, frozen: true, images: [{ id: 'pic' }], slots: [{ id: 'slot' }],
    poster: { id: 'poster' }, lastRequest: { at: 'now' }, inputHash: 'hash', review: 'needs-review',
    channel: [{ from: 'lead', text: 'hello' }], liveSessionId: 'live-1',
  }
  const created = canvas.blankNode('research', 10, 20, { defaults })
  assert.equal(created.prompt, 'Research this')
  assert.equal(created.title, 'Kept title')
  assert.equal(created.body, 'Kept body')
  assert.equal(created.context.mode, 'none')
  assert.equal(Array.isArray(created.context.nodeIds), true)
  assert.equal(Array.isArray(created.context.excludeNodeIds), true)
  assert.equal(created.context.nodeIds.length, 1)
  assert.equal(created.context.nodeIds[0], 'source-1')
  assert.equal(created.context.excludeNodeIds[0], 'private-1')
  created.context.nodeIds[0] = 'replaced'
  created.context.nodeIds.push('added')
  created.context.excludeNodeIds.push('added')
  assert.equal(defaults.context.nodeIds.length, 2)
  assert.equal(defaults.context.nodeIds[0], 'source-1')
  assert.equal(defaults.context.nodeIds[1].id, 'not-a-string')
  assert.equal(defaults.context.excludeNodeIds.length, 1)
  assert.equal(defaults.context.excludeNodeIds[0], 'private-1')
  assert.equal(created.data.nested.limit, 3)
  assert.equal(created.paused, false)
  assert.equal(created.frozen, false)
  assert.equal(Array.isArray(created.images) && created.images.length, 0)
  assert.equal(Array.isArray(created.slots) && created.slots.length, 0)
  assert.equal(created.poster, null)
  assert.equal(created.lastRequest, null)
  assert.equal(created.inputHash, '')
  assert.equal(created.review, '')
  assert.equal(Array.isArray(created.channel) && created.channel.length, 0)
  assert.equal(created.liveSessionId, '')
  created.data.nested.limit = 4
  assert.equal(defaults.data.nested.limit, 3)
  assert.equal(defaults.paused, true)
  assert.equal(defaults.frozen, true)
  assert.equal(defaults.images[0].id, 'pic')
  assert.equal(defaults.slots[0].id, 'slot')
  assert.equal(defaults.poster.id, 'poster')
  assert.equal(defaults.lastRequest.at, 'now')
  assert.equal(defaults.inputHash, 'hash')
  assert.equal(defaults.review, 'needs-review')
  assert.equal(defaults.channel[0].text, 'hello')
  assert.equal(defaults.liveSessionId, 'live-1')
})

test('agent inspector exposes task, model and context even with the old server menu', () => {
  const { widgets } = loadClient()
  const patches = []
  const tree = widgets.Inspector({
    t, node: { id: 'agent-1', type: 'agent', body: 'Implement feature', role: 'researcher' }, nodes: [], models: [], agentRoles: ['writer', 'researcher'],
    nodeTypes: [{ id: 'agent', group: 'agent', menu: { fields: ['role'], actions: ['preview'] } }],
    onChange: (patch) => patches.push(patch),
  })
  const body = elements(tree, 'textarea').find((item) => item.props.value === 'Implement feature')
  assert.ok(body)
  body.props.onChange({ target: { value: 'Updated task' } })
  assert.equal(patches[0].body, 'Updated task')
  assert.equal(elements(tree, widgets.ContextEditor).filter((item) => item.props.compact).length, 1)
  const role = elements(tree, widgets.MenuSelect).find((item) => item.props.label === 'agentRole')
  assert.equal(role.props.value, 'researcher')
  assert.ok(role.props.options.some((item) => item.value === 'researcher'))
})

test('custom checker roles can edit allowed commands using their registered capabilities', () => {
  const { widgets } = loadClient()
  const tree = widgets.Inspector({
    t, node: { id: 'checker', type: 'agent', role: 'custom-checker', checks: ['node --test'] }, nodes: [], models: [],
    agentRoleDefinitions: [{ id: 'custom-checker', tools: ['edit_node', 'run_check'] }], onChange() {},
  })
  assert.ok(elements(tree, 'textarea').some((item) => item.props.value === 'node --test'))
})

test('dirty graph reconciliation adopts generated output and workflow history without overwriting config edits', () => {
  const { canvas } = loadClient()
  const local = { id: 'project', nodes: [{ id: 'node', type: 'custom', inputHash: 'before', data: { input: 'local edit' } }], edges: [] }
  const remote = { id: 'project', workflow: { round: 2 }, events: [{ kind: 'run' }], diagnostics: [{ message: 'failure' }], nodes: [{ id: 'node', type: 'custom', status: 'done', inputHash: 'after', data: { input: 'original' }, output: { result: 'new output' } }], edges: [] }
  const merged = canvas.adoptRemoteGraph(local, remote)
  assert.equal(merged.nodes[0].output.result, 'new output')
  assert.equal(merged.nodes[0].data.input, 'local edit')
  assert.equal(merged.workflow.round, 2)
  assert.equal(merged.events[0].kind, 'run')
  assert.equal(merged.diagnostics[0].message, 'failure')
})

test('dirty graph reconciliation refreshes target evidence without overwriting edge configuration', () => {
  const { canvas } = loadClient()
  const nodes = [{ id: 'agent', type: 'agent' }, { id: 'output', type: 'record' }]
  const localEdge = { id: 'target', from: 'agent', to: 'output', role: 'target', priority: 8, loopLimit: 3, fromSide: 'left', toSide: 'right', readHash: 'old-read', selfStamp: 'old-self', sourceStamp: 'old-source', loopCount: 1, verdict: 'revise' }
  const remoteEdge = { ...localEdge, priority: 0, loopLimit: 1, fromSide: 'right', toSide: 'left', readHash: 'new-read', selfStamp: 'new-self', sourceStamp: 'new-source', loopCount: 2, verdict: 'pass' }
  const merged = canvas.adoptRemoteGraph({ id: 'project', nodes, edges: [localEdge] }, { id: 'project', nodes, edges: [remoteEdge] })
  const edge = merged.edges[0]
  for (const key of ['readHash', 'selfStamp', 'sourceStamp', 'loopCount', 'verdict']) assert.equal(edge[key], remoteEdge[key])
  for (const key of ['from', 'to', 'role', 'priority', 'loopLimit', 'fromSide', 'toSide']) assert.equal(edge[key], localEdge[key])
  assert.equal(localEdge.readHash, 'old-read')
  assert.equal(remoteEdge.priority, 0)

  const cleared = canvas.mergeMedia(merged, { id: 'project', nodes, edges: [{ ...remoteEdge, readHash: '', selfStamp: '', sourceStamp: '', loopCount: 0, verdict: '' }] }).edges[0]
  assert.equal(cleared.readHash, '')
  assert.equal(cleared.selfStamp, '')
  assert.equal(cleared.sourceStamp, '')
  assert.equal(cleared.loopCount, 0)
  assert.equal(cleared.verdict, '')
})

test('new or reconfigured edges do not inherit target evidence and remote additions retain it', () => {
  const { canvas } = loadClient()
  const nodes = [{ id: 'agent', type: 'agent' }, { id: 'output', type: 'record' }, { id: 'other', type: 'record' }]
  const evidence = { readHash: 'read', selfStamp: 'self', sourceStamp: 'source', loopCount: 2, verdict: 'pass' }
  const original = { id: 'target', from: 'agent', to: 'output', role: 'target', priority: 4, loopLimit: 3, ...evidence }
  for (const patch of [{ id: 'new-local' }, { from: 'other' }, { to: 'other' }, { role: 'source' }]) {
    const edge = { ...original, ...patch }
    const merged = canvas.adoptRemoteGraph({ id: 'project', nodes, edges: [edge] }, { id: 'project', nodes, edges: [original] })
    const changed = merged.edges.find((item) => item.id === edge.id)
    for (const key of ['readHash', 'selfStamp', 'sourceStamp', 'verdict']) assert.equal(changed[key], '')
    assert.equal(changed.loopCount, 0)
    for (const key of ['id', 'from', 'to', 'role', 'priority', 'loopLimit']) assert.equal(changed[key], edge[key])
  }
  const merged = canvas.adoptRemoteGraph({ id: 'project', nodes, edges: [] }, { id: 'project', nodes, edges: [original] })
  for (const key of Object.keys(evidence)) assert.equal(merged.edges[0][key], evidence[key])
})

test('write-back links permit feedback cycles without introducing source dependency cycles', () => {
  const { canvas } = loadClient()
  const agent = { id: 'reviewer', type: 'agent' }
  const output = { id: 'output', type: 'record' }
  const edges = [{ from: output.id, to: agent.id, role: 'source' }]
  assert.equal(canvas.defaultEdgeRole(agent, output), 'target')
  assert.equal(canvas.defaultEdgeRole(output, agent), 'source')
  assert.equal(canvas.defaultEdgeRole({ type: 'skill' }, agent), 'skill')
  assert.equal(canvas.wouldCreateCycle(edges, agent.id, output.id, 'target'), false)
  assert.equal(canvas.wouldCreateCycle(edges, agent.id, output.id, 'source'), true)
  assert.equal(canvas.wouldCreateCycle([{ from: output.id, to: agent.id, role: 'target' }], agent.id, output.id, 'source'), false)
})

test('custom node menu fields remain editable and custom labels are shown', () => {
  const { widgets } = loadClient()
  let patch
  const tree = widgets.Inspector({
    t, node: { id: 'research-1', type: 'research', data: { goal: 'Inspect tests', preserved: true } }, nodes: [], models: [],
    nodeTypes: [{ id: 'research', label: 'Research notes', menu: { fields: ['goal'], actions: ['preview'] } }],
    onChange: (value) => { patch = value },
  })
  assert.match(textOf(tree), /Research notes/)
  const field = elements(tree, widgets.DataField)[0]
  const goal = elements(widgets.DataField(field.props), 'textarea').find((item) => item.props.value === 'Inspect tests')
  assert.ok(goal)
  goal.props.onChange({ target: { value: 'Inspect runtime' } })
  assert.equal(patch.data.goal, 'Inspect runtime')
  assert.equal(patch.data.preserved, true)
})

test('frozen material cards do not offer a generation retry', () => {
  const { widgets } = loadClient()
  for (const frozen of [true, false]) {
    const tree = widgets.NodeCard({ t, node: { id: 'input-material', type: 'image', status: 'done', frozen, x: 0, y: 0 }, onRetry() {} })
    assert.equal(elements(tree, 'native-Button').filter((button) => textOf(button) === 'retryNode').length, frozen ? 0 : 1)
  }
})

test('explicit context selection and exclusions preserve unrelated policy fields', () => {
  const { widgets } = loadClient()
  const patches = []
  const node = { id: 'agent-1', context: { mode: 'explicit', nodeIds: ['source-1'], excludeNodeIds: [], session: 'fresh', includeSkills: false } }
  const tree = widgets.ContextEditor({ t, node, nodes: [node, { id: 'source-1', title: 'Source' }, { id: 'source-2', title: 'Other' }], onChange: (patch) => patches.push(patch) })
  const sourceFields = elements(tree, 'fieldset')
  const selected = elements(sourceFields[0], 'native-Checkbox')
  assert.equal(selected[0].props.checked, true)
  selected[1].props.onChange(true)
  assert.equal(patches[0].context.nodeIds.join(','), 'source-1,source-2')
  assert.equal(patches[0].context.includeSkills, false)
  elements(sourceFields[1], 'native-Checkbox')[0].props.onChange(true)
  assert.equal(patches[1].context.excludeNodeIds[0], 'source-1')
})

test('agent preview displays compiled packet and manifest while retaining worker session links', () => {
  const { widgets } = loadClient()
  let opened = ''
  const tree = widgets.PreviewDialog({
    t, preview: { title: 'Agent', workers: [{ id: 'worker-1', title: 'Worker', sessionId: 'child-1' }], output: { result: 'EXECUTOR RESULT' }, context: { packet: 'ONLY ALLOWED CONTEXT', manifest: { excluded: ['private-1'], truncated: true } } },
    onOpen: (id) => { opened = id },
  })
  assert.match(textOf(tree), /ONLY ALLOWED CONTEXT/)
  assert.match(textOf(tree), /private-1/)
  assert.match(textOf(tree), /truncated/)
  assert.match(textOf(tree), /EXECUTOR RESULT/)
  const worker = elements(tree, 'native-Button').find((item) => item.props.className === 'ait-worker-tab')
  worker.props.onClick()
  assert.equal(opened, 'child-1')
})

test('workflow progress is a shared extension presentation, not a node-role configuration wizard', () => {
  const { workflow, widgets } = loadClient()
  assert.equal(widgets.WorkflowDialog, undefined)
  const tree = workflow.RunStatus({ t, execution: { capabilityId: 'arbitrary-extension', title: 'Batch review', status: 'running', round: 2,
    controls: [{ action: 'pause' }], history: [{ kind: 'review', message: 'Two issues found.' }] }, busy: false, error: '', confirmation: null,
    acknowledged: false, onAcknowledge() {}, onRequest() {}, onControl() {}, onCancel() {}, onClose() {} })
  assert.match(JSON.stringify(tree), /Batch review/)
  assert.match(JSON.stringify(tree), /Two issues found/)
  assert.equal(elements(tree, 'native-Checkbox').length, 0)
})

test('node cards apply a hex accent and ignore a bad one', () => {
  const { widgets } = loadClient()
  const node = { id: 'accent-card', type: 'accent-card', x: 12, y: 24 }
  const good = widgets.NodeCard({ t, node, appearance: { accent: '#1A2B3C' } })
  assert.equal(good.props.style.borderColor, '#1A2B3C')
  assert.deepEqual(Object.keys(good.props.style), ['left', 'top', 'borderColor'])
  assert.equal(good.props.style.left, 12)
  assert.equal(good.props.style.top, 24)
  const goodKind = elements(good, 'span').find((item) => item.props.className === 'ait-kind')
  const goodTitle = elements(good, 'span').find((item) => item.props.className === 'ait-node-title')
  assert.equal(goodKind.props.style.color, '#1A2B3C')
  assert.deepEqual(Object.keys(goodKind.props.style), ['color'])
  assert.equal(goodTitle.props.style.color, '#1A2B3C')
  assert.deepEqual(Object.keys(goodTitle.props.style), ['color'])
  const lower = widgets.NodeCard({ t, node, appearance: { accent: '#abcdef' } })
  assert.equal(lower.props.style.borderColor, '#abcdef')
  const lowerKind = elements(lower, 'span').find((item) => item.props.className === 'ait-kind')
  const lowerTitle = elements(lower, 'span').find((item) => item.props.className === 'ait-node-title')
  assert.equal(lowerKind.props.style.color, '#abcdef')
  assert.deepEqual(Object.keys(lowerKind.props.style), ['color'])
  assert.equal(lowerTitle.props.style.color, '#abcdef')
  assert.deepEqual(Object.keys(lowerTitle.props.style), ['color'])
  for (const appearance of [undefined, null, '#1A2B3C', { accent: 'red' }, { accent: '#12' }, { accent: '#1122334' }, { accent: '#gggggg' }, { color: '#112233' }]) {
    const tree = widgets.NodeCard({ t, node, appearance })
    const kind = elements(tree, 'span').find((item) => item.props.className === 'ait-kind')
    const title = elements(tree, 'span').find((item) => item.props.className === 'ait-node-title')
    assert.equal(Object.hasOwn(tree.props.style, 'borderColor'), false)
    assert.deepEqual(Object.keys(tree.props.style), ['left', 'top'])
    assert.equal(tree.props.style.left, 12)
    assert.equal(tree.props.style.top, 24)
    assert.equal(kind.props.style, undefined)
    assert.equal(title.props.style, undefined)
  }
})

test('inspector renders a boolean config field and preserves sibling data', () => {
  const { widgets } = loadClient()
  let patch
  const tree = widgets.Inspector({
    t,
    node: { id: 'card-1', type: 'accent-card', data: { enabled: false, takes: 3, note: 'plain', kept: 'sibling' } },
    nodes: [],
    models: [],
    nodeTypes: [{
      id: 'accent-card',
      label: 'Accent card',
      menu: { fields: ['enabled', 'takes', 'note', 'goal'], actions: ['preview'] },
      configFields: [
        { key: 'enabled', label: 'Enabled', kind: 'boolean' },
        { key: 'takes', label: 'Takes', kind: 'number' },
        { key: 'note', label: 'Note', kind: 'string' },
      ],
    }],
    onChange: (value) => { patch = value },
  })
  const enabled = elements(tree, 'native-Checkbox').find((item) => item.props.label === 'Enabled')
  assert.ok(enabled)
  assert.equal(enabled.props.checked, false)
  enabled.props.onChange(true)
  assert.equal(patch.data.enabled, true)
  assert.equal(patch.data.takes, 3)
  assert.equal(patch.data.note, 'plain')
  assert.equal(patch.data.kept, 'sibling')
  const takes = elements(tree, 'native-Input').find((item) => item.props.type === 'number' && item.props['aria-label'] === 'Takes')
  assert.equal(takes.props.value, 3)
  takes.props.onChange({ target: { value: '4' } })
  assert.equal(patch.data.takes, 4)
  assert.equal(patch.data.enabled, false)
  assert.equal(patch.data.kept, 'sibling')
  const note = elements(tree, 'native-Input').find((item) => item.props.type === 'text' && item.props['aria-label'] === 'Note')
  assert.equal(note.props.value, 'plain')
  const goal = elements(tree, widgets.DataField).find((item) => item.props.name === 'goal')
  assert.ok(goal)
  assert.equal(elements(tree, widgets.DataField).some((item) => item.props.name === 'enabled'), false)
})

test('a typed config field does not replace a builtin editor or write a structural property', () => {
  const { widgets } = loadClient()
  const patches = []
  const node = {
    id: 'card-1',
    type: 'accent-card',
    title: 'Card',
    body: 'keep this body',
    prompt: 'keep this prompt',
    frozen: false,
    paused: true,
    data: { takes: 2, kept: 'sibling', paused: false, type: 'note' },
  }
  const tree = widgets.Inspector({
    t,
    node,
    nodes: [],
    models: [],
    nodeTypes: [{
      id: 'accent-card',
      label: 'Accent card',
      menu: { fields: ['body', 'prompt', 'frozen', 'takes'], actions: ['preview'] },
      configFields: [
        { key: 'body', label: 'Body override', kind: 'boolean' },
        { key: 'prompt', label: 'Prompt override', kind: 'number' },
        { key: 'frozen', label: 'Frozen override', kind: 'boolean' },
        { key: 'paused', label: 'Pause override', kind: 'boolean' },
        { key: 'type', label: 'Type override', kind: 'string' },
        { key: 'takes', label: 'Takes', kind: 'number' },
      ],
    }],
    onChange: (value) => patches.push(value),
  })
  const body = elements(tree, 'textarea').find((item) => item.props['aria-label'] === 'body' && item.props.value === 'keep this body')
  assert.ok(body)
  assert.equal(elements(tree, 'native-Checkbox').some((item) => item.props.label === 'Body override'), false)
  body.props.onChange({ target: { value: 'edited body' } })
  assert.deepEqual(Object.keys(patches.at(-1)), ['body'])
  assert.equal(patches.at(-1).body, 'edited body')
  const prompt = elements(tree, 'textarea').find((item) => item.props['aria-label'] === 'prompt' && item.props.value === 'keep this prompt')
  assert.ok(prompt)
  assert.equal(elements(tree, 'native-Input').some((item) => item.props['aria-label'] === 'Prompt override'), false)
  prompt.props.onChange({ target: { value: 'edited prompt' } })
  assert.deepEqual(Object.keys(patches.at(-1)), ['prompt'])
  assert.equal(patches.at(-1).prompt, 'edited prompt')
  const frozen = elements(tree, 'native-Checkbox').find((item) => item.props.label === 'frozen')
  assert.ok(frozen)
  assert.equal(frozen.props.checked, false)
  assert.equal(elements(tree, 'native-Checkbox').some((item) => item.props.label === 'Frozen override'), false)
  frozen.props.onChange(true)
  assert.deepEqual(Object.keys(patches.at(-1)), ['frozen'])
  assert.equal(patches.at(-1).frozen, true)
  const pauseOverride = elements(tree, 'native-Checkbox').find((item) => item.props.label === 'Pause override')
  assert.ok(pauseOverride)
  assert.equal(pauseOverride.props.checked, false)
  pauseOverride.props.onChange(true)
  assert.deepEqual(Object.keys(patches.at(-1)), ['data'])
  assert.equal(patches.at(-1).data.takes, 2)
  assert.equal(patches.at(-1).data.kept, 'sibling')
  assert.equal(patches.at(-1).data.paused, true)
  assert.equal(patches.at(-1).data.type, 'note')
  const typeOverride = elements(tree, 'native-Input').find((item) => item.props['aria-label'] === 'Type override')
  assert.ok(typeOverride)
  assert.equal(typeOverride.props.value, 'note')
  typeOverride.props.onChange({ target: { value: 'script' } })
  assert.deepEqual(Object.keys(patches.at(-1)), ['data'])
  assert.equal(patches.at(-1).data.takes, 2)
  assert.equal(patches.at(-1).data.kept, 'sibling')
  assert.equal(patches.at(-1).data.paused, false)
  assert.equal(patches.at(-1).data.type, 'script')
  const takes = elements(tree, 'native-Input').find((item) => item.props['aria-label'] === 'Takes')
  assert.equal(takes.props.value, 2)
  takes.props.onChange({ target: { value: '5' } })
  assert.equal(patches.at(-1).data.takes, 5)
  assert.equal(patches.at(-1).data.kept, 'sibling')
  assert.equal(patches.at(-1).data.paused, false)
  assert.equal(patches.at(-1).data.type, 'note')
  for (const patch of patches.slice(3)) {
    for (const key of ['body', 'prompt', 'type', 'paused', 'frozen']) assert.equal(Object.hasOwn(patch, key), false)
  }
})

test('generatingUpstreamMap propagates generating media downstream in one pass and skips feedback edges', () => {
  const { canvas } = loadClient()
  const nodeTypes = [
    { id: 'shot-frame', group: 'media' },
    { id: 'shot-clip', group: 'media' },
  ]
  const project = {
    nodes: [
      { id: 'img', type: 'shot-frame', status: 'generating', lastRequest: { at: 1000 } },
      { id: 'mid', type: 'record', status: 'idle' },
      { id: 'leaf', type: 'shot-clip', status: 'idle' },
      { id: 'loopback', type: 'record', status: 'idle' },
    ],
    edges: [
      { id: 'e1', from: 'img', to: 'mid', role: 'source' },
      { id: 'e2', from: 'mid', to: 'leaf', role: 'source' },
      { id: 'e3', from: 'img', to: 'loopback', role: 'feedback' },
    ],
  }
  const map = canvas.generatingUpstreamMap(project, nodeTypes)
  assert.equal(map.get('mid')?.id, 'img')
  assert.equal(map.get('leaf')?.id, 'img')
  assert.equal(map.get('loopback'), undefined)
  assert.equal(canvas.generatingUpstream(project, 'leaf', nodeTypes)?.id, 'img')
  assert.equal(canvas.generatingUpstream(project, 'loopback', nodeTypes), null)
})

test('client layoutNodes uses tighter spacing for direct agent-to-target pairs than inter-stage links', () => {
  const { canvas } = loadClient()
  const nodes = [
    { id: 'brief', type: 'record', x: 0, y: 0 },
    { id: 'maker', type: 'agent', x: 0, y: 0 },
    { id: 'artifact', type: 'record', x: 0, y: 0 },
  ]
  const edges = [
    { id: 'e1', from: 'brief', to: 'maker', role: 'source' },
    { id: 'e2', from: 'maker', to: 'artifact', role: 'target' },
  ]
  const laid = canvas.layoutNodes(nodes, edges, [])
  const byId = new Map(laid.map((item) => [item.id, item]))
  const stageGap = byId.get('maker').x - byId.get('brief').x
  const pairGap = byId.get('artifact').x - byId.get('maker').x
  assert.ok(byId.get('maker').x > byId.get('brief').x)
  assert.ok(byId.get('artifact').x > byId.get('maker').x)
  assert.ok(pairGap < stageGap, `expected pair gap (${pairGap}) < stage gap (${stageGap})`)
})

test('collectDeclaredImages and PreviewDialog include safe declared screenshots and reject unsafe URLs', () => {
  const { widgets } = loadClient()
  const nodeTypes = [{
    id: 'proof-card',
    card: {
      version: 1,
      layout: 'stack',
      fields: [
        { label: 'Frames', path: ['data', 'frames'], display: 'image' },
        { label: 'Alt', path: ['output', 'shot'], display: 'image' },
      ],
    },
  }]
  const node = {
    id: 'proof-1',
    type: 'proof-card',
    data: { frames: ['/ai-theater/media/frame-1.png', 'javascript:alert(1)', 'data:image/svg+xml,<svg/>', '/ai-theater/media/frame-1.png'] },
    output: { shot: { url: 'https://example.com/frame-2.png' } },
  }
  const found = widgets.collectDeclaredImages(node, nodeTypes)
  assert.deepEqual(Array.from(found, (item) => item.url), ['/ai-theater/media/frame-1.png', 'https://example.com/frame-2.png'])
  const dialog = widgets.PreviewDialog({
    t,
    preview: {
      title: 'Proof',
      media: [...found, { kind: 'image', remoteUrl: 'https://example.com/remote-3.png' }, { kind: 'image', url: 'javascript:bad()' }],
    },
    onClose() {},
  })
  const imgs = elements(dialog, 'img')
  assert.ok(imgs.some((img) => img.props.src === '/ai-theater/media/frame-1.png'))
  assert.ok(imgs.some((img) => img.props.src === 'https://example.com/frame-2.png'))
  assert.ok(imgs.some((img) => img.props.src === 'https://example.com/remote-3.png'))
  assert.equal(imgs.some((img) => String(img.props.src).startsWith('javascript:')), false)
})

test('BlockingAlertDialog renders fatal halt details and wires settings, locate, resume, and dismiss actions', () => {
  const { canvas, widgets } = loadClient()
  const events = []
  const alert = {
    id: 'alert-1',
    code: 'no-key',
    severity: 'fatal',
    nodeId: 'frame-open',
    nodeTitle: '开场帧',
    message: 'no-key',
    action: 'settings',
    pausedCanvas: true,
    at: '2026-11-24T13:52:13.000Z',
  }
  const tree = widgets.BlockingAlertDialog({
    t,
    alert,
    hasSettings: true,
    onOpenSettings: () => events.push('settings'),
    onLocate: (id) => events.push(`locate:${id}`),
    onResume: () => events.push('resume'),
    onDismiss: () => events.push('dismiss'),
  })
  assert.equal(tree.props.open, true)
  const serialized = JSON.stringify(tree)
  assert.match(serialized, /开场帧/)
  assert.match(serialized, /no-key/)
  const buttons = elements(tree.props.footer, 'native-Button')
  assert.equal(buttons.length, 4)
  for (const button of buttons) button.props.onClick()
  assert.deepEqual(events, ['dismiss', 'locate:frame-open', 'resume', 'settings'])
  const merged = canvas.adoptRemoteGraph(
    { id: 'p1', nodes: [], edges: [], blockingAlert: null },
    { id: 'p1', nodes: [], edges: [], blockingAlert: alert },
  )
  assert.equal(merged.blockingAlert.id, 'alert-1')
})

test('declaredCard renders progress, table, kv, and markdown display primitives safely', () => {
  const { widgets } = loadClient()
  const nodeTypes = [{
    id: 'qa-scorecard',
    card: {
      version: 1,
      layout: 'grid',
      fields: [
        { label: 'Score', path: ['data', 'score'], display: 'progress' },
        { label: 'Checks', path: ['data', 'rows'], display: 'table' },
        { label: 'Meta', path: ['data', 'meta'], display: 'kv' },
        { label: 'Notes', path: ['data', 'notes'], display: 'markdown' },
      ],
    },
  }]
  const node = {
    id: 'qa-1',
    type: 'qa-scorecard',
    data: {
      score: 84,
      rows: [{ metric: 'Motion', score: 90 }, { metric: 'Type', score: 78 }],
      meta: { fps: 60, duration: '15s' },
      notes: '**Sharp** kinetic opening\n- Clean pacing',
    },
  }
  const tree = widgets.declaredCard(node, nodeTypes)
  assert.ok(tree)
  assert.equal(elements(tree, 'table').length, 1)
  assert.equal(elements(tree, 'th').length, 2)
  assert.equal(elements(tree, 'td').length, 4)
  const bar = elements(tree, 'div').find((el) => el.props.role === 'progressbar')
  assert.equal(bar.props['aria-valuenow'], 84)
  const serialized = JSON.stringify(tree)
  assert.match(serialized, /84%/)
  assert.match(serialized, /15s/)
  assert.match(serialized, /Sharp/)
})

test('server layoutGraph and client layoutNodes produce identical coordinates and layoutFolderMembers rearranges folder members cleanly', async () => {
  const { layoutGraph } = await import('../src/canvas/layout.js')
  const { canvas } = loadClient()
  const nodes = [
    { id: 'skill-1', type: 'skill', title: 'theater-canvas', x: 999, y: 777 },
    { id: 'lead-1', type: 'lead', title: '主智能体', x: 50, y: 800 },
    { id: 'task-1', type: 'record', title: '任务输入', x: 400, y: 10 },
    { id: 'folder-a', type: 'folder', title: '阶段组', collapsed: true, x: 10, y: 900 },
    { id: 'agent-1', type: 'agent', title: 'A', folderId: 'folder-a', x: 900, y: 50 },
    { id: 'out-1', type: 'record', title: '产物A', folderId: 'folder-a', x: 20, y: 500 },
    { id: 'agent-2', type: 'agent', title: 'B', folderId: 'folder-a', x: 1200, y: 900 },
    { id: 'out-2', type: 'record', title: '产物B', folderId: 'folder-a', x: 30, y: 30 },
  ]
  const edges = [
    { id: 'e0', from: 'skill-1', to: 'lead-1', role: 'skill' },
    { id: 'e1', from: 'lead-1', to: 'task-1', role: 'source' },
    { id: 'e2', from: 'task-1', to: 'agent-1', role: 'source' },
    { id: 'e3', from: 'task-1', to: 'agent-2', role: 'source' },
    { id: 'e4', from: 'agent-1', to: 'out-1', role: 'target' },
    { id: 'e5', from: 'agent-2', to: 'out-2', role: 'target' },
  ]
  const serverLaid = layoutGraph(nodes, edges, [])
  const clientLaid = canvas.layoutNodes(nodes, edges, [])
  assert.deepEqual(
    clientLaid.map(({ id, x, y }) => ({ id, x, y })),
    serverLaid.map(({ id, x, y }) => ({ id, x, y })),
  )
  const arrangedFolder = canvas.layoutFolderMembers(clientLaid, edges, 'folder-a', [])
  const byId = new Map(arrangedFolder.map((item) => [item.id, item]))
  assert.equal(byId.get('folder-a').collapsed, false)
  assert.equal(byId.get('lead-1').x, clientLaid.find((item) => item.id === 'lead-1').x)
  assert.ok(byId.get('out-1').x > byId.get('agent-1').x)
  assert.ok(byId.get('agent-1').y > byId.get('folder-a').y)
})

test('routeEdge keeps smoothstep and bezier modes consistent and routes inter-band and feedback lanes cleanly', () => {
  const { canvas } = loadClient()
  const unrelatedCornerBox = { id: 'corner', x: 290, y: 340, width: 280, height: 220 }
  const ortho = canvas.routeEdge({ x: 280, y: 100 }, { x: 640, y: 120 }, [unrelatedCornerBox], { fromId: 'a', toId: 'b', mode: 'smoothstep' })
  assert.equal(ortho.isDetour, false)
  assert.match(ortho.d, / Q /)
  assert.doesNotMatch(ortho.d, / C /)

  const curved = canvas.routeEdge({ x: 280, y: 100 }, { x: 640, y: 120 }, [unrelatedCornerBox], { fromId: 'a', toId: 'b', mode: 'bezier' })
  assert.equal(curved.isDetour, false)
  assert.match(curved.d, / C /)
  assert.doesNotMatch(curved.d, / Q /)

  const middleBox = { id: 'mid', x: 400, y: 80, width: 280, height: 220 }
  const bus = canvas.routeEdge({ x: 280, y: 100 }, { x: 760, y: 380 }, [middleBox], { fromId: 'a', toId: 'b', mode: 'smoothstep' })
  assert.equal(bus.isDetour, false)
  assert.ok(bus.midX > 280 && bus.midX < 760)

  const bandObstacles = [
    { id: 'b1a', x: 80, y: 80, width: 280, height: 180 },
    { id: 'b1b', x: 480, y: 80, width: 280, height: 180 },
    { id: 'b2a', x: 80, y: 420, width: 280, height: 180 },
    { id: 'b2b', x: 480, y: 420, width: 280, height: 180 },
  ]
  const crossBand = canvas.routeEdge(
    { x: 760, y: 170 },
    { x: 80, y: 510 },
    bandObstacles,
    { fromId: 'b1b', toId: 'b2a', fromBox: bandObstacles[1], toBox: bandObstacles[2], mode: 'smoothstep' },
  )
  assert.ok(crossBand.midY > 260 && crossBand.midY < 420, `expected inter-band highway lane in (260, 420), got ${crossBand.midY}`)

  const feedback = canvas.routeEdge(
    { x: 900, y: 100 },
    { x: 100, y: 100 },
    [],
    { fromId: 'end', toId: 'start', role: 'feedback', fromBox: { x: 620, y: 80, width: 280, height: 252 }, toBox: { x: 100, y: 80, width: 280, height: 252 } },
  )
  assert.ok(feedback.midY < 80, `expected shorter top feedback lane (<80), got ${feedback.midY}`)
})

test('declaredCard truncates long fields and NodeCard renders lead skill chips and folder arrange action', () => {
  const { widgets } = loadClient()
  const nodeTypes = [{
    id: 'dense-card',
    card: {
      version: 1,
      layout: 'stack',
      fields: [
        { label: 'Summary', path: ['data', 'summary'], display: 'text' },
        { label: 'Items', path: ['data', 'items'], display: 'list' },
        { label: 'Rows', path: ['data', 'rows'], display: 'table' },
        { label: 'Meta', path: ['data', 'meta'], display: 'kv' },
      ],
    },
  }]
  const node = {
    id: 'dense-1',
    type: 'dense-card',
    data: {
      summary: 'x'.repeat(600),
      items: ['a', 'b', 'c', 'd', 'e', 'f'],
      rows: [{ k: '1' }, { k: '2' }, { k: '3' }, { k: '4' }, { k: '5' }, { k: '6' }],
      meta: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 },
    },
  }
  const card = widgets.declaredCard(node, nodeTypes)
  assert.equal(elements(card, 'li').length, 4)
  assert.equal(elements(card, 'tr').length, 5)
  const serialized = JSON.stringify(card)
  assert.match(serialized, /\+2/)
  assert.match(serialized, /…/)

  const renderCard = typeof widgets.NodeCard === 'function' ? widgets.NodeCard : widgets.NodeCard.type
  const leadTree = renderCard({
    node: { id: 'lead-1', type: 'lead', title: '主智能体', x: 0, y: 0 },
    t,
    selected: false,
    count: 0,
    leadSkills: ['theater-canvas', 'workflow-builder'],
  })
  const leadJson = JSON.stringify(leadTree)
  assert.match(leadJson, /theater-canvas/)
  assert.match(leadJson, /workflow-builder/)

  let arrangedId = ''
  const folderTree = renderCard({
    node: { id: 'folder-1', type: 'folder', title: '归档', collapsed: false, x: 0, y: 0 },
    t,
    selected: false,
    count: 3,
    onArrangeFolder: (id) => { arrangedId = id },
  })
  const arrangeBtn = elements(folderTree, 'native-Button').find((btn) => btn.props.className === 'ait-folder-arrange')
  assert.ok(arrangeBtn)
  arrangeBtn.props.onClick({ stopPropagation() {} })
  assert.equal(arrangedId, 'folder-1')
})

test('iOS cubic-bezier camera math stays monotonic, centers straight in world space, and respects dead-zone bounds', () => {
  const { canvas } = loadClient()
  assert.deepEqual(Array.from(canvas.IOS_BEZIER), [0.32, 0.72, 0, 1])
  assert.equal(canvas.iosEase(0), 0)
  assert.equal(canvas.iosEase(1), 1)
  assert.equal(canvas.iosEase(-0.5), 0)
  assert.equal(canvas.iosEase(1.5), 1)
  let prev = 0
  for (let i = 1; i <= 20; i += 1) {
    const val = canvas.iosEase(i / 20)
    assert.ok(val >= prev, `expected monotonic easing at step ${i}: ${val} >= ${prev}`)
    prev = val
  }
  assert.ok(canvas.iosEase(0.25) > 0.5)
  assert.ok(canvas.iosEase(0.5) > 0.8)

  const rect = { width: 1200, height: 800 }
  const fromView = { x: 200, y: 120, zoom: 0.5 }
  const toView = { x: -400, y: -180, zoom: 1.0 }
  assert.deepEqual({ ...canvas.interpolateCameraView(fromView, toView, 0, rect) }, fromView)
  assert.deepEqual({ ...canvas.interpolateCameraView(fromView, toView, 1, rect) }, toView)
  const mid = canvas.interpolateCameraView(fromView, toView, 0.5, rect)
  const wx0 = (rect.width / 2 - fromView.x) / fromView.zoom
  const wy0 = (rect.height / 2 - fromView.y) / fromView.zoom
  const wx1 = (rect.width / 2 - toView.x) / toView.zoom
  const wy1 = (rect.height / 2 - toView.y) / toView.zoom
  const wxMid = (rect.width / 2 - mid.x) / mid.zoom
  const wyMid = (rect.height / 2 - mid.y) / mid.zoom
  assert.ok(Math.abs(wxMid - (wx0 + wx1) / 2) < 1e-6)
  assert.ok(Math.abs(wyMid - (wy0 + wy1) / 2) < 1e-6)
  assert.ok(Math.abs(mid.zoom - Math.sqrt(fromView.zoom * toView.zoom)) < 1e-6)

  const dur = canvas.cameraDurationMs(fromView, toView, rect)
  assert.ok(dur >= 460 && dur <= 680)

  const framed = canvas.focusViewport({ minX: 400, minY: 100, maxX: 1050, maxY: 360 }, rect)
  assert.ok(framed.zoom >= 0.34 && framed.zoom <= 1.08)
  const centeredWorldX = (rect.width / 2 - framed.x) / framed.zoom
  const centeredWorldY = (rect.height / 2 - framed.y) / framed.zoom
  assert.ok(Math.abs(centeredWorldX - 725) < 1)
  assert.ok(Math.abs(centeredWorldY - 230) < 1)

  const withInspector = canvas.focusViewport({ minX: 400, minY: 100, maxX: 1050, maxY: 360 }, rect, { insetRight: 384 })
  const usableCenterX = ((rect.width - 384) / 2 - withInspector.x) / withInspector.zoom
  assert.ok(Math.abs(usableCenterX - 725) < 1)

  assert.equal(canvas.viewportNeedsMove(framed, { ...framed, x: framed.x + 5, y: framed.y - 4 }, rect), false)
  assert.equal(canvas.viewportNeedsMove(framed, { ...framed, x: framed.x + 48 }, rect), true)
  assert.equal(canvas.viewportNeedsMove(framed, { ...framed, zoom: framed.zoom * 1.12 }, rect), true)
})

test('computeActiveFocus and selectFocusRenderSets isolate active executing wires, split workers, direct media, and render culling', () => {
  const { canvas, widgets } = loadClient()
  const baseNodes = [
    { id: 'lead-1', type: 'lead', x: 80, y: 80, status: 'idle' },
    { id: 'skill-1', type: 'skill', x: 80, y: 300, status: 'idle' },
    { id: 'brief-1', type: 'record', x: 420, y: 80, status: 'done' },
    { id: 'agent-1', type: 'agent', x: 760, y: 80, status: 'idle' },
    { id: 'script-1', type: 'record', x: 1120, y: 80, status: 'idle' },
    { id: 'agent-2', type: 'agent', x: 1480, y: 80, status: 'idle' },
    { id: 'shot-1', type: 'image', x: 1840, y: 80, status: 'idle' },
    { id: 'shot-2', type: 'image', x: 1840, y: 360, status: 'idle' },
  ]
  const baseEdges = [
    { id: 'e-skill', from: 'skill-1', to: 'agent-1', role: 'skill' },
    { id: 'e-lead', from: 'lead-1', to: 'brief-1', role: 'source' },
    { id: 'e-in1', from: 'brief-1', to: 'agent-1', role: 'source' },
    { id: 'e-t1', from: 'agent-1', to: 'script-1', role: 'target' },
    { id: 'e-in2', from: 'script-1', to: 'agent-2', role: 'source' },
    { id: 'e-t2a', from: 'agent-2', to: 'shot-1', role: 'target' },
    { id: 'e-t2b', from: 'agent-2', to: 'shot-2', role: 'target' },
  ]

  const idleFocus = canvas.computeActiveFocus({ nodes: baseNodes, edges: baseEdges })
  assert.equal(idleFocus.activeNodeCount, 0)
  assert.equal(idleFocus.activeEdgeCount, 0)
  assert.equal(idleFocus.signature, '')
  assert.equal(idleFocus.bounds, null)

  const stage1Nodes = baseNodes.map((n) => n.id === 'agent-1' ? { ...n, status: 'generating' } : n)
  const stage1 = canvas.computeActiveFocus({ nodes: stage1Nodes, edges: baseEdges })
  assert.deepEqual([...stage1.activeNodeIds].sort(), ['agent-1', 'script-1'])
  assert.deepEqual([...stage1.activeEdgeIds], ['e-t1'])
  assert.deepEqual([...stage1.contextNodeIds].sort(), ['agent-2', 'brief-1'])
  assert.deepEqual([...stage1.contextEdgeIds].sort(), ['e-in1', 'e-in2'])
  assert.equal(stage1.contextNodeIds.has('skill-1'), false)
  assert.equal(stage1.contextNodeIds.has('lead-1'), false)
  assert.ok(stage1.bounds && stage1.bounds.minX === 760 && stage1.bounds.maxX >= 1400)
  assert.ok(stage1.contextBounds && stage1.contextBounds.minX === 420 && stage1.contextBounds.maxX >= 1760)

  const farNodes = stage1Nodes.map((n) => n.id === 'brief-1' ? { ...n, x: -2400 } : n)
  const farStage1 = canvas.computeActiveFocus({ nodes: farNodes, edges: baseEdges })
  assert.equal(farStage1.contextNodeIds.has('brief-1'), true)
  assert.equal(farStage1.contextBounds.minX, 760)

  const culled = canvas.selectFocusRenderSets(stage1Nodes, baseEdges, stage1, { focusActive: true })
  assert.deepEqual(culled.nodes.map((n) => n.id).sort(), ['agent-1', 'agent-2', 'brief-1', 'script-1'])
  assert.deepEqual(culled.edges.map((e) => e.id).sort(), ['e-in1', 'e-in2', 'e-t1'])
  assert.equal(culled.culledNodes, 4)
  assert.equal(culled.culledEdges, 4)

  const strictCulled = canvas.selectFocusRenderSets(stage1Nodes, baseEdges, stage1, { focusActive: true, includeContext: false })
  assert.deepEqual(strictCulled.nodes.map((n) => n.id).sort(), ['agent-1', 'script-1'])
  assert.deepEqual(strictCulled.edges.map((e) => e.id), ['e-t1'])
  assert.equal(strictCulled.culledNodes, 6)
  assert.equal(strictCulled.culledEdges, 6)

  const transitioning = canvas.selectFocusRenderSets(stage1Nodes, baseEdges, stage1, {
    focusActive: true,
    transitionNodeIds: new Set(['lead-1']),
    transitionEdgeIds: new Set(['e-lead']),
  })
  assert.deepEqual(transitioning.nodes.map((n) => n.id).sort(), ['agent-1', 'agent-2', 'brief-1', 'lead-1', 'script-1'])
  assert.deepEqual(transitioning.edges.map((e) => e.id).sort(), ['e-in1', 'e-in2', 'e-lead', 'e-t1'])

  const splitNodes = [
    ...baseNodes,
    { id: 'worker-1', type: 'agent', templateId: 'agent-2', x: 1480, y: 80, status: 'generating' },
    { id: 'worker-2', type: 'agent', templateId: 'agent-2', x: 1480, y: 80, status: 'done' },
  ]
  const splitEdges = [
    ...baseEdges,
    { id: 'e-w1', from: 'worker-1', to: 'shot-1', role: 'target' },
    { id: 'e-w2', from: 'worker-2', to: 'shot-2', role: 'target' },
  ]
  const splitFocus = canvas.computeActiveFocus({ nodes: splitNodes, edges: splitEdges })
  assert.deepEqual([...splitFocus.activeNodeIds].sort(), ['agent-2', 'shot-1'])
  assert.equal(splitFocus.activeNodeIds.has('shot-2'), false)
  assert.equal(splitFocus.contextNodeIds.has('shot-2'), false)
  assert.equal(splitFocus.contextNodeIds.has('script-1'), true)
  assert.equal(splitFocus.contextEdgeIds.has('e-in2'), true)
  assert.equal(splitFocus.activeEdgeIds.has('e-t2a'), true)
  assert.equal(splitFocus.activeEdgeIds.has('e-w1'), true)
  assert.equal(splitFocus.activeEdgeIds.has('e-t2b'), false)
  assert.equal(splitFocus.activeEdgeIds.has('e-w2'), false)

  const mediaNodes = [
    { id: 'script-m', type: 'record', x: 100, y: 80, status: 'done' },
    { id: 'fmt-m', type: 'format', x: 100, y: 320, status: 'idle' },
    { id: 'skill-m', type: 'skill', x: 100, y: 540, status: 'idle' },
    { id: 'img-m', type: 'image', x: 520, y: 80, status: 'generating' },
  ]
  const mediaEdges = [
    { id: 'em-src', from: 'script-m', to: 'img-m', role: 'source' },
    { id: 'em-fmt', from: 'fmt-m', to: 'img-m', role: 'format' },
    { id: 'em-skl', from: 'skill-m', to: 'img-m', role: 'skill' },
  ]
  const mediaFocus = canvas.computeActiveFocus({ nodes: mediaNodes, edges: mediaEdges })
  assert.deepEqual([...mediaFocus.activeNodeIds].sort(), ['fmt-m', 'img-m', 'script-m'])
  assert.deepEqual([...mediaFocus.activeEdgeIds].sort(), ['em-fmt', 'em-src'])

  const renderCard = typeof widgets.NodeCard === 'function' ? widgets.NodeCard : widgets.NodeCard.type
  const focusedCard = renderCard({ node: stage1Nodes[3], t, selected: false, count: 0, focusState: 'active' })
  assert.match(focusedCard.props.className, /\bis-focus-target\b/)
  const contextCard = renderCard({ node: stage1Nodes[2], t, selected: false, count: 0, focusState: 'context' })
  assert.match(contextCard.props.className, /\bis-focus-context\b/)
  const fadingCard = renderCard({ node: stage1Nodes[0], t, selected: false, count: 0, dimmed: true, focusState: 'fading' })
  assert.match(fadingCard.props.className, /\bis-focus-fading\b/)

  const minimap = widgets.Overview({
    canvasRef: { current: null },
    nodes: stage1Nodes,
    edges: baseEdges,
    focusNodeIds: stage1.activeNodeIds,
    focusEdgeIds: stage1.activeEdgeIds,
    contextNodeIds: stage1.contextNodeIds,
    contextEdgeIds: stage1.contextEdgeIds,
    view: { x: 0, y: 0, zoom: 1 },
    tick: 1,
    label: 'overview',
    t,
  })
  const rects = elements(minimap, 'rect')
  const activeRect = rects.find((r) => r.props.opacity === 1)
  const contextRect = rects.find((r) => r.props.opacity === 0.65)
  const dimmedRect = rects.find((r) => r.props.opacity === 0.25)
  assert.ok(activeRect)
  assert.ok(contextRect)
  assert.ok(dimmedRect)
  const mapLines = elements(minimap, 'line')
  assert.ok(mapLines.some((line) => line.props.strokeOpacity === 0.56))

  const parallelNodes = baseNodes.map((n) => (n.id === 'agent-1' || n.id === 'agent-2') ? { ...n, status: 'generating' } : n)
  const parallelFocus = canvas.computeActiveFocus({ nodes: parallelNodes, edges: baseEdges })
  assert.deepEqual([...parallelFocus.activeNodeIds].sort(), ['agent-1', 'agent-2', 'script-1', 'shot-1', 'shot-2'])
  assert.deepEqual([...parallelFocus.activeEdgeIds].sort(), ['e-t1', 'e-t2a', 'e-t2b'])
  assert.notEqual(parallelFocus.signature, stage1.signature)
})

test('client.page.js defaults agent focus mode to enabled and isolates active execution rendering', () => {
  const parts = {}
  const states = []
  let cursor = 0
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment',
    useState: (initial) => {
      const idx = cursor++
      if (!(idx in states)) states[idx] = typeof initial === 'function' ? initial() : initial
      return [states[idx], (next) => { states[idx] = typeof next === 'function' ? next(states[idx]) : next }]
    },
    useRef: (value) => {
      const idx = cursor++
      if (!(idx in states)) states[idx] = { current: value }
      return states[idx]
    },
    useEffect() {},
    useLayoutEffect() {},
  }
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const store = new Map()
  const sandbox = vm.createContext({
    crypto: { randomUUID },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
    __aiTheaterParts: parts,
    window: {
      __ModuleLoader__: {
        load: ({ factory, chunk }) => {
          const name = chunk.split('.')[1]
          parts[name] = factory((id) => id === 'react' ? React : id === 'react-dom' ? {} : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
        },
      },
    },
  })
  for (const chunk of ['assets', 'canvas', 'ui', 'widgets', 'workflow', 'page']) {
    vm.runInContext(readFileSync(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8'), sandbox)
  }
  const pageProps = {
    sessionId: 'sess-1',
    t,
    useSessions: (selector) => selector({ sessions: [{ id: 'sess-1' }], activeSessionId: 'sess-1' }),
    onChat() {},
  }
  const outer = parts.page.TheaterPage(pageProps)
  const CanvasPage = outer.type
  cursor = 0
  CanvasPage(outer.props)
  const bootIdx = states.findIndex((val) => val === 'loading')
  assert.ok(bootIdx >= 0)
  states[bootIdx] = 'ready'
  const projIdx = states.findIndex((val, i) => i > bootIdx && val === null)
  states[projIdx] = { nodeTypes: [], projects: [] }
  states[projIdx + 1] = {
    id: 'p-focus',
    title: 'Focus Test',
    nodes: [
      { id: 'lead-1', type: 'lead', x: 80, y: 80, status: 'idle' },
      { id: 'brief-1', type: 'record', x: 400, y: 80, status: 'done' },
      { id: 'agent-1', type: 'agent', x: 760, y: 80, status: 'generating' },
      { id: 'script-1', type: 'record', x: 1120, y: 80, status: 'idle' },
      { id: 'idle-2', type: 'record', x: 1480, y: 80, status: 'idle' },
    ],
    edges: [
      { id: 'e-lb', from: 'lead-1', to: 'brief-1', role: 'source' },
      { id: 'e-ba', from: 'brief-1', to: 'agent-1', role: 'source' },
      { id: 'e-as', from: 'agent-1', to: 'script-1', role: 'target' },
      { id: 'e-si', from: 'script-1', to: 'idle-2', role: 'source' },
    ],
  }
  cursor = 0
  const tree = CanvasPage(outer.props)
  const focusBtn = elements(tree, 'native-Button').find((btn) => btn.props['data-focus-agent'])
  assert.ok(focusBtn)
  assert.equal(focusBtn.props['data-focus-agent'], 'on')
  assert.equal(focusBtn.props['aria-pressed'], true)

  const cards = elements(tree, parts.widgets.NodeCard)
  assert.deepEqual(cards.map((card) => card.props.node.id).sort(), ['agent-1', 'brief-1', 'idle-2', 'script-1'])
  const focusStates = Object.fromEntries(cards.map((card) => [card.props.node.id, card.props.focusState]))
  assert.deepEqual(focusStates, {
    'brief-1': 'context',
    'agent-1': 'active',
    'script-1': 'active',
    'idle-2': 'context',
  })
  assert.ok(cards.every((card) => card.props.dimmed === false))

  const wirePaths = elements(tree, 'path').filter((p) => String(p.props.className || '').includes('ait-wire-path'))
  assert.deepEqual(wirePaths.map((p) => p.props['data-edge']).sort(), ['e-as', 'e-ba', 'e-si'])
  const wireByEdge = Object.fromEntries(wirePaths.map((p) => [p.props['data-edge'], p.props.className]))
  assert.match(wireByEdge['e-as'], /\bis-active\b/)
  assert.match(wireByEdge['e-ba'], /\bis-focus-context\b/)
  assert.match(wireByEdge['e-si'], /\bis-focus-context\b/)
})

test('Round 5b frontend fixes: agent card suppresses stale error while streaming, renders live tool heartbeat, and stabilizes focus/minimap CSS', () => {
  const { widgets } = loadClient()
  const renderCard = typeof widgets.NodeCard === 'function' ? widgets.NodeCard : widgets.NodeCard.type
  const retryingNode = {
    id: 'builder-1',
    type: 'agent',
    title: 'Builder',
    status: 'generating',
    prompt: 'Build the interactive page',
    x: 0,
    y: 0,
    runs: [{ status: 'error', messages: [{ role: 'assistant', text: 'Previous failed run error trace' }] }],
  }
  const liveCard = renderCard({
    t,
    node: retryingNode,
    activity: { streaming: true, text: '', tool: 'run_skill_script', steps: 4, sessionId: 'sess-live' },
  })
  const toolSpan = elements(liveCard, 'span').find((item) => item.props.className === 'ait-conversation-tool')
  assert.ok(toolSpan)
  assert.equal(toolSpan.children[0], 'run_skill_script · step 4')
  const convoText = elements(liveCard, 'p').find((item) => item.props.className === 'ait-conversation-text')
  assert.ok(convoText)
  assert.equal(convoText.children[0], 'Build the interactive page')
  assert.equal(convoText.props['data-streaming'], true)

  const idleCard = renderCard({
    t,
    node: { ...retryingNode, status: 'done' },
    activity: { streaming: false, text: '', tool: 'run_skill_script', steps: 4 },
  })
  assert.equal(elements(idleCard, 'span').some((item) => item.props.className === 'ait-conversation-tool'), false)

  const assetsSource = readFileSync(new URL('../src/client/client.assets.js', import.meta.url), 'utf8')
  assert.match(assetsSource, /\.ait-map\s*\{[^}]*transform:\s*translateZ\(0\)/)
  assert.match(assetsSource, /\.ait-overview\s*\{[^}]*transform:\s*translateZ\(0\)/)
  assert.match(assetsSource, /\.ait-conversation-activity\s*\{/)
  assert.match(assetsSource, /\.ait-node\.is-focus-context:not\(\.selected\)/)
  assert.match(assetsSource, /\.ait-wires\.has-focus \.ait-wire-path\.is-focus-context/)
})

test('Round 6 frontend fixes: skipped neighbors stay rendered without expanding focus camera, wide fan-out preserves legible zoom, and rAF stall falls back cleanly', () => {
  const { canvas } = loadClient()
  const rect = { width: 820, height: 700 }
  const nodes = [
    { id: 'route', type: 'record', x: 640, y: 1200, status: 'done' },
    { id: 'skip-top', type: 'record', x: 640, y: 200, status: 'skipped' },
    { id: 'skip-bot', type: 'record', x: 640, y: 2200, status: 'skipped' },
    { id: 'builder', type: 'agent', x: 1000, y: 1200, status: 'generating' },
    { id: 'build', type: 'record', x: 1360, y: 1200, status: 'idle' },
  ]
  const edges = [
    { id: 'e-route', from: 'route', to: 'builder', role: 'source' },
    { id: 'e-st', from: 'skip-top', to: 'builder', role: 'source' },
    { id: 'e-sb', from: 'skip-bot', to: 'builder', role: 'source' },
    { id: 'e-out', from: 'builder', to: 'build', role: 'target' },
  ]
  const focus = canvas.computeActiveFocus({ nodes, edges })
  assert.equal(focus.contextNodeIds.has('skip-top'), true)
  assert.equal(focus.contextNodeIds.has('skip-bot'), true)
  assert.equal(focus.contextNodeIds.has('route'), true)
  assert.equal(focus.contextBounds.minY, 1200)
  assert.ok(focus.contextBounds.maxY <= 1520, `skipped neighbors expanded contextBounds: ${JSON.stringify(focus.contextBounds)}`)

  const compactHubFocus = {
    bounds: { minX: 1000, minY: 1200, maxX: 1640, maxY: 1480 },
    contextBounds: { minX: 640, minY: 1200, maxX: 1640, maxY: 1480 },
  }
  const compactView = canvas.selectFocusViewport(compactHubFocus, rect)
  assert.ok(compactView.zoom >= 0.42, `expected readable zoom with nearby non-skipped neighbor, got ${compactView.zoom}`)
  const wideFanoutFocus = {
    bounds: { minX: 1000, minY: 1200, maxX: 1640, maxY: 1480 },
    contextBounds: { minX: 200, minY: 0, maxX: 2800, maxY: 2600 },
  }
  const fallbackView = canvas.selectFocusViewport(wideFanoutFocus, rect)
  const coreOnlyView = canvas.focusViewport(wideFanoutFocus.bounds, rect)
  assert.equal(fallbackView.zoom, coreOnlyView.zoom)
  assert.ok(fallbackView.zoom >= 0.42)

  const pageSource = readFileSync(new URL('../src/client/client.page.js', import.meta.url), 'utf8')
  assert.match(pageSource, /cameraFallbackTimerRef/)
  assert.match(pageSource, /document\.hidden === true/)
  assert.match(pageSource, /selectFocusViewport\(activeFocus/)
})

test('Round 7 frontend fixes: wide active core keeps tighter zoom below legibleFloor and initial focusLead preserves auto-focus', () => {
  const { canvas } = loadClient()
  const narrowRect = { width: 580, height: 700 }
  const wideCoreFocus = {
    bounds: { minX: 2784, minY: 1200, maxX: 4172, maxY: 1452 },
    contextBounds: { minX: 1200, minY: 200, maxX: 4800, maxY: 2600 },
  }
  const coreOnly = canvas.focusViewport(wideCoreFocus.bounds, narrowRect)
  const contextOnly = canvas.focusViewport(wideCoreFocus.contextBounds, narrowRect)
  assert.ok(coreOnly.zoom < 0.42 && coreOnly.zoom > contextOnly.zoom)
  const selected = canvas.selectFocusViewport(wideCoreFocus, narrowRect)
  assert.equal(selected.zoom, coreOnly.zoom)

  const pageSource = readFileSync(new URL('../src/client/client.page.js', import.meta.url), 'utf8')
  assert.match(pageSource, /fit\(\{\s*preserveFocus:\s*true,\s*persist:\s*false\s*\}\)/)
  assert.match(pageSource, /if \(!options\?\.preserveFocus\) suspendFocusOnUserCamera\(\)/)
})

test('focusViewport avoids bottom-left minimap obstacles, NodeCard lifts dark accents and deduplicates titles, and CSS prevents card slicing', () => {
  const { canvas, widgets } = loadClient()
  const rect = { width: 1000, height: 700 }
  const minimap = { left: 16, top: 490, right: 248, bottom: 684 }
  for (const bounds of [
    { minX: 0, minY: 0, maxX: 650, maxY: 260 },
    { minX: 0, minY: 0, maxX: 650, maxY: 560 },
  ]) {
    const view = canvas.focusViewport(bounds, rect, { insetTop: 12, insetBottom: 16, avoidRects: [minimap] })
    const box = {
      left: bounds.minX * view.zoom + view.x,
      top: bounds.minY * view.zoom + view.y,
      right: bounds.maxX * view.zoom + view.x,
      bottom: bounds.maxY * view.zoom + view.y,
    }
    const intersects = box.left < minimap.right && box.right > minimap.left && box.top < minimap.bottom && box.bottom > minimap.top
    assert.equal(intersects, false, `focused bounds overlapped minimap: ${JSON.stringify(box)} vs ${JSON.stringify(minimap)}`)
  }

  const darkCard = widgets.NodeCard({
    t,
    node: { id: 'impl', type: 'impl-card', title: '实现', x: 0, y: 0 },
    typeLabel: '实现',
    appearance: { accent: '#2F6F4E', mark: 'IMPL' },
  })
  assert.equal(darkCard.props['data-dark-accent'], '1')
  assert.equal(elements(darkCard, 'span').some((item) => item.props.className === 'ait-kind'), false)
  assert.equal(elements(darkCard, 'span').some((item) => item.props.className === 'ait-node-mark'), true)

  const brightCard = widgets.NodeCard({
    t,
    node: { id: 'route', type: 'route-card', title: '我的路由', x: 0, y: 0 },
    typeLabel: '路由',
    appearance: { accent: '#C4A15A', mark: 'ROUTE' },
  })
  assert.equal(brightCard.props['data-dark-accent'], undefined)
  assert.equal(elements(brightCard, 'span').some((item) => item.props.className === 'ait-kind'), true)

  const convoCard = widgets.NodeCard({
    t,
    node: {
      id: 'builder',
      type: 'agent',
      title: '实现者',
      x: 0,
      y: 0,
      runs: [{ messages: [{ role: 'assistant', text: '根目录的 [report.html](report.html) 已写好，含 **SVG**。' }] }],
    },
  })
  const convoP = elements(convoCard, 'p').find((item) => item.props.className === 'ait-conversation-text')
  assert.ok(convoP)
  assert.equal(convoP.children[0], '根目录的 report.html 已写好，含 SVG。')

  const denseNodes = Array.from({ length: 12 }, (_, index) => ({ id: `n${index}`, type: 'record', x: index * 320, y: 80 }))
  const denseEdges = Array.from({ length: 45 }, (_, index) => ({ id: `e${index}`, from: `n${index % 11}`, to: `n${(index % 11) + 1}`, role: 'source' }))
  const mapTree = widgets.Overview({ canvasRef: { current: null }, nodes: denseNodes, edges: denseEdges, view: { x: 0, y: 0, zoom: 0.5 }, tick: 1, label: 'Overview', t })
  const lines = elements(mapTree, 'line')
  assert.equal(lines.length, 45)
  assert.equal(lines[0].props.strokeOpacity, 0.18)

  const assetsSource = readFileSync(new URL('../src/client/client.assets.js', import.meta.url), 'utf8')
  assert.match(assetsSource, /\.ait-declared-field\s*\{[^}]*flex:\s*0 0 auto/)
  assert.match(assetsSource, /\.ait-conversation-open\s*\{[^}]*flex:\s*0 0 auto/)
  assert.match(assetsSource, /data-dark-accent="1"/)
  assert.match(assetsSource, /--ait-wire-default:\s*#5c687c/)
})

test('Round 3 fixes: focusViewport fits wide parallel spans, computeActiveFocus resists compact shrink, Folder singularizes 1 node, and Open chat uses executionSessionId', () => {
  const { canvas, widgets } = loadClient()
  const rect = { width: 1000, height: 700 }
  const distantBounds = { minX: 0, minY: 0, maxX: 900, maxY: 2900 }
  const distantView = canvas.focusViewport(distantBounds, rect, { insetTop: 56, insetBottom: 16 })
  assert.ok(distantView.zoom < 0.34 && distantView.zoom >= 0.12, `expected zoom < 0.34, got ${distantView.zoom}`)
  const topY = distantBounds.minY * distantView.zoom + distantView.y
  const bottomY = distantBounds.maxY * distantView.zoom + distantView.y
  assert.ok(topY >= 56 && bottomY <= rect.height - 16, `parallel bounds clipped: top=${topY}, bottom=${bottomY}`)

  const focusNodes = [
    { id: 'a1', type: 'agent', x: 100, y: 100, status: 'generating' },
    { id: 'r1', type: 'record', x: 460, y: 100, status: 'idle' },
  ]
  const focusEdges = [{ id: 'e1', from: 'a1', to: 'r1', role: 'target' }]
  const staleMeasured = new Map([['a1', { width: 280, height: 80 }], ['r1', { width: 280, height: 80 }]])
  const focused = canvas.computeActiveFocus({ nodes: focusNodes, edges: focusEdges }, { measuredSizes: staleMeasured })
  assert.ok(focused.bounds.maxY - focused.bounds.minY >= 252, `compact height shrank bounds: ${JSON.stringify(focused.bounds)}`)

  const singleFolder = widgets.NodeCard({ t, node: { id: 'f1', type: 'folder', title: 'Group', x: 0, y: 0 }, count: 1 })
  const countEl = elements(singleFolder, 'span').find((item) => item.props.className === 'ait-folder-count')
  assert.equal(countEl.children[0], '1 node')
  const multiFolder = widgets.NodeCard({ t, node: { id: 'f2', type: 'folder', title: 'Group', x: 0, y: 0 }, count: 3 })
  const multiEl = elements(multiFolder, 'span').find((item) => item.props.className === 'ait-folder-count')
  assert.equal(multiEl.children[0], '3 fileCount')

  const pageSource = readFileSync(new URL('../src/client/client.page.js', import.meta.url), 'utf8')
  assert.match(pageSource, /executionSessionId\s*\|\|\s*stableHandlersRef\.current\.sessionId/)
  assert.match(pageSource, /\['lead', 'skill', 'folder', 'team', 'record'\]\.includes\(node\.type\)\s*&&\s*!node\.frozen/)
  assert.match(pageSource, /querySelector\('\.ait-focus-pill'\)/)
})
