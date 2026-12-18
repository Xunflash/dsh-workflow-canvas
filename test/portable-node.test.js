import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { getNodeType, listNodeTypes, resolveNodeType } from '../src/node-types.js'
import { declarativeExecutionHash, executeDeclarativeBehavior, normalizeDeclarativeSpec, validateDeclarativeConfig } from '../src/canvas/declarative-node.js'
import { applyOrchestrationNodeTypes, validateOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'
import { readOrchestration } from '../src/workflow/orchestration.js'

const template = JSON.parse(readFileSync(new URL('../templates/portable-text.orchestration.json', import.meta.url), 'utf8'))

function declaration(id = 'portable-unit') {
  return { ...structuredClone(template.nodeTypes[0]), id }
}

function input(definition) {
  const data = normalizeDeclarativeSpec(definition).value.defaultData
  const node = { id: 'target', type: definition.id, data }
  const project = {
    nodeTypes: [definition],
    nodes: [{ id: 'second', body: '[draft] Second', status: 'done' }, node, { id: 'first', body: '[draft] First', status: 'done' }],
    edges: [{ from: 'first', to: 'target', role: 'source' }, { from: 'second', to: 'target', role: 'source' }],
  }
  const context = { manifest: { sources: [{ id: 'first' }, { id: 'second' }] } }
  return { node, project, context, signal: new AbortController().signal }
}

test('portable normalization preserves nested siblings, falsy values, lists and schema defaults without mutation', () => {
  const def = declaration()
  const original = structuredClone(def)
  const partial = { format: { heading: '', approved: false, edition: 0, sibling: { keep: 1 } }, tags: [], unrelated: 'kept' }
  const copy = structuredClone(partial)
  const checked = validateDeclarativeConfig(def, partial, { applyDefaults: true })
  assert.equal(checked.ok, true, JSON.stringify(checked))
  assert.deepEqual(checked.value, { ...partial, format: { ...partial.format, audience: 'internal' } })
  assert.deepEqual(partial, copy)
  assert.deepEqual(def, original)
  checked.value.format.sibling.keep = 2
  assert.equal(partial.format.sibling.keep, 1)
  assert.deepEqual(validateDeclarativeConfig(def, {}, { applyDefaults: false }), { ok: true, value: {} })
  assert.deepEqual(validateDeclarativeConfig(def, undefined, { applyDefaults: true }).value, def.defaults.data)
})

test('structured schemas and config values enforce bounded types and constraints', () => {
  for (const data of [
    { format: { audience: 'unlisted' } }, { format: { approved: 1 } },
    { format: { edition: -1 } }, { format: { edition: Infinity } },
    { format: { heading: 'a'.repeat(121) } }, { format: [] },
    { tags: ['a'.repeat(41)] }, { tags: Array(9).fill('x') }, { tags: 'x' },
  ]) assert.equal(validateDeclarativeConfig(declaration(), data).ok, false, JSON.stringify(data))
  for (const fields of [
    [{ key: 'body', label: 'Unsafe', kind: 'string' }],
    [{ key: 'list', label: 'List', kind: 'list', maxItems: 129, items: { kind: 'string' } }],
    [{ key: 'value', label: 'Value', kind: 'number', min: 2, max: 1 }],
    [{ key: 'deep', label: 'Deep', kind: 'list', items: { kind: 'list', items: { kind: 'list', items: { kind: 'string' } } } }],
    [{ key: 'value', label: 'Value', kind: 'string' }, { key: 'value', label: 'Duplicate', kind: 'string' }],
  ]) assert.equal(normalizeDeclarativeSpec({ configFields: fields }).ok, false)
  const typedList = { configFields: [{ key: 'rows', label: 'Rows', kind: 'list', maxItems: 2, items: { kind: 'object', fields: [{ key: 'enabled', label: 'Enabled', kind: 'boolean' }] } }] }
  assert.deepEqual(validateDeclarativeConfig(typedList, { rows: [{ sibling: 'kept' }] }, { applyDefaults: true }).value, { rows: [{ sibling: 'kept', enabled: false }] })
})

test('JSON validation rejects accessors, unsafe keys and excessive payloads without executing data', () => {
  let calls = 0
  const bad = { configFields: [] }
  Object.defineProperty(bad, 'behavior', { enumerable: true, get() { calls += 1; throw new Error('getter must not run') } })
  assert.equal(normalizeDeclarativeSpec(bad).ok, false)
  const data = {}
  Object.defineProperty(data, 'secret', { enumerable: true, get() { calls += 1; return 'secret' } })
  assert.equal(validateDeclarativeConfig(declaration(), data).ok, false)
  assert.equal(validateDeclarativeConfig(declaration(), JSON.parse('{"__proto__":{"polluted":true}}')).ok, false)
  const many = { defaults: { data: { a: 'x'.repeat(40000), b: 'x'.repeat(40000) } } }
  assert.equal(normalizeDeclarativeSpec(many).ok, false)
  assert.equal(calls, 0)
  assert.equal(Object.prototype.polluted, undefined)
})

test('declarative behavior reads permitted direct sources in edge order and maps typed outputs', async () => {
  const def = declaration()
  const invocation = input(def)
  const before = structuredClone(invocation.project)
  const result = await executeDeclarativeBehavior(def, invocation)
  assert.deepEqual(result, { ok: true, body: 'Release notes\nFirst\nSecond', data: { summary: 'Release notes\nFirst\nSecond', audience: 'internal', tags: ['release'] } })
  assert.deepEqual(invocation.project, before)
  result.data.tags.push('mutated')
  assert.deepEqual(invocation.node.data.tags, ['release'])
  invocation.context.manifest.sources.reverse()
  assert.equal((await executeDeclarativeBehavior(def, invocation)).body, result.body)
  invocation.context.manifest.sources = [{ id: 'second' }]
  assert.equal((await executeDeclarativeBehavior(def, invocation)).body, 'Release notes\nSecond')
  invocation.project.edges[1].role = 'skill'
  assert.equal((await executeDeclarativeBehavior(def, invocation)).error, 'declarative-source-required')
})

test('literal replacements and substitutions never evaluate regexes, templates, HTML, or replacement metacharacters', async () => {
  const def = declaration()
  def.behavior.steps = [{ op: 'replace', find: '[draft]', with: '$&', all: false }]
  def.behavior.template = '{{data.format.heading}}/{{text}}/{{data.format.approved}}/{{data.format.edition}}'
  def.defaults.data.format.heading = '<script>throw 1</script>'
  const result = await executeDeclarativeBehavior(def, input(def))
  assert.equal(result.ok, true)
  assert.equal(result.body, '<script>throw 1</script>/$& First\n[draft] Second/false/0')
  def.behavior.steps[0].all = true
  assert.equal((await executeDeclarativeBehavior(def, input(def))).body, '<script>throw 1</script>/$& First\n$& Second/false/0')
})

test('behavior and card declarations reject executable syntax, unsupported versions and malformed references', () => {
  const cases = [
    (d) => { d.behavior.version = 2 },
    (d) => { d.behavior.kind = 'javascript' },
    (d) => { d.executor = 'text' },
    (d) => { d.behavior.steps = [{ op: 'eval', source: 'process.exit()' }] },
    (d) => { d.behavior.steps = [{ op: 'replace', find: '', with: 'x' }] },
    (d) => { d.behavior.steps = Array(9).fill({ op: 'trim' }) },
    (d) => { d.behavior.template = '{{data.constructor}}' },
    (d) => { d.behavior.template = '{{text.toUpperCase()}}' },
    (d) => { d.behavior.template = '{{data}}' },
    (d) => { d.behavior.template = '{{text}' },
    (d) => { d.behavior.outputs.output = { summary: 'data.__proto__' } },
    (d) => { d.card.version = 2 },
    (d) => { d.card.layout = '<script>' },
    (d) => { d.card.fields[0].display = 'html' },
    (d) => { d.card.fields[0].path = ['data', 'constructor'] },
  ]
  for (const change of cases) {
    const def = declaration()
    change(def)
    assert.equal(normalizeDeclarativeSpec(def).ok, false, JSON.stringify(def))
    assert.equal(readOrchestration({ ...template, nodeTypes: [def] }).ok, false)
  }
})

test('behavior fails visibly on missing input, unready sources, cancellation and expansion limits', async () => {
  const def = declaration()
  const missing = input(def)
  missing.project.nodes = missing.project.nodes.filter((n) => n.id !== 'first')
  assert.equal((await executeDeclarativeBehavior(def, missing)).error, 'declarative-source-unready')
  for (const status of ['generating', 'error']) {
    const unready = input(def)
    unready.project.nodes.find((n) => n.id === 'first').status = status
    assert.equal((await executeDeclarativeBehavior(def, unready)).error, 'declarative-source-unready')
  }
  const cancelled = input(def)
  cancelled.signal = AbortSignal.abort()
  assert.equal((await executeDeclarativeBehavior(def, cancelled)).error, 'aborted')
  def.behavior.template = '{{data.missing}}'
  assert.equal((await executeDeclarativeBehavior(def, input(def))).error, 'declarative-reference')
  def.behavior.template = '{{data.tags}}'
  assert.equal((await executeDeclarativeBehavior(def, input(def))).error, 'declarative-reference')
  def.behavior.template = '{{text}}'
  def.behavior.steps = [{ op: 'replace', find: 'a', with: 'b'.repeat(4096) }]
  const overflow = input(def)
  overflow.project.nodes.find((n) => n.id === 'first').body = 'a'.repeat(1000)
  assert.equal((await executeDeclarativeBehavior(def, overflow)).error, 'declarative-limit')
  overflow.project.nodes.find((n) => n.id === 'first').body = 'é'.repeat(32769)
  assert.equal((await executeDeclarativeBehavior(def, overflow)).error, 'declarative-limit')
})

test('execution hashes cover behavior and schema semantics but exclude card and labels', () => {
  const def = declaration()
  const baseline = declarativeExecutionHash(def)
  const presentation = structuredClone(def)
  presentation.card.layout = 'stack'
  presentation.card.fields[0].label = 'Changed'
  presentation.title = 'Renamed'
  presentation.appearance.accent = '#000000'
  presentation.configFields[0].fields[0].label = 'Renamed heading'
  assert.equal(declarativeExecutionHash(presentation), baseline)
  for (const change of [
    (d) => { d.behavior.template += ' changed' },
    (d) => { d.configFields[0].fields[0].maxLength -= 1 },
    (d) => { d.behavior.outputs.output.label = 'result' },
    (d) => { d.behavior.input.join = '/' },
  ]) {
    const changed = structuredClone(def)
    change(changed)
    assert.notEqual(declarativeExecutionHash(changed), baseline)
  }
  const reordered = structuredClone(def)
  reordered.behavior.outputs.output = { tags: 'data.tags', audience: 'data.format.audience', summary: 'result' }
  assert.equal(declarativeExecutionHash(reordered), baseline)
  assert.equal(declarativeExecutionHash({}), '')
})

test('owning projects isolate same-id behavior, defaults, UI metadata and captured executors', async () => {
  const alpha = declaration('portable-isolated')
  const beta = declaration(alpha.id)
  beta.behavior.template = 'BETA/{{text}}'
  beta.defaults.data.format.audience = 'public'
  beta.card.layout = 'stack'
  beta.title = 'Beta card'
  const a = input(alpha)
  const b = input(beta)
  assert.deepEqual(applyOrchestrationNodeTypes([alpha], { executors: [], atomic: true }).errors, [])
  assert.deepEqual(applyOrchestrationNodeTypes([beta], { executors: [], atomic: true }).errors, [])
  const ext = createExtensions()
  const captured = ext.nodeExecutor(alpha.id, a.project)
  assert.equal((await captured(a)).body, 'Release notes\nFirst\nSecond')
  assert.equal((await ext.nodeExecutor(alpha.id, b.project)(b)).body, 'BETA/First\nSecond')
  assert.equal(listNodeTypes(a.project).find((d) => d.id === alpha.id).card.layout, 'grid')
  assert.equal(listNodeTypes(b.project).find((d) => d.id === beta.id).labelKey, 'Beta card')
  assert.equal(resolveNodeType(alpha.id, a.project).defaults.data.format.audience, 'internal')
  assert.equal(resolveNodeType(alpha.id, b.project).defaults.data.format.audience, 'public')
  assert.equal(ext.nodeExecutor(alpha.id, { nodeTypes: [] }), null)
  assert.equal(listNodeTypes({ nodeTypes: [] }).some((d) => d.id === alpha.id), false)
  assert.equal((await captured({ ...a, project: { ...a.project, nodeTypes: [] } })).ok, false)
  assert.equal(typeof ext.nodeExecutor(alpha.id), 'function')
  const listed = ext.describe(a.project).nodeTypes.find((d) => d.id === alpha.id)
  listed.behavior.template = 'mutated'
  assert.equal(resolveNodeType(alpha.id, a.project).behavior.template, alpha.behavior.template)
})

test('explicit plugin executors retain precedence and disposal restores portable behavior', async () => {
  const def = declaration('portable-plugin')
  const invocation = input(def)
  const ext = createExtensions()
  const named = () => ({ ok: true, body: 'named' })
  const explicit = () => ({ ok: true, body: 'type' })
  const newer = () => ({ ok: true, body: 'newer' })
  const disposeNamed = ext.registerNodeExecutor('declarative-text', named)
  const disposeExplicit = ext.registerNodeExecutor(def.id, explicit)
  assert.equal(ext.nodeExecutor(def.id, invocation.project), explicit)
  const disposeNewer = ext.registerNodeExecutor(def.id, newer)
  disposeExplicit()
  assert.equal(ext.nodeExecutor(def.id, invocation.project), newer)
  disposeNewer()
  assert.equal(ext.nodeExecutor(def.id, invocation.project), named)
  disposeNamed()
  assert.equal((await ext.nodeExecutor(def.id, invocation.project)(invocation)).body, 'Release notes\nFirst\nSecond')
})

test('portable declaration batch preflight rejects atomically before touching the registry', () => {
  const valid = declaration('portable-atomic')
  const bad = declaration('portable-bad')
  bad.behavior.steps = [{ op: 'shell', command: 'never' }]
  assert.equal(validateOrchestrationNodeTypes([valid, bad], { executors: [] }).ok, false)
  const applied = applyOrchestrationNodeTypes([valid, bad], { executors: [], atomic: true })
  assert.equal(applied.errors[0].error, 'bad-behavior')
  assert.deepEqual(applied.registered, [])
  assert.equal(getNodeType(valid.id), undefined)
  assert.equal(getNodeType(bad.id), undefined)
  assert.equal(validateOrchestrationNodeTypes([valid, valid], { executors: [] }).errors[0].error, 'duplicate-node-type')
})
