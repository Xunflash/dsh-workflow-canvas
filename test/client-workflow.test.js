import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import vm from 'node:vm'
import test from 'node:test'

function loadClient() {
  const parts = {}
  const calls = []
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children }, children }),
    Fragment: 'fragment',
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useRef(value) { return { current: value } },
    useEffect() {},
  }
  const sandbox = vm.createContext({ crypto: { randomUUID }, AbortController, __aiTheaterParts: parts,
    document: { querySelector: () => null },
    fetch: async (url, options) => {
      calls.push({ url, options })
      return { ok: true, json: async () => ({ ok: true, media: { id: 'material-1234567890', kind: 'video' }, project: { id: 'project', nodes: [] } }) }
    },
    window: { __ModuleLoader__: { load: ({ factory, chunk }) => { parts[chunk.split('.')[1]] = factory((id) => id === 'react' ? React : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {}) } } },
  })
  for (const chunk of ['assets', 'canvas', 'ui', 'workflow']) vm.runInContext(readFileSync(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8'), sandbox)
  return { ...parts, calls }
}

function elements(tree, type) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap((item) => elements(item, type))
  return [...(tree.type === type ? [tree] : []), ...elements(tree.children, type), ...elements(tree.props?.footer, type)]
}

const t = (key) => key

test('generic run status uses host-native controls and requests confirmation only when the capability declares it', () => {
  const { workflow, ui } = loadClient()
  let requested
  let accepted
  const tree = workflow.RunStatus({ t, execution: { capabilityId: 'optional-domain', status: 'ready', title: 'Improve pacing', round: 0, maxRounds: 4,
    controls: [{ action: 'start', confirmation: { message: 'workflowStartWarning', scope: ['short-drama'], limits: [{ label: 'video limit', value: 20 }] } }] },
    busy: false, error: '', confirmation: null, acknowledged: false, onAcknowledge() {}, onRequest: (value) => { requested = value }, onControl() {}, onCancel() {}, onClose() {} })
  assert.equal(tree.type, ui.Modal)
  assert.match(JSON.stringify(tree), /Improve pacing/)
  assert.ok(elements(tree, ui.Button).some((button) => button.props.onClick))
  const button = elements(tree, ui.Button).find((item) => item.props.onClick && item.props.variant === 'primary')
  button.props.onClick()
  assert.equal(requested.action, 'start')
  const confirming = workflow.RunStatus({ t, execution: { controls: [] }, busy: false, error: '',
    confirmation: requested, acknowledged: false, onAcknowledge() {}, onRequest() {}, onControl: (action, confirmed) => { accepted = { action, confirmed } }, onCancel() {}, onClose() {} })
  const start = elements(confirming, ui.Button).find((item) => item.props.onClick && item.props.variant === 'primary')
  assert.equal(start.props.disabled, true)
  assert.equal(accepted, undefined)
  const acknowledged = workflow.RunStatus({ t, execution: { controls: [] }, busy: false, error: '', confirmation: requested,
    acknowledged: true, onAcknowledge() {}, onRequest() {}, onControl: (action, confirmed) => { accepted = { action, confirmed } }, onCancel() {}, onClose() {} })
  elements(acknowledged, ui.Button).find((item) => item.props.onClick && item.props.variant === 'primary').props.onClick()
  assert.deepEqual(accepted, { action: 'start', confirmed: true })
})

test('execution evidence preserves every case title, full task, scoring issue and screenshot pointer', () => {
  const { workflow } = loadClient()
  const item = { id: 'case-1', title: 'Doorway reunion', brief: 'Two people meet.', task: 'Full dialogue: “I remember.”', error: '', reports: [
    { label: 'candidate', score: 82, passed: true, inspected: true, contextComplete: true, truncated: false,
      issues: [{ timestamp: 3.2, severity: 'major', observation: 'The red envelope disappears.' }], frames: [{ id: 'frame-1', timestamp: 3.2, mediaId: 'media_1234567890' }] },
    { label: 'baseline', score: 60, passed: false, inspected: false, contextComplete: false, truncated: true, frames: [] },
    { label: 'reference', score: 90, passed: true, inspected: true, contextComplete: true, truncated: false, frames: [] },
  ] }
  const tree = workflow.RunEvidence({ t, item })
  assert.match(JSON.stringify(tree), /Doorway reunion/)
  assert.match(JSON.stringify(tree), /Full dialogue/)
  assert.match(JSON.stringify(tree), /red envelope disappears/)
  assert.match(JSON.stringify(tree), /media_1234567890/)
  assert.equal(workflow.evidenceUrl(item.reports[0].frames[0]), '/ai-theater/media/media_1234567890')
})

test('third-party controls retain their labels and arbitrary actions through confirmation', () => {
  const { workflow, ui } = loadClient()
  const control = { action: 'reindex-sources', label: 'Reindex source material', confirmation: { message: 'This rebuilds the index.' } }
  let called
  const tree = workflow.RunStatus({ t, execution: { controls: [] }, confirmation: control, acknowledged: true, busy: false,
    onClose() {}, onCancel() {}, onAcknowledge() {}, onControl: (action, confirmed) => { called = { action, confirmed } } })
  const button = elements(tree, ui.Button).find((item) => item.props.variant === 'primary')
  assert.match(JSON.stringify(button), /Reindex source material/)
  button.props.onClick()
  assert.deepEqual(called, { action: 'reindex-sources', confirmed: true })
})

test('capability control inputs use native fields and submit the exact acknowledged finite values', () => {
  const { workflow, ui } = loadClient()
  const control = { action: 'extend-time', label: 'runExtendTime', inputSchema: { type: 'object', additionalProperties: false,
    required: ['additionalMinutes'], properties: { additionalMinutes: { type: 'number', title: 'runAdditionalMinutes', minimum: 11, maximum: 1000, default: 60 } } },
    confirmation: { message: 'workflowExtendTimeWarning' } }
  let changed, called
  const defaults = workflow.controlDefaults(control)
  const fields = workflow.ControlInputs({ t, control, input: defaults, disabled: false, onChange: (input) => { changed = input } })
  const field = elements(fields, ui.Input)[0]
  assert.equal(field.props.type, 'number')
  assert.equal(field.props.min, 11)
  assert.equal(field.props.value, 60)
  field.props.onChange({ target: { value: '120' } })
  assert.equal(changed.additionalMinutes, 120)
  for (const value of ['', -1, 10, Infinity, '60', 1001]) assert.equal(workflow.validControlInput(control, { additionalMinutes: value }), false)
  assert.equal(workflow.validControlInput(control, { additionalMinutes: 60, maxEvaluations: 9000 }), false)
  const props = { t, execution: { controls: [] }, busy: false, error: '', confirmation: control, controlInput: changed,
    acknowledged: false, onClose() {}, onCancel() {}, onInputChange() {}, onAcknowledge() {}, onControl: (...args) => { called = args } }
  const pending = workflow.RunStatus(props)
  assert.equal(elements(pending, ui.Button).find((button) => button.props.variant === 'primary').props.disabled, true)
  const accepted = workflow.RunStatus({ ...props, acknowledged: true })
  const submit = elements(accepted, ui.Button).find((button) => button.props.variant === 'primary')
  assert.equal(submit.props.disabled, false)
  submit.props.onClick()
  assert.equal(called[0], 'extend-time')
  assert.equal(called[1], true)
  assert.equal(called[2].additionalMinutes, 120)
  const invalid = workflow.RunStatus({ ...props, acknowledged: true, controlInput: { additionalMinutes: 0 } })
  assert.equal(elements(invalid, ui.Button).find((button) => button.props.variant === 'primary').props.disabled, true)
})

test('unstarted cases show pending evidence, not failed evaluation results', () => {
  const { workflow } = loadClient()
  const tree = workflow.RunEvidence({ t, item: { id: 'pending', title: 'Future task', reports: [] } })
  assert.match(JSON.stringify(tree), /runPendingEvidence/)
  assert.doesNotMatch(JSON.stringify(tree), /runUnverified|runIncompleteEvidence/)
})

test('generic canvas material upload sends bytes with project attachment metadata, not JSON media payloads', async () => {
  const { canvas, calls } = loadClient()
  const file = { name: 'reference.mp4', size: 128, type: 'video/mp4' }
  const result = await canvas.uploadMedia(file, undefined, 'project-12345678', 'session-main')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /projectId=project-12345678/)
  assert.match(calls[0].url, /sessionId=session-main/)
  assert.match(calls[0].url, /name=reference.mp4/)
  assert.equal(calls[0].options.headers['content-type'], 'application/octet-stream')
  assert.equal(calls[0].options.body, file)
  assert.equal(result.node, undefined)
  await assert.rejects(canvas.uploadMedia({ size: 81 * 1024 * 1024 }, undefined, 'project-12345678', 'session-main'), /materialUploadSize/)
})

test('page exposes canvas materials and capability-neutral progress, not a domain-specific mode or setup form', () => {
  const page = readFileSync(new URL('../src/client/client.page.js', import.meta.url), 'utf8')
  assert.match(page, /addMaterials/)
  assert.match(page, /RunDialog/)
  assert.doesNotMatch(page, /EvolutionDialog|openEvolution|技能优化|evolutionTitle/)
  const runtime = readFileSync(new URL('../src/workflow/runtime.js', import.meta.url), 'utf8')
  assert.match(runtime, /registerWorkflowCapability|workflowControl/)
  assert.match(runtime, /workflowControl/)
  assert.match(runtime, /controls: project\.templateDraft/)
})
