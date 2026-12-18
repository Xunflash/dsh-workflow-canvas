import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds, nodeInputHash, normalizeProject, planGeneration } from '../src/logic.js'
import { getNodeType, getNodeTypeReference, isImageNode, isImageType, isVideoNode, isVideoType, listNodeTypes, registerNodeTypeScoped, resolveNodeType } from '../src/node-types.js'
import { declarativeExecutionInputs, executeDeclarativeBehavior } from '../src/canvas/declarative-node.js'
import { applyOrchestrationNodeTypes, exportableNodeTypes, restoreOrchestrationNodeTypes, validateOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'
import { validateProjectConfig } from '../src/workflow/templates.js'

const template = JSON.parse(readFileSync(new URL('../templates/portable-text.orchestration.json', import.meta.url), 'utf8'))

function describedErrors(errors) {
  assert.ok(errors.every((item) => typeof item.detail === 'string' && item.detail.length > 0))
  return errors.map(({ index, id, error }) => ({ index, id, error }))
}

test('forty authored declarations roundtrip with every used installed reference regardless of descriptor order', () => {
  const definitions = Array.from({ length: 3 }, (_, index) => ({ id: `capacity-host-${index}`, group: index === 2 ? 'system' : 'config', autoRun: false }))
  const disposers = definitions.map(registerNodeTypeScoped)
  try {
    const authored = Array.from({ length: 40 }, (_, index) => ({ id: `capacity-local-${index}`, group: 'text', autoRun: false }))
    const nodes = [...authored, ...definitions].map((type) => ({ id: type.id, type: type.id }))
    const project = normalizeProject({ nodeTypes: authored, nodes, edges: [] })
    assert.deepEqual(project.nodeTypeErrors, undefined)
    const exported = exportOrchestration(project)
    const references = definitions.map((type) => getNodeTypeReference(type.id))
    assert.deepEqual(exported.nodeTypes, [...project.nodeTypes, ...references])
    assert.equal(exported.nodeTypes.length, 43)
    const legacy = references.map(({ reference: marker, ...descriptor }) => {
      assert.equal(marker.kind, 'installed')
      return descriptor
    })
    for (const list of [exported.nodeTypes, [...references, ...project.nodeTypes], [...project.nodeTypes.slice(0, 20), ...legacy, ...project.nodeTypes.slice(20)]]) {
      const document = { ...exported, nodeTypes: list }
      for (const input of [document, { ...document, templateId: 'capacity-template' }]) {
        assert.equal(readOrchestration(JSON.stringify(input)).ok, true)
      }
      assert.deepEqual(validateOrchestrationNodeTypes(list), { ok: true, errors: [] })
      const applied = applyOrchestrationNodeTypes(list, { atomic: true })
      assert.deepEqual(applied.errors, [])
      assert.equal(applied.registered.length, 40)
      assert.equal(applied.types.length, 43)
      const restored = restoreOrchestrationNodeTypes(JSON.parse(JSON.stringify(applied.types)))
      assert.deepEqual(restored.errors, [])
      assert.deepEqual(restored.types, applied.types)
      assert.deepEqual(exportableNodeTypes({ nodeTypes: restored.types, nodes }), applied.types)
      for (const reference of references) assert.deepEqual(resolveNodeType(reference.id, { nodeTypes: restored.types }), getNodeType(reference.id))
    }
  } finally { disposers.reverse().forEach((dispose) => dispose()) }
})

test('installed-only lists beyond forty retain all references and reject duplicate or malformed trailing entries', () => {
  const definitions = Array.from({ length: 48 }, (_, index) => ({ id: `capacity-installed-${index}`, group: 'system', autoRun: false }))
  const disposers = definitions.map(registerNodeTypeScoped)
  try {
    const nodes = definitions.map((type) => ({ id: type.id, type: type.id }))
    const references = definitions.map((type) => getNodeTypeReference(type.id))
    const exported = exportOrchestration({ nodes, edges: [] })
    assert.deepEqual(exported.nodeTypes, references)
    assert.deepEqual(exportableNodeTypes({ nodeTypes: [], nodes }), references)
    assert.equal(readOrchestration(exported).ok, true)
    assert.deepEqual(validateOrchestrationNodeTypes(references), { ok: true, errors: [] })
    for (const result of [applyOrchestrationNodeTypes(references, { atomic: true }), restoreOrchestrationNodeTypes(references)]) {
      assert.deepEqual(result, { registered: [], errors: [], types: references })
    }
    const invalid = { ...references.at(-1), reference: { kind: 'installed', version: 2 } }
    const missing = { ...references.at(-1), id: 'capacity-installed-missing' }
    const altered = { ...references.at(-1), autoRun: true }
    const cases = [
      { list: [...references, references[0]], error: 'duplicate-node-type', index: 48 },
      { list: [...references.slice(0, -1), invalid], error: 'bad-node-reference', index: 47 },
      { list: [...references.slice(0, -1), missing], error: 'installed-node-type-unavailable', index: 47 },
      { list: [...references.slice(0, -1), altered], error: 'registered-node-type', index: 47 },
    ]
    const registry = listNodeTypes()
    for (const { list, error, index } of cases) {
      const expected = [{ index, id: list[index].id, error }]
      assert.equal(readOrchestration({ ...exported, nodeTypes: list }).error, error)
      assert.deepEqual(describedErrors(validateOrchestrationNodeTypes(list).errors), expected)
      const applied = applyOrchestrationNodeTypes(list, { atomic: true })
      assert.deepEqual(describedErrors(applied.errors), expected)
      assert.deepEqual(applied.registered, [])
      assert.deepEqual(applied.types, [])
      const restored = restoreOrchestrationNodeTypes(list)
      assert.deepEqual(describedErrors(restored.errors), expected)
      assert.deepEqual(restored.types, list)
      assert.deepEqual(exportableNodeTypes({ nodeTypes: restored.types, nodes }).find((type) => type.id === list[index].id), list[index])
      assert.equal(resolveNodeType(list[index].id, { nodeTypes: restored.types, nodeTypeErrors: restored.errors }), undefined)
      assert.deepEqual(listNodeTypes(), registry)
    }
  } finally { disposers.reverse().forEach((dispose) => dispose()) }
})

test('installed references do not admit a forty-first authored declaration or hide invalid trailing references', () => {
  const off = registerNodeTypeScoped({ id: 'capacity-limit-host', group: 'config', autoRun: false })
  try {
    const reference = getNodeTypeReference('capacity-limit-host')
    const authored = Array.from({ length: 41 }, (_, index) => ({ id: `capacity-limit-${index}`, group: 'text' }))
    const registry = listNodeTypes()
    for (const list of [authored, [reference, ...authored], [...authored.slice(0, 40), reference, authored[40]]]) {
      const document = { kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: list }
      assert.equal(readOrchestration(document).error, 'too-many-node-types')
      assert.equal(readOrchestration({ ...document, templateId: 'capacity-limit-template' }).error, 'too-many-node-types')
      const errors = [{ index: list.indexOf(authored[40]), id: authored[40].id, error: 'too-many-node-types' }]
      assert.deepEqual(describedErrors(validateOrchestrationNodeTypes(list).errors), errors)
      const applied = applyOrchestrationNodeTypes(list, { atomic: true })
      assert.deepEqual(describedErrors(applied.errors), errors)
      assert.deepEqual(applied.registered, [])
      assert.deepEqual(applied.types, [])
      assert.deepEqual(listNodeTypes(), registry)
      for (const type of authored) assert.equal(getNodeType(type.id), undefined)
    }
    const invalid = { ...reference, reference: { kind: 'installed', version: 2 } }
    const list = [...authored.slice(0, 40), invalid, authored[40], reference]
    const errors = [
      { index: 40, id: invalid.id, error: 'bad-node-reference' },
      { index: 41, id: authored[40].id, error: 'too-many-node-types' },
      { index: 42, id: reference.id, error: 'duplicate-node-type' },
    ]
    assert.deepEqual(describedErrors(validateOrchestrationNodeTypes(list).errors), errors)
    const applied = applyOrchestrationNodeTypes(list, { atomic: true })
    assert.deepEqual(describedErrors(applied.errors), errors)
    assert.deepEqual(applied.registered, [])
    assert.deepEqual(applied.types, [])
    assert.deepEqual(listNodeTypes(), registry)
    const restored = restoreOrchestrationNodeTypes(list)
    assert.deepEqual(describedErrors(restored.errors), errors)
    assert.equal(restored.registered.length, 40)
    assert.deepEqual(restored.types.slice(40), list.slice(40))
    assert.equal(getNodeType(authored[40].id), undefined)
    assert.equal(resolveNodeType(reference.id, { nodeTypes: restored.types, nodeTypeErrors: restored.errors }), undefined)
    const partial = applyOrchestrationNodeTypes([...authored, reference])
    assert.equal(partial.registered.length, 40)
    assert.equal(partial.types.length, 41)
    assert.deepEqual(partial.types.at(-1), reference)
    assert.deepEqual(describedErrors(partial.errors), [{ index: 40, id: authored[40].id, error: 'too-many-node-types' }])
  } finally { off() }
})

test('an installed descriptor roundtrips as a host reference without making it addable or replacing its empty menu', () => {
  const ext = createExtensions()
  const off = ext.registerNodeType({ id: 'reference-installed', group: 'config', addable: false, executable: true, autoRun: true, executor: 'reference-installed', menu: { fields: [], actions: ['preview'] } })
  const before = getNodeType('reference-installed')
  const source = { nodes: [{ id: 'step', type: before.id }], edges: [] }
  try {
    const exported = exportOrchestration(source)
    assert.deepEqual(exported.nodeTypes, [{ id: before.id, group: 'config', reference: { kind: 'installed', version: 1 }, menu: { fields: [], actions: ['preview'] }, executor: before.id, autoRun: true }])
    assert.deepEqual(validateOrchestrationNodeTypes(exported.nodeTypes, { executors: [before.id] }), { ok: true, errors: [] })
    const applied = applyOrchestrationNodeTypes(exported.nodeTypes, { executors: [before.id], atomic: true })
    assert.deepEqual(applied.errors, [])
    assert.deepEqual(applied.registered, [])
    assert.deepEqual(applied.types, exported.nodeTypes)
    const restored = normalizeProject(readOrchestration(JSON.stringify(exported)), [before.id])
    assert.deepEqual(getNodeType(before.id), before)
    assert.deepEqual(resolveNodeType(before.id, restored), before)
    assert.deepEqual(listNodeTypes(restored).find((type) => type.id === before.id), before)
    assert.deepEqual(exportOrchestration(restored).nodeTypes, exported.nodeTypes)
    off()
    assert.equal(getNodeType(before.id).addable, false)
    assert.equal(resolveNodeType(before.id, restored), undefined)
    assert.deepEqual(exportableNodeTypes(restored), exported.nodeTypes)
  } finally { off() }
})

test('mixed exports append only used installed references after saved declarations and deduplicate types', () => {
  const hostId = 'mixed-export-installed'
  const unusedId = 'mixed-export-unused'
  const foreignId = 'mixed-export-foreign'
  const offHost = registerNodeTypeScoped({ id: hostId, group: 'config', executor: 'mixed-old-engine', autoRun: true })
  const offUnused = registerNodeTypeScoped({ id: unusedId, group: 'text', autoRun: true })
  try {
    const portable = { ...structuredClone(template.nodeTypes[0]), id: 'mixed-export-portable' }
    normalizeProject({ nodeTypes: [{ id: foreignId, group: 'text', autoRun: true }], nodes: [] })
    const project = normalizeProject({
      nodeTypes: [portable],
      nodes: [{ id: 'local', type: portable.id }, { id: 'first', type: hostId }, { id: 'second', type: hostId }, { id: 'foreign', type: foreignId }, { id: 'builtin', type: 'record' }],
    })
    const before = structuredClone(project)
    const reference = getNodeTypeReference(hostId)
    const exported = exportOrchestration(project)
    assert.deepEqual(exported.nodeTypes, [...project.nodeTypes, reference])
    assert.deepEqual(reference.reference, { kind: 'installed', version: 1 })
    assert.equal(reference.executor, 'mixed-old-engine')
    assert.equal(resolveNodeType(foreignId, project), undefined)
    assert.equal(exported.nodeTypes.some((item) => item.id === foreignId || item.id === unusedId), false)
    assert.deepEqual(project, before)
    const applied = applyOrchestrationNodeTypes(readOrchestration(exported).nodeTypes, { atomic: true })
    assert.deepEqual(applied.errors, [])
    assert.deepEqual(applied.types.map((item) => item.id), exported.nodeTypes.map((item) => item.id))
    assert.deepEqual(applied.types[0].behavior, exported.nodeTypes[0].behavior)
    assert.deepEqual(applied.types[0].configFields, exported.nodeTypes[0].configFields)
    assert.deepEqual(applied.types[0].card, exported.nodeTypes[0].card)
    assert.deepEqual(applied.types[1], reference)
    assert.deepEqual(resolveNodeType(hostId, { nodeTypes: applied.types }), getNodeType(hostId))
    const withSavedReference = { ...project, nodeTypes: [...project.nodeTypes, reference] }
    assert.deepEqual(exportableNodeTypes(withSavedReference), exported.nodeTypes)
    assert.deepEqual(exportableNodeTypes({ nodeTypes: [], nodes: [{ type: hostId }, { type: hostId }, { type: foreignId }] }), [reference])
    assert.deepEqual(exportableNodeTypes({ nodes: [{ type: hostId }] }), [reference])
    const offReplacement = registerNodeTypeScoped({ id: hostId, group: 'config', executor: 'mixed-new-engine', autoRun: true })
    try {
      assert.equal(readOrchestration(exported).error, 'registered-node-type')
      const rejected = applyOrchestrationNodeTypes(exported.nodeTypes, { atomic: true })
      assert.equal(rejected.errors[0].error, 'registered-node-type')
      assert.deepEqual(rejected.types, [])
      assert.deepEqual(rejected.registered, [])
    } finally { offReplacement() }
    offHost()
    assert.equal(readOrchestration(exported).error, 'installed-node-type-unavailable')
    assert.equal(resolveNodeType(hostId, { nodeTypes: exported.nodeTypes }), undefined)
  } finally { offUnused(); offHost() }
})

test('mixed export preserves invalid saved definitions and incompatible references while appending other installed types', () => {
  const replacedId = 'mixed-saved-reference'
  const appendedId = 'mixed-added-reference'
  const offOriginal = registerNodeTypeScoped({ id: replacedId, group: 'config', executor: 'mixed-saved-old', autoRun: true })
  const saved = getNodeTypeReference(replacedId)
  const offReplacement = registerNodeTypeScoped({ id: replacedId, group: 'config', executor: 'mixed-saved-new', autoRun: true })
  const offAppended = registerNodeTypeScoped({ id: appendedId, group: 'text', autoRun: true })
  try {
    const invalid = { id: 'mixed-invalid-saved', group: 'text', appearance: { accent: 'invalid' } }
    const project = normalizeProject({
      nodeTypes: [invalid, saved],
      nodes: [{ id: 'invalid', type: invalid.id }, { id: 'replaced', type: replacedId }, { id: 'appended', type: appendedId }],
    })
    const before = structuredClone(project)
    assert.deepEqual(project.nodeTypeErrors.map((item) => item.error), ['bad-appearance', 'registered-node-type'])
    const exported = exportableNodeTypes(project)
    assert.deepEqual(exported, [invalid, saved, getNodeTypeReference(appendedId)])
    assert.notEqual(exported[0], project.nodeTypes[0])
    assert.equal(exported.filter((item) => item.id === replacedId).length, 1)
    assert.equal(exported.find((item) => item.id === replacedId).executor, 'mixed-saved-old')
    assert.deepEqual(project, before)
    assert.deepEqual(exportableNodeTypes({ ...project, nodeTypes: exported }), exported)
  } finally { offAppended(); offReplacement(); offOriginal() }
})

test('export preserves every saved JSON descriptor including duplicates, builtins and malformed entries', () => {
  const off = registerNodeTypeScoped({ id: 'export-saved-installed', group: 'config', autoRun: true, executor: 'saved-installed-engine' })
  try {
    const reference = getNodeTypeReference('export-saved-installed')
    const authored = { ...structuredClone(template.nodeTypes[0]), id: 'export-saved-authored' }
    const cases = [
      { types: [reference, structuredClone(reference)], error: 'duplicate-node-type' },
      { types: [reference, { ...reference, autoRun: false }], error: 'duplicate-node-type' },
      { types: [authored, { ...authored, title: 'Conflicting saved title' }], error: 'duplicate-node-type' },
      { types: [{ id: 'record', group: 'text' }], error: 'builtin-node-type' },
      { types: [{ group: 'text' }], error: 'bad-node-type' },
      { types: [null], error: 'bad-node-type' },
      { types: ['invalid'], error: 'bad-node-type' },
      { types: [[reference]], error: 'bad-node-type' },
      { types: [{ id: 'export-saved-malformed', group: 'text', unexpected: true }], error: 'bad-node-type' },
      { types: [JSON.parse('{"id":"export-saved-reserved","group":"text","defaults":{"__proto__":{"kept":true}}}')], error: 'bad-defaults' },
    ]
    for (const { types, error } of cases) {
      const before = structuredClone(types)
      const original = { nodeTypes: types, nodes: [], edges: [] }
      assert.deepEqual(exportableNodeTypes(original), before)
      const restored = restoreOrchestrationNodeTypes(types)
      assert.equal(restored.errors[0].error, error)
      assert.deepEqual(restored.types, before)
      const project = { ...original, nodeTypes: restored.types, nodeTypeErrors: restored.errors }
      const exported = exportOrchestration(project)
      assert.deepEqual(exported.nodeTypes, before)
      assert.deepEqual(project.nodeTypes, before)
      assert.deepEqual(types, before)
      const read = readOrchestration(JSON.stringify(exported))
      const admitted = read.ok ? validateProjectConfig(read) : read
      assert.equal(admitted.ok, false)
      assert.equal(admitted.error, error)
      assert.equal(applyOrchestrationNodeTypes(exported.nodeTypes, { atomic: true }).errors[0].error, error)
      assert.deepEqual(exportableNodeTypes({ nodeTypes: exported.nodeTypes }), before)
    }
    const duplicate = [reference, { ...reference, autoRun: false }]
    const project = normalizeProject({ nodeTypes: duplicate, nodes: [{ id: 'blocked', type: reference.id }] })
    assert.equal(project.nodeTypeErrors[0].error, 'duplicate-node-type')
    assert.equal(resolveNodeType(reference.id, project), undefined)
    assert.deepEqual(exportableNodeTypes(project), duplicate)
  } finally { off() }
})

test('missing and empty owning declarations never export another project type while installed references still roundtrip', () => {
  const foreignId = 'export-foreign-owned'
  const foreign = normalizeProject({ nodeTypes: [{ ...structuredClone(template.nodeTypes[0]), id: foreignId }], nodes: [] })
  const off = registerNodeTypeScoped({ id: 'export-own-installed', group: 'text', autoRun: true })
  try {
    assert.ok(resolveNodeType(foreignId, foreign))
    const reference = getNodeTypeReference('export-own-installed')
    for (const owned of [{}, { nodeTypes: [] }]) {
      for (const project of [
        { ...owned, nodes: [{ id: 'foreign', type: foreignId }], edges: [] },
        normalizeProject({ ...owned, nodes: [{ id: 'foreign', type: foreignId }], edges: [] }),
      ]) {
        assert.equal(resolveNodeType(foreignId, project), undefined)
        assert.deepEqual(exportableNodeTypes(project), [])
        const exported = exportOrchestration(project)
        assert.equal(exported.nodeTypes, undefined)
        const read = readOrchestration(JSON.stringify(exported))
        assert.equal(read.nodes[0].type, foreignId)
        assert.deepEqual(validateProjectConfig(read), { ok: false, error: 'unknown-node-type', detail: foreignId })
        const mixed = { ...project, nodes: [...project.nodes, { id: 'host', type: reference.id }, { id: 'host-copy', type: reference.id }] }
        assert.deepEqual(exportableNodeTypes(mixed), [reference])
        const installedOnly = { ...project, nodes: mixed.nodes.slice(1) }
        const restored = normalizeProject(readOrchestration(JSON.stringify(exportOrchestration(installedOnly))))
        assert.equal(validateProjectConfig(restored).ok, true)
        assert.deepEqual(exportableNodeTypes(restored), [reference])
        assert.deepEqual(resolveNodeType(reference.id, restored), getNodeType(reference.id))
      }
    }
  } finally { off() }
})

test('exact legacy installed references acquire provenance while unmarked absent text declarations remain compatible', () => {
  const off = registerNodeTypeScoped({ id: 'reference-legacy', group: 'text', autoRun: true })
  try {
    const reference = getNodeTypeReference('reference-legacy')
    const legacy = structuredClone(reference)
    delete legacy.reference
    assert.equal(validateOrchestrationNodeTypes([legacy]).ok, true)
    assert.deepEqual(resolveNodeType(legacy.id, { nodeTypes: [legacy] }), getNodeType(legacy.id))
    const applied = applyOrchestrationNodeTypes([legacy], { atomic: true })
    assert.deepEqual(applied.registered, [])
    assert.deepEqual(applied.errors, [])
    assert.deepEqual(applied.types, [reference])
    assert.deepEqual(exportableNodeTypes({ nodeTypes: [legacy] }), [reference])
    const altered = { ...legacy, autoRun: false }
    assert.equal(validateOrchestrationNodeTypes([altered]).errors[0].error, 'registered-node-type')
    const absent = { ...legacy, id: 'reference-legacy-absent' }
    const compatible = applyOrchestrationNodeTypes([absent], { atomic: true })
    assert.deepEqual(compatible.errors, [])
    assert.deepEqual(compatible.registered, [absent.id])
    assert.equal(resolveNodeType(absent.id, { nodeTypes: compatible.types }).executor, 'text')
    assert.equal(Object.hasOwn(compatible.types[0], 'reference'), false)
  } finally { off() }
})

test('installed reference provenance is versioned, strict and cannot fall back to an admitted text declaration', () => {
  const plain = { id: 'reference-absent-marked', group: 'text', executor: 'text', autoRun: true, menu: { fields: ['body'], actions: ['generate'] } }
  for (const reference of [null, {}, { kind: 'declared', version: 1 }, { kind: 'installed', version: 2 }, { kind: 'installed', version: 1, extra: true }, { get kind() { throw new Error('Must not read a marker getter') }, version: 1 }]) {
    const invalid = { ...plain, reference }
    assert.equal(validateOrchestrationNodeTypes([invalid]).errors[0].error, 'bad-node-reference')
    assert.equal(resolveNodeType(plain.id, { nodeTypes: [invalid] }), undefined)
    assert.equal(readOrchestration({ kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: [invalid] }).error, 'bad-node-reference')
  }
  const marked = { ...plain, reference: { kind: 'installed', version: 1 } }
  const restored = restoreOrchestrationNodeTypes([marked], { executors: [plain.id, 'text'] })
  assert.deepEqual(restored.types, [marked])
  assert.equal(restored.errors[0].error, 'installed-node-type-unavailable')
  assert.equal(getNodeType(plain.id), undefined)
  const legacy = applyOrchestrationNodeTypes([plain], { atomic: true })
  assert.deepEqual(legacy.errors, [])
  assert.equal(resolveNodeType(plain.id, { nodeTypes: [marked] }), undefined)
  assert.equal(validateOrchestrationNodeTypes([marked]).errors[0].error, 'installed-node-type-unavailable')
})

test('matching installed structured descriptors survive normalization and release the original registration scope', () => {
  const original = registerNodeTypeScoped({ id: 'reference-stack', group: 'text', labelKey: 'Original', addable: false })
  const top = registerNodeTypeScoped({ ...template.nodeTypes[0], id: 'reference-stack', labelKey: 'Installed', addable: false })
  try {
    const before = getNodeType('reference-stack')
    const descriptor = getNodeTypeReference(before.id)
    assert.deepEqual(descriptor.configFields, before.configFields)
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(descriptor).reverse())))
    assert.equal(validateOrchestrationNodeTypes([reordered], { executors: [] }).ok, true)
    const applied = applyOrchestrationNodeTypes([reordered], { executors: [], atomic: true })
    assert.deepEqual(applied.registered, [])
    assert.deepEqual(resolveNodeType(before.id, { nodeTypes: applied.types }), before)
    top()
    assert.equal(getNodeType(before.id).labelKey, 'Original')
    assert.equal(resolveNodeType(before.id, { nodeTypes: applied.types }), undefined)
  } finally { top(); original() }
})

test('an exact installed system reference imports alongside portable declarations and altered references reject atomically', () => {
  const off = registerNodeTypeScoped({ id: 'reference-system', group: 'system', addable: false, autoRun: false, executable: false, menu: { fields: [], actions: [] } })
  try {
    const reference = getNodeTypeReference('reference-system')
    const portable = { ...structuredClone(template.nodeTypes[0]), id: 'reference-mixed-portable' }
    const document = { kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: [reference, portable] }
    assert.equal(readOrchestration({ ...document, nodeTypes: [reference] }).ok, true)
    const read = readOrchestration(JSON.stringify(document))
    assert.equal(read.ok, true, JSON.stringify(read))
    assert.equal(validateOrchestrationNodeTypes(read.nodeTypes, { executors: [] }).ok, true)
    const applied = applyOrchestrationNodeTypes(read.nodeTypes, { executors: [], atomic: true })
    assert.deepEqual(applied.errors, [])
    assert.deepEqual(applied.registered, [portable.id])
    assert.deepEqual(applied.types[0], reference)
    const before = getNodeType(reference.id)
    assert.deepEqual(resolveNodeType(reference.id, { nodeTypes: applied.types }), before)
    const altered = { ...reference, autoRun: true }
    const fresh = { ...portable, id: 'reference-mixed-rejected' }
    const invalid = { ...document, nodeTypes: [fresh, altered] }
    assert.equal(readOrchestration(invalid).error, 'registered-node-type')
    assert.equal(readOrchestration({ ...invalid, templateId: 'portable-test-template' }).error, 'registered-node-type')
    const rejected = applyOrchestrationNodeTypes(invalid.nodeTypes, { executors: [], atomic: true })
    assert.deepEqual(rejected.registered, [])
    assert.deepEqual(rejected.types, [])
    assert.equal(rejected.errors[0].error, 'registered-node-type')
    assert.equal(getNodeType(fresh.id), undefined)
    assert.deepEqual(getNodeType(reference.id), before)
  } finally { off() }
})

test('restore retains incompatible saved references without registering or resolving the upgraded host executor', () => {
  const ext = createExtensions()
  const oldType = ext.registerNodeType({ id: 'reference-upgrade', group: 'config', executor: 'old-reference-engine', autoRun: true })
  const saved = getNodeTypeReference('reference-upgrade')
  const newType = ext.registerNodeType({ id: saved.id, group: 'config', executor: 'new-reference-engine', autoRun: true })
  let calls = 0
  const handler = ext.registerNodeExecutor('new-reference-engine', () => { calls += 1; return { ok: true } })
  try {
    const unrelated = { ...structuredClone(template.nodeTypes[0]), id: 'reference-restored-portable' }
    const original = [saved, unrelated]
    const restored = restoreOrchestrationNodeTypes(original, { executors: ext.describe().executors })
    assert.deepEqual(restored.types[0], saved)
    assert.notEqual(restored.types[0], saved)
    assert.equal(restored.errors[0].id, saved.id)
    assert.equal(restored.errors[0].error, 'registered-node-type')
    assert.deepEqual(restored.registered, [unrelated.id])
    const project = { nodeTypes: restored.types, nodeTypeErrors: restored.errors }
    assert.equal(resolveNodeType(saved.id, project), undefined)
    assert.equal(ext.nodeExecutor(saved.id, project), null)
    assert.deepEqual(exportableNodeTypes(project)[0], saved)
    assert.equal(calls, 0)
    assert.equal(validateOrchestrationNodeTypes([saved], { executors: ext.describe().executors }).ok, false)
    const rejected = applyOrchestrationNodeTypes([saved], { executors: ext.describe().executors, atomic: true })
    assert.deepEqual(rejected.types, [])
    newType()
    const repaired = restoreOrchestrationNodeTypes(restored.types, { executors: ['old-reference-engine'] })
    assert.deepEqual(repaired.errors, [])
    assert.equal(resolveNodeType(saved.id, { nodeTypes: repaired.types, nodeTypeErrors: repaired.errors }).executor, 'old-reference-engine')
  } finally { handler(); newType(); oldType() }
})

test('a completed config source remains ready for its project after another project declares the same id as an agent', () => {
  const id = 'reference-source-group'
  const a = normalizeProject({
    nodeTypes: [{ id, group: 'config', autoRun: true, executor: 'reference-config-source' }],
    nodes: [{ id: 'source', type: id, status: 'done', output: { value: 'complete' } }, { id: 'consumer', type: 'agent', body: 'Use source' }, { id: 'result', type: 'record' }],
    edges: [{ from: 'source', to: 'consumer', role: 'source' }, { from: 'consumer', to: 'result', role: 'target' }],
  }, ['reference-config-source'])
  assert.equal(autoReadyIds(a).includes('consumer'), true)
  const b = normalizeProject({ nodeTypes: [{ id, group: 'agent', executor: 'agent', autoRun: true }], nodes: [], edges: [] }, ['agent'])
  assert.equal(resolveNodeType(id, b).group, 'agent')
  assert.equal(resolveNodeType(id, a).group, 'config')
  assert.equal(autoReadyIds(a).includes('consumer'), true)
})

test('altered installed descriptors reject the whole batch without registry writes, including an id with declaration history', () => {
  const earlier = applyOrchestrationNodeTypes([{ id: 'reference-protected', group: 'text', title: 'Earlier declaration' }], { atomic: true })
  assert.deepEqual(earlier.errors, [])
  const off = registerNodeTypeScoped({ ...template.nodeTypes[0], id: 'reference-protected', labelKey: 'Host definition', addable: false })
  try {
    const before = getNodeType('reference-protected')
    const reference = getNodeTypeReference(before.id)
    const changes = [
      (d) => { d.group = 'config' },
      (d) => { d.executor = 'text' },
      (d) => { d.autoRun = false },
      (d) => { d.labelKey = 'Imported override' },
      (d) => { d.menu.fields.push('injected') },
      (d) => { d.defaults.data.format.audience = 'public' },
      (d) => { d.configFields[0].fields[0].maxLength = 1 },
      (d) => { d.appearance.accent = '#000000' },
      (d) => { d.card.layout = 'stack' },
      (d) => { d.behavior.template = 'Injected' },
      (d) => { d.skills = ['injected'] },
    ]
    for (const change of changes) {
      const altered = structuredClone(reference)
      change(altered)
      const fresh = { id: 'reference-must-not-register', group: 'text', title: 'Fresh' }
      assert.equal(validateOrchestrationNodeTypes([fresh, altered], { executors: [] }).ok, false)
      const result = applyOrchestrationNodeTypes([fresh, altered], { executors: [], atomic: true })
      assert.equal(result.errors[0].error, 'registered-node-type')
      assert.deepEqual(result.registered, [])
      assert.deepEqual(result.types, [])
      assert.equal(getNodeType(fresh.id), undefined)
      assert.deepEqual(getNodeType(before.id), before)
      assert.equal(resolveNodeType(before.id, { nodeTypes: [altered] }), undefined)
    }
    assert.equal(resolveNodeType(before.id, { nodeTypes: earlier.types }), undefined)
  } finally { off() }
})

test('same-id project config executors retain independent classification, readiness, and handler selection across replay', async () => {
  const ext = createExtensions()
  const handlerA = () => ({ ok: true, body: 'A' })
  const handlerB = () => ({ ok: true, body: 'B' })
  const offA = ext.registerNodeExecutor('reference-engine-a', handlerA)
  const offB = ext.registerNodeExecutor('reference-engine-b', handlerB)
  const names = ext.describe().executors
  const declaration = (executor) => ({ id: 'reference-config', group: 'config', title: executor, autoRun: true, executor })
  const graph = (executor) => ({ nodeTypes: [declaration(executor)], nodes: [{ id: 'step', type: 'reference-config' }], edges: [] })
  try {
    let a = normalizeProject(graph('reference-engine-a'), names)
    let b = normalizeProject(graph('reference-engine-b'), names)
    for (let round = 0; round < 3; round += 1) {
      for (const [project, handler] of [[a, handlerA], [b, handlerB]]) {
        const definition = resolveNodeType('reference-config', project)
        assert.equal(definition.executable, true)
        assert.equal(definition.autoRun, true)
        assert.deepEqual(autoReadyIds(project), ['step'])
        assert.equal(ext.nodeExecutor('reference-config', project), handler)
        assert.equal(ext.describe(project).nodeTypes.find((type) => type.id === 'reference-config').executable, true)
        assert.equal((await ext.nodeExecutor('reference-config', project)({ project, node: project.nodes[0] })).body, handler().body)
      }
      a = normalizeProject(JSON.parse(JSON.stringify(a)))
      b = normalizeProject(JSON.parse(JSON.stringify(b)))
    }
    const revoked = applyOrchestrationNodeTypes(a.nodeTypes, { executors: ['reference-engine-b'], atomic: true })
    assert.deepEqual(revoked.errors, [])
    a = normalizeProject({ ...a, nodeTypes: revoked.types })
    assert.equal(resolveNodeType('reference-config', a).executable, false)
    assert.equal(resolveNodeType('reference-config', b).executable, true)
    assert.deepEqual(autoReadyIds(a), [])
    assert.deepEqual(autoReadyIds(b), ['step'])
    offA()
    assert.equal(ext.nodeExecutor('reference-config', a), null)
    assert.equal(ext.nodeExecutor('reference-config', b), handlerB)
    offB()
    assert.equal(ext.nodeExecutor('reference-config', b), null)
  } finally { offA(); offB() }
})

test('media predicates resolve owning projects cleanly without built-in media types', () => {
  const id = 'portable-media-predicate'
  const image = normalizeProject({ nodeTypes: [{ id, group: 'media', executor: 'image', autoRun: true }], nodes: [{ id: 'reader', type: id }] })
  const video = normalizeProject({ nodeTypes: [{ id, group: 'media', executor: 'video', autoRun: true }], nodes: [{ id: 'reader', type: id }] })
  const node = image.nodes[0]
  assert.equal(isImageType(id, image), true)
  assert.equal(isImageNode(node, image), true)
  assert.equal(isVideoType(id, image), false)
  assert.equal(isVideoNode(node, image), false)
  assert.equal(isVideoType(id, video), true)
  assert.equal(isVideoNode(node, video), true)
  assert.equal(isImageType(id, video), false)
  assert.equal(isImageNode(node, video), false)
  const text = normalizeProject({ nodeTypes: [{ id, group: 'text', executor: 'text', autoRun: true }], nodes: [] })
  assert.deepEqual(text.nodeTypeErrors || [], [])
  for (const predicate of [isImageType, isVideoType]) {
    assert.equal(predicate(id, text), false)
    assert.equal(predicate(id, { nodes: [] }), false)
    assert.equal(predicate(id), false)
    assert.equal(predicate(undefined, image), false)
  }
  assert.equal(isImageNode(node, image), true)
  assert.equal(isVideoNode(node, video), true)
  for (const [predicate, nodePredicate] of [[isImageType, isImageNode], [isVideoType, isVideoNode]]) {
    const rejected = { ...image, nodeTypeErrors: [{ id, error: 'registered-node-type' }] }
    assert.equal(predicate(id, rejected), false)
    assert.equal(nodePredicate(node, rejected), false)
  }
})

for (const own of ['text', 'skill-script']) {
  test(`same-id ${own} input hash and plan survive a foreign ${own === 'text' ? 'skill-script' : 'text'} declaration`, () => {
    const id = `portable-script-${own}`
    const declaration = (kind) => kind === 'text'
      ? { id, group: 'text', autoRun: true, behavior: { version: 1, kind: 'text-transform', input: { from: 'sources', path: ['body'] }, template: '{{text}}', outputs: { body: 'result' } } }
      : { id, group: 'media', executor: 'skill-script', autoRun: true, script: { skill: 'media-studio', name: 'render.mjs' } }
    const a = normalizeProject({
      nodeTypes: [declaration(own)],
      nodes: [
        { id: 'source', type: 'record', status: 'done', body: 'Ready' },
        { id: 'reader', type: id, prompt: 'Render', body: own === 'text' ? '' : 'Retained output', model: 'fixture-model' },
      ],
      edges: [{ from: 'source', to: 'reader', role: 'source' }],
    })
    const node = a.nodes.find((item) => item.id === 'reader')
    const beforeHash = nodeInputHash(a, node).hash
    const beforePlan = structuredClone(planGeneration(a, node, {}))
    assert.equal(beforePlan.ok, true, JSON.stringify(beforePlan))
    assert.equal(beforePlan.kind, own)
    assert.equal(beforePlan.endpoint, own === 'text' ? 'llm.stream' : 'skill-script:media-studio/render.mjs')
    const other = own === 'text' ? 'skill-script' : 'text'
    const b = normalizeProject({ nodeTypes: [declaration(other)], nodes: [], edges: [] })
    assert.equal(resolveNodeType(id, a).group, own === 'text' ? 'text' : 'media')
    assert.equal(resolveNodeType(id, b).group, other === 'text' ? 'text' : 'media')
    assert.equal(nodeInputHash(a, node).hash, beforeHash)
    assert.deepEqual(planGeneration(a, node, {}), beforePlan)
  })
}

test('shared consumed-input helper exposes full bounded text and edge order independently of presentation truncation', async () => {
  const definition = structuredClone(template.nodeTypes[0])
  definition.behavior.outputs.output = {}
  const node = { id: 'consumer', data: structuredClone(definition.defaults.data), context: { maxChars: 512 } }
  const project = { nodes: [{ id: 'b', body: 'second' }, { id: 'a', body: 'a'.repeat(1000) + 'OLD' }, node], edges: [{ from: 'a', to: node.id, role: 'source' }, { from: 'b', to: node.id, role: 'source' }] }
  const context = { manifest: { sources: [{ id: 'b' }, { id: 'a' }] } }
  const args = { node, project, context }
  const before = declarativeExecutionInputs(definition, args)
  const output = await executeDeclarativeBehavior(definition, args)
  assert.equal(before.ok, true)
  assert.equal(before.inputs[0].text.length, 1003)
  assert.deepEqual(before.inputs.map((source) => source.id), ['a', 'b'])
  project.nodes[1].body = 'a'.repeat(1000) + 'NEW'
  const after = declarativeExecutionInputs(definition, args)
  assert.notDeepEqual(after, before)
  assert.notEqual((await executeDeclarativeBehavior(definition, args)).body, output.body)
  project.nodes[1].status = 'generating'
  assert.deepEqual(declarativeExecutionInputs(definition, args), after)
  assert.equal((await executeDeclarativeBehavior(definition, args)).error, 'declarative-source-unready')
  context.manifest.sources = [{ id: 'b' }]
  assert.deepEqual(declarativeExecutionInputs(definition, args), { ok: true, inputs: [{ id: 'b', text: 'second' }], join: '\n' })
})
