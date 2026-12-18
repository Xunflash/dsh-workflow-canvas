import assert from 'node:assert/strict'
import test from 'node:test'
import { blankNode, blankProject, listNodeTypes, mergeClientSave, normalizeProject, registerNodeType } from '../src/logic.js'
import { getNodeType, resolveNodeType } from '../src/node-types.js'
import { exportOrchestration, readOrchestration } from '../src/workflow/orchestration.js'
import { applyOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'
import { validateProjectConfig } from '../src/workflow/templates.js'

const BUILTINS = ['record', 'agent', 'lead', 'team', 'skill', 'folder']

test('a declared text type keeps its menu, config fields, and export round-trip', () => {
  const applied = applyOrchestrationNodeTypes([{
    id: 'shot-note',
    group: 'text',
    title: '分镜备注',
    menu: { fields: ['body'], actions: ['generate', 'preview'] },
    configFields: [{ key: 'takes', label: '条数', kind: 'number' }],
    defaults: { data: { takes: 3 } },
  }])
  assert.deepEqual(applied.errors, [])
  assert.deepEqual(applied.registered, ['shot-note'])
  const listed = listNodeTypes().find((item) => item.id === 'shot-note')
  assert.equal(listed.group, 'text')
  assert.equal(listed.labelKey, '分镜备注')
  assert.equal(listed.executor, 'text')
  assert.equal(listed.autoRun, false)
  assert.deepEqual(listed.menu.fields, ['body', 'takes'])
  assert.equal(listed.defaults.data.takes, 3)
  const created = blankNode('shot-note')
  assert.equal(created.type, 'shot-note')
  assert.equal(created.data.takes, 3)

  const project = normalizeProject({ ...blankProject('一场'), nodeTypes: applied.types, nodes: [{ id: 'note-1', type: 'shot-note', title: '第一场' }] })
  const file = exportOrchestration(project)
  const declared = file.nodeTypes.find((item) => item.id === 'shot-note')
  assert.equal(declared.labelKey, '分镜备注')
  assert.ok(declared.menu.fields.includes('takes'))
  assert.equal(declared.configFields[0].kind, 'number')
  const back = readOrchestration(file)
  assert.equal(back.ok, true)
  assert.equal(back.nodeTypes.find((item) => item.id === 'shot-note').menu.fields.includes('takes'), true)

  const plain = exportOrchestration(normalizeProject({ ...blankProject('普通'), nodes: [{ id: 'brief', type: 'record', title: '简报' }] }))
  assert.equal(Object.hasOwn(plain, 'nodeTypes'), false)
})

test('builtin node types cannot be replaced from an orchestration file', () => {
  for (const id of BUILTINS) {
    const before = getNodeType(id)
    const result = applyOrchestrationNodeTypes([{ id, group: 'text', title: '替换', menu: { fields: ['hijack'], actions: [] } }])
    assert.equal(result.registered.length, 0)
    assert.equal(result.errors[0].error, 'builtin-node-type')
    assert.equal(getNodeType(id).group, before.group)
    assert.equal(getNodeType(id).labelKey, before.labelKey)
    assert.deepEqual(getNodeType(id).menu.fields, before.menu.fields)
  }
})

test('executor source strings are rejected and never run', () => {
  globalThis.__theaterNodeTypeRan = false
  const result = applyOrchestrationNodeTypes([
    { id: 'payload-note', group: 'text', executor: 'function(){ globalThis.__theaterNodeTypeRan = true }' },
    { id: 'file-note', group: 'media', executor: '../evil.js' },
    { id: 'eval-note', group: 'agent', executor: 'eval("1")' },
    { id: 'kept-note', group: 'text', title: '留下' },
  ])
  assert.deepEqual(result.registered, ['kept-note'])
  assert.deepEqual(result.errors.map((item) => item.error), ['bad-executor', 'bad-executor', 'bad-executor'])
  assert.equal(getNodeType('payload-note'), undefined)
  assert.equal(getNodeType('file-note'), undefined)
  assert.equal(getNodeType('eval-note'), undefined)
  assert.equal(globalThis.__theaterNodeTypeRan, false)
  delete globalThis.__theaterNodeTypeRan
})

test('media and config types do not autoRun without a registered executor', () => {
  const bare = applyOrchestrationNodeTypes([{ id: 'bare-board', group: 'media', title: '海报', autoRun: true }])
  assert.deepEqual(bare.errors, [])
  assert.equal(getNodeType('bare-board').autoRun, false)
  assert.equal(getNodeType('bare-board').executable, false)
  assert.equal(getNodeType('bare-board').executor, '')

  const gateway = applyOrchestrationNodeTypes([{ id: 'still-frame', group: 'media', title: '静帧', executor: 'image', autoRun: true }], { executors: ['image'] })
  assert.deepEqual(gateway.errors, [])
  assert.equal(getNodeType('still-frame').executable, true)
  assert.equal(getNodeType('still-frame').autoRun, true)
  assert.equal(getNodeType('still-frame').executor, 'image')
  assert.equal(gateway.types[0].executor, 'image')
  assert.equal(gateway.types[0].autoRun, true)

  const config = applyOrchestrationNodeTypes([{ id: 'show-spec', group: 'config', title: '规格', autoRun: true, executor: 'text' }])
  assert.deepEqual(config.errors, [])
  assert.equal(getNodeType('show-spec').executable, false)
  assert.equal(getNodeType('show-spec').autoRun, false)
  assert.equal(config.types[0].autoRun, true)

  const live = applyOrchestrationNodeTypes([{
    id: 'grade-card', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true,
  }], { executors: ['grade-engine'] })
  assert.deepEqual(live.errors, [])
  assert.equal(getNodeType('grade-card').executor, 'grade-engine')
  assert.equal(getNodeType('grade-card').autoRun, true)

  const unknown = applyOrchestrationNodeTypes([{ id: 'missing-engine', group: 'media', executor: 'not-registered', autoRun: true }])
  assert.deepEqual(unknown.errors, [])
  assert.equal(unknown.types.find((item) => item.id === 'missing-engine').executor, 'not-registered')
  assert.equal(unknown.types.find((item) => item.id === 'missing-engine').autoRun, true)
  assert.equal(getNodeType('missing-engine').executable, false)
  assert.equal(getNodeType('missing-engine').autoRun, false)
  assert.equal(getNodeType('missing-engine').executor, '')
  const listed = applyOrchestrationNodeTypes([{ id: 'missing-listed', group: 'media', executor: 'not-registered' }], { executors: ['grade-engine'] })
  assert.equal(listed.registered.length, 0)
  assert.equal(listed.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('missing-listed'), undefined)
})

test('a non-array nodeTypes list is ignored and illegal files keep their error codes', () => {
  assert.deepEqual(applyOrchestrationNodeTypes(null), { registered: [], errors: [], types: [] })
  assert.deepEqual(applyOrchestrationNodeTypes({ id: 'shot-note' }), { registered: [], errors: [], types: [] })
  const genre = applyOrchestrationNodeTypes([{ id: 'short-drama', group: 'drama', title: '短剧' }])
  assert.equal(genre.errors[0].error, 'bad-node-group')
  assert.equal(getNodeType('short-drama'), undefined)
  const hooked = applyOrchestrationNodeTypes([{ id: 'hook-note', group: 'text', defaults: { run: () => 1 } }])
  assert.equal(hooked.errors[0].error, 'bad-defaults')
  assert.equal(getNodeType('hook-note'), undefined)
  assert.equal(readOrchestration({ kind: 'nope', version: 1, nodeTypes: [] }).error, 'orchestration-kind')
  assert.equal(readOrchestration({ kind: 'theater-orchestration', version: 1, nodeTypes: [{ id: 'shot-note' }] }).error, 'orchestration-graph-required')
  const ignored = readOrchestration({ kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: { id: 'shot-note' } })
  assert.equal(ignored.ok, true)
  assert.equal(Object.hasOwn(ignored, 'nodeTypes'), false)
  const kept = readOrchestration({ kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: [{ id: 'shot-note', unexpected: true }] })
  assert.equal(kept.nodeTypes[0].unexpected, true)
})

test('project declarations roundtrip while an installed host registration rejects incompatible replacement', () => {
  const first = normalizeProject({
    id: 'project-0001',
    title: '一场',
    nodeTypes: [{ id: 'reload-note', group: 'text', title: '重载备注', menu: { fields: ['body'], actions: ['preview'] } }],
    nodes: [{ id: 'note-1', type: 'reload-note', title: '一条' }],
    edges: [],
  })
  assert.equal(first.nodeTypes[0].labelKey, '重载备注')
  assert.equal(getNodeType('reload-note').labelKey, '重载备注')
  const again = normalizeProject(JSON.parse(JSON.stringify(first)))
  assert.equal(getNodeType('reload-note').labelKey, '重载备注')
  const client = normalizeProject({ id: again.id, title: again.title, nodes: again.nodes, edges: again.edges })
  assert.equal(client.nodeTypes, undefined)
  mergeClientSave(again, client)
  const saved = normalizeProject(client)
  assert.equal(saved.nodeTypes[0].labelKey, '重载备注')
  assert.equal(getNodeType('reload-note').labelKey, '重载备注')

  registerNodeType({ id: 'reload-note', group: 'text', labelKey: 'Host registration', addable: false, menu: { fields: ['prompt'], actions: ['preview'] } })
  const installed = getNodeType('reload-note')
  const rejected = applyOrchestrationNodeTypes([
    { id: 'reload-rejected-batch', group: 'text' },
    ...first.nodeTypes,
  ], { atomic: true })
  assert.equal(rejected.errors[0].error, 'registered-node-type')
  assert.deepEqual(rejected.registered, [])
  assert.deepEqual(rejected.types, [])
  assert.equal(getNodeType('reload-rejected-batch'), undefined)
  const incompatible = normalizeProject(JSON.parse(JSON.stringify(first)))
  assert.deepEqual(incompatible.nodeTypes, first.nodeTypes)
  assert.equal(incompatible.nodeTypeErrors[0].error, 'registered-node-type')
  assert.equal(incompatible.nodes[0].type, 'reload-note')
  assert.deepEqual(getNodeType('reload-note'), installed)
  assert.equal(resolveNodeType('reload-note', first), undefined)
  assert.equal(resolveNodeType('reload-note', incompatible), undefined)
  assert.deepEqual(exportOrchestration(incompatible).nodeTypes, first.nodeTypes)

  const exported = exportOrchestration({ nodes: incompatible.nodes, edges: incompatible.edges })
  const matching = applyOrchestrationNodeTypes(exported.nodeTypes, { atomic: true })
  assert.deepEqual(matching.errors, [])
  assert.deepEqual(matching.registered, [])
  assert.deepEqual(matching.types, exported.nodeTypes)
  const restored = normalizeProject(readOrchestration(JSON.stringify(exported)))
  assert.deepEqual(resolveNodeType('reload-note', restored), installed)
  assert.deepEqual(getNodeType('reload-note'), installed)
  assert.deepEqual(exportOrchestration(restored).nodeTypes, exported.nodeTypes)
})

test('reapplying a registered executor without the runtime list keeps autoRun', () => {
  const first = applyOrchestrationNodeTypes([{
    id: 'grade-replay', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true,
  }], { executors: ['grade-engine'] })
  assert.deepEqual(first.errors, [])
  assert.equal(getNodeType('grade-replay').autoRun, true)
  assert.equal(getNodeType('grade-replay').executor, 'grade-engine')
  const second = applyOrchestrationNodeTypes(first.types)
  assert.deepEqual(second.errors, [])
  assert.equal(second.types.some((item) => item.id === 'grade-replay' && item.executor === 'grade-engine' && item.autoRun === true), true)
  assert.equal(getNodeType('grade-replay').autoRun, true)
  assert.equal(getNodeType('grade-replay').executor, 'grade-engine')
  const image = applyOrchestrationNodeTypes([{
    id: 'poster-replay', group: 'media', title: '海报', executor: 'image', autoRun: true,
  }], { executors: ['image'] })
  assert.equal(getNodeType('poster-replay').autoRun, true)
  assert.deepEqual(applyOrchestrationNodeTypes(image.types).errors, [])
  assert.equal(getNodeType('poster-replay').autoRun, true)
  const project = normalizeProject({
    id: 'projectgrade1',
    title: '评分',
    nodeTypes: first.types,
    nodes: [{ id: 'card-1', type: 'grade-replay', title: '一张' }],
    edges: [],
  })
  assert.equal(project.nodeTypes.some((item) => item.id === 'grade-replay'), true)
  assert.equal(getNodeType('grade-replay').autoRun, true)
  const quiet = applyOrchestrationNodeTypes([
    { id: 'quiet-board', group: 'media', executor: 'grade-engine' },
    { id: 'quiet-hand', group: 'agent', executor: 'agent' },
  ], { executors: ['grade-engine', 'agent'] })
  assert.deepEqual(quiet.errors, [])
  assert.equal(getNodeType('quiet-board').autoRun, false)
  assert.equal(getNodeType('quiet-board').executable, true)
  assert.equal(getNodeType('quiet-hand').autoRun, false)
})

test('an id registered outside this module cannot be overwritten', () => {
  registerNodeType({
    id: 'evolution', group: 'config', labelKey: '评测步骤', executor: 'evolution', executable: true, autoRun: true, addable: false,
    menu: { fields: ['body'], actions: ['preview'] },
  })
  const before = getNodeType('evolution')
  const result = applyOrchestrationNodeTypes([{ id: 'evolution', group: 'text', title: '被改', executor: 'text', autoRun: true }])
  assert.equal(result.registered.length, 0)
  assert.equal(result.errors[0].error, 'registered-node-type')
  assert.equal(result.types.some((item) => item.id === 'evolution'), false)
  const after = getNodeType('evolution')
  assert.equal(after.group, before.group)
  assert.equal(after.labelKey, before.labelKey)
  assert.equal(after.executor, before.executor)
  assert.equal(after.autoRun, before.autoRun)
  assert.equal(after.addable, before.addable)
  assert.deepEqual(after.menu.fields, before.menu.fields)
})

test('a text type cannot use an image, video, or agent executor', () => {
  const result = applyOrchestrationNodeTypes([
    { id: 'text-image', group: 'text', executor: 'image' },
    { id: 'text-video', group: 'text', executor: 'video' },
    { id: 'text-agent', group: 'text', executor: 'agent' },
    { id: 'text-plain', group: 'text', executor: 'text' },
  ])
  assert.deepEqual(result.errors.map((item) => item.error), ['bad-executor', 'bad-executor', 'bad-executor'])
  assert.deepEqual(result.registered, ['text-plain'])
  assert.equal(getNodeType('text-image'), undefined)
  assert.equal(getNodeType('text-video'), undefined)
  assert.equal(getNodeType('text-agent'), undefined)
  assert.equal(getNodeType('text-plain').executor, 'text')
})

test('a text declaration admits upstream-text and still rejects every other executor', () => {
  const listed = applyOrchestrationNodeTypes([
    { id: 'upstream-note', group: 'text', title: '上游', executor: 'upstream-text', autoRun: true },
    { id: 'side-note', group: 'text', executor: 'side-text' },
    { id: 'config-upstream', group: 'config', title: '规格', executor: 'upstream-text', autoRun: true },
  ], { executors: ['image'] })
  assert.deepEqual(listed.errors.map((item) => item.error), ['bad-executor', 'bad-executor'])
  assert.deepEqual(listed.registered, ['upstream-note'])
  assert.equal(getNodeType('upstream-note').group, 'text')
  assert.equal(getNodeType('upstream-note').executor, 'upstream-text')
  assert.equal(getNodeType('upstream-note').autoRun, true)
  assert.equal(listed.types.find((item) => item.id === 'upstream-note').executor, 'upstream-text')
  assert.equal(getNodeType('side-note'), undefined)
  assert.equal(getNodeType('config-upstream'), undefined)

  const replay = applyOrchestrationNodeTypes([
    { id: 'upstream-note', group: 'text', title: '上游', autoRun: true },
  ])
  assert.deepEqual(replay.errors, [])
  assert.equal(getNodeType('upstream-note').executor, 'upstream-text')
  assert.equal(replay.types.find((item) => item.id === 'upstream-note').executor, 'upstream-text')

  const omittedList = applyOrchestrationNodeTypes([
    { id: 'upstream-note', group: 'text', title: '上游', executor: 'upstream-text', autoRun: true },
  ], { executors: ['video'] })
  assert.deepEqual(omittedList.errors, [])
  assert.equal(getNodeType('upstream-note').executor, 'upstream-text')
  assert.equal(omittedList.types.find((item) => item.id === 'upstream-note').executor, 'upstream-text')

  const blocked = applyOrchestrationNodeTypes([
    { id: 'media-upstream', group: 'media', title: '海报', executor: 'upstream-text', autoRun: true },
    { id: 'agent-upstream', group: 'agent', title: '写手', executor: 'upstream-text', autoRun: true },
    { id: 'media-listed', group: 'media', title: '海报', executor: 'upstream-text', autoRun: true },
    { id: 'agent-listed', group: 'agent', title: '写手', executor: 'upstream-text', autoRun: true },
  ], { executors: ['upstream-text', 'image', 'agent'] })
  assert.deepEqual(blocked.errors.map((item) => item.error), ['bad-executor', 'bad-executor', 'bad-executor', 'bad-executor'])
  assert.equal(getNodeType('media-upstream'), undefined)
  assert.equal(getNodeType('agent-upstream'), undefined)
  assert.equal(getNodeType('media-listed'), undefined)
  assert.equal(getNodeType('agent-listed'), undefined)
})

test('an empty menu uses the group default and a duplicate id does not replace the first', () => {
  const empty = applyOrchestrationNodeTypes([{ id: 'empty-menu', group: 'text', title: '空菜单', menu: { fields: [], actions: [] } }])
  assert.deepEqual(empty.errors, [])
  assert.deepEqual(getNodeType('empty-menu').menu.fields, ['body', 'model', 'thinking', 'frozen', 'folder'])
  assert.deepEqual(getNodeType('empty-menu').menu.actions, ['generate', 'preview', 'delete'])
  const media = applyOrchestrationNodeTypes([{ id: 'empty-board', group: 'media', title: '空画面', menu: { fields: [], actions: [] } }])
  assert.deepEqual(media.errors, [])
  assert.deepEqual(getNodeType('empty-board').menu.fields, ['prompt', 'frozen', 'folder'])
  assert.deepEqual(getNodeType('empty-board').menu.actions, ['preview', 'delete'])
  const duplicate = applyOrchestrationNodeTypes([
    { id: 'dup-note', group: 'text', title: '第一' },
    { id: 'dup-note', group: 'text', title: '第二' },
  ])
  assert.deepEqual(duplicate.registered, ['dup-note'])
  assert.equal(duplicate.errors[0].error, 'duplicate-node-type')
  assert.equal(duplicate.errors[0].index, 1)
  assert.equal(getNodeType('dup-note').labelKey, '第一')
})

test('the 41st declared type is reported instead of being dropped', () => {
  const list = Array.from({ length: 41 }, (_, index) => ({ id: `extra-${index}`, group: 'text', title: '多' }))
  const result = applyOrchestrationNodeTypes(list)
  assert.equal(result.registered.length, 40)
  assert.equal(result.types.length, 40)
  assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0].index, 40)
  assert.equal(result.errors[0].id, 'extra-40')
  assert.equal(result.errors[0].error, 'too-many-node-types')
  assert.equal(getNodeType('extra-39').labelKey, '多')
  assert.equal(getNodeType('extra-40'), undefined)
})

test('export uses the project nodeTypes copy after a later registration of the same id', () => {
  const applied = applyOrchestrationNodeTypes([{
    id: 'saved-spec',
    group: 'text',
    title: '规格甲',
    configFields: [{ key: 'takes', label: '条数', kind: 'number' }],
  }])
  const project = normalizeProject({
    id: 'projectsave01',
    title: '甲',
    nodeTypes: applied.types,
    nodes: [{ id: 'note-1', type: 'saved-spec', title: '一条' }],
    edges: [],
  })
  applyOrchestrationNodeTypes([{
    id: 'saved-spec',
    group: 'text',
    title: '规格乙',
    configFields: [{ key: 'other', label: '别的', kind: 'string' }],
  }])
  assert.ok(getNodeType('saved-spec').menu.fields.includes('other'))
  const file = exportOrchestration(project)
  const declared = file.nodeTypes.find((item) => item.id === 'saved-spec')
  assert.equal(declared.configFields[0].key, 'takes')
  assert.equal(declared.configFields.some((field) => field.key === 'other'), false)
  assert.equal(declared.title, '规格甲')
})

test('a cold normalize keeps a safe executor declaration and restores autoRun when that executor is listed', () => {
  const project = normalizeProject({
    id: 'project-cold1',
    title: '冷启动',
    nodeTypes: [
      { id: 'grade-engine', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true },
      { id: 'cold-caption', group: 'text', title: '旁白' },
    ],
    nodes: [],
    edges: [],
  })
  const declared = project.nodeTypes.find((item) => item.id === 'grade-engine')
  assert.ok(declared)
  assert.equal(declared.executor, 'grade-engine')
  assert.equal(declared.autoRun, true)
  assert.equal(project.nodeTypes.some((item) => item.id === 'cold-caption' && item.group === 'text'), true)
  assert.equal(getNodeType('grade-engine').autoRun, false)
  const restored = applyOrchestrationNodeTypes(project.nodeTypes, { executors: ['grade-engine'] })
  assert.deepEqual(restored.errors, [])
  assert.equal(getNodeType('grade-engine').executor, 'grade-engine')
  assert.equal(getNodeType('grade-engine').autoRun, true)
  assert.equal(restored.types.find((item) => item.id === 'grade-engine').autoRun, true)
})

test('a repeated declaration updates autoRun when the same executor is already available', () => {
  const declared = { id: 'grade-switch', group: 'media', title: '评分', executor: 'grade-engine', autoRun: false }
  const first = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
  assert.deepEqual(first.errors, [])
  assert.equal(getNodeType('grade-switch').autoRun, false)
  assert.equal(getNodeType('grade-switch').executor, 'grade-engine')
  assert.equal(first.types.find((item) => item.id === 'grade-switch').autoRun, false)
  const enabled = normalizeProject({
    id: 'projectswitch1',
    title: '开关',
    nodeTypes: [{ ...declared, autoRun: true }],
    nodes: [{ id: 'card-1', type: 'grade-switch', title: '一张' }],
    edges: [],
  })
  assert.equal(getNodeType('grade-switch').autoRun, true)
  assert.equal(enabled.nodeTypes.find((item) => item.id === 'grade-switch').autoRun, true)
  const disabled = normalizeProject({
    id: 'projectswitch1',
    title: '开关',
    nodeTypes: [{ ...declared, autoRun: false }],
    nodes: [{ id: 'card-1', type: 'grade-switch', title: '一张' }],
    edges: [],
  })
  assert.equal(getNodeType('grade-switch').autoRun, false)
  assert.equal(disabled.nodeTypes.find((item) => item.id === 'grade-switch').autoRun, false)
})

test('a config type turns autoRun on when its executor was already available', () => {
  const declared = { id: 'grade-config', group: 'config', title: '规格', executor: 'grade-engine', autoRun: false }
  const first = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
  assert.deepEqual(first.errors, [])
  assert.equal(getNodeType('grade-config').autoRun, false)
  assert.equal(getNodeType('grade-config').executable, false)
  assert.equal(first.types.find((item) => item.id === 'grade-config').executor, 'grade-engine')
  const enabled = normalizeProject({
    id: 'projectcfg0001',
    title: '规格',
    nodeTypes: [{ ...declared, autoRun: true }],
    nodes: [{ id: 'card-1', type: 'grade-config', title: '一张' }],
    edges: [],
  })
  assert.equal(getNodeType('grade-config').executable, true)
  assert.equal(getNodeType('grade-config').executor, 'grade-engine')
  assert.equal(getNodeType('grade-config').autoRun, true)
  assert.equal(enabled.nodeTypes.find((item) => item.id === 'grade-config').executor, 'grade-engine')
  assert.equal(enabled.nodeTypes.find((item) => item.id === 'grade-config').autoRun, true)
  const disabled = normalizeProject({
    id: 'projectcfg0001',
    title: '规格',
    nodeTypes: [{ ...declared, autoRun: false }],
    nodes: [{ id: 'card-1', type: 'grade-config', title: '一张' }],
    edges: [],
  })
  assert.equal(getNodeType('grade-config').autoRun, false)
  assert.equal(getNodeType('grade-config').executable, false)
  assert.equal(disabled.nodeTypes.find((item) => item.id === 'grade-config').executor, 'grade-engine')
  assert.equal(disabled.nodeTypes.find((item) => item.id === 'grade-config').autoRun, false)
})

test('a config executor recorded as available stays off when a later executor list omits it', () => {
  const cases = [
    { id: 'grade-revoke-empty', executors: [] },
    { id: 'grade-revoke-other', executors: ['other'] },
  ]
  for (const [index, item] of cases.entries()) {
    const declared = { id: item.id, group: 'config', title: '规格', executor: 'grade-engine', autoRun: true }
    const first = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
    assert.deepEqual(first.errors, [])
    assert.equal(getNodeType(item.id).executable, true)
    assert.equal(getNodeType(item.id).autoRun, true)
    assert.equal(first.types.find((entry) => entry.id === item.id).executor, 'grade-engine')
    assert.equal(first.types.find((entry) => entry.id === item.id).autoRun, true)

    const revoked = applyOrchestrationNodeTypes([declared], { executors: item.executors })
    assert.deepEqual(revoked.errors, [])
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    const kept = revoked.types.find((entry) => entry.id === item.id)
    assert.equal(kept.executor, 'grade-engine')
    assert.equal(kept.autoRun, true)

    const project = normalizeProject({
      id: `projectrevoke${index}`,
      title: '规格',
      nodeTypes: revoked.types,
      nodes: [{ id: 'card-1', type: item.id, title: '一张' }],
      edges: [],
    })
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    assert.equal(project.nodeTypes.find((entry) => entry.id === item.id).executor, 'grade-engine')
    assert.equal(project.nodeTypes.find((entry) => entry.id === item.id).autoRun, true)
  }
})

test('a media or agent executor recorded as available stays off when a later executor list omits it', () => {
  const cases = [
    { id: 'grade-media-revoke', group: 'media' },
    { id: 'grade-agent-revoke', group: 'agent' },
  ]
  for (const [index, item] of cases.entries()) {
    const declared = { id: item.id, group: item.group, title: '评分', executor: 'grade-engine', autoRun: true }
    const first = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
    assert.deepEqual(first.errors, [])
    assert.equal(getNodeType(item.id).executable, true)
    assert.equal(getNodeType(item.id).autoRun, true)
    assert.equal(first.types.find((entry) => entry.id === item.id).executor, 'grade-engine')
    assert.equal(first.types.find((entry) => entry.id === item.id).autoRun, true)

    const revoked = applyOrchestrationNodeTypes([declared], { executors: ['other'] })
    assert.deepEqual(revoked.errors, [])
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    const kept = revoked.types.find((entry) => entry.id === item.id)
    assert.equal(kept.executor, 'grade-engine')
    assert.equal(kept.autoRun, true)

    const project = normalizeProject({
      id: `projectgrouprevoke${index}`,
      title: '评分',
      nodeTypes: revoked.types,
      nodes: [{ id: 'card-1', type: item.id, title: '一张' }],
      edges: [],
    })
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    assert.equal(project.nodeTypes.find((entry) => entry.id === item.id).executor, 'grade-engine')
    assert.equal(project.nodeTypes.find((entry) => entry.id === item.id).autoRun, true)
  }
})

test('revoking an admitted executor with the same omitted list is idempotent', () => {
  const cases = [
    { id: 'grade-revoke-twice', group: 'config', title: '规格' },
    { id: 'grade-media-twice', group: 'media', title: '评分' },
    { id: 'grade-agent-twice', group: 'agent', title: '评分' },
  ]
  for (const item of cases) {
    const declared = { id: item.id, group: item.group, title: item.title, executor: 'grade-engine', autoRun: true }
    const opened = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
    assert.deepEqual(opened.errors, [])
    assert.equal(getNodeType(item.id).executable, true)
    assert.equal(getNodeType(item.id).autoRun, true)

    const firstOff = applyOrchestrationNodeTypes([declared], { executors: ['other'] })
    assert.deepEqual(firstOff.errors, [])
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)

    const secondOff = applyOrchestrationNodeTypes([declared], { executors: ['other'] })
    assert.deepEqual(secondOff.errors, [])
    assert.equal(secondOff.types.some((entry) => entry.id === item.id), true)
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    const kept = secondOff.types.find((entry) => entry.id === item.id)
    assert.equal(kept.executor, 'grade-engine')
    assert.equal(kept.autoRun, true)
  }
})

test('a config or media type stays idle when its executor never entered the runtime list', () => {
  const config = applyOrchestrationNodeTypes([{ id: 'mystery-config', group: 'config', title: '规格', executor: 'mystery-engine', autoRun: true }])
  assert.deepEqual(config.errors, [])
  assert.equal(getNodeType('mystery-config').executable, false)
  assert.equal(getNodeType('mystery-config').autoRun, false)
  assert.equal(config.types.find((item) => item.id === 'mystery-config').executor, 'mystery-engine')
  assert.equal(config.types.find((item) => item.id === 'mystery-config').autoRun, true)
  const configAgain = applyOrchestrationNodeTypes([{ id: 'mystery-config', group: 'config', title: '规格', executor: 'mystery-engine', autoRun: true }])
  assert.deepEqual(configAgain.errors, [])
  assert.equal(getNodeType('mystery-config').executable, false)
  assert.equal(getNodeType('mystery-config').autoRun, false)
  assert.equal(configAgain.types.find((item) => item.id === 'mystery-config').executor, 'mystery-engine')
  assert.equal(configAgain.types.find((item) => item.id === 'mystery-config').autoRun, true)

  const media = applyOrchestrationNodeTypes([{ id: 'mystery-board', group: 'media', title: '海报', executor: 'mystery-engine', autoRun: false }])
  assert.deepEqual(media.errors, [])
  assert.equal(getNodeType('mystery-board').executable, false)
  assert.equal(getNodeType('mystery-board').autoRun, false)
  const mediaAgain = applyOrchestrationNodeTypes([{ id: 'mystery-board', group: 'media', title: '海报', executor: 'mystery-engine', autoRun: true }])
  assert.deepEqual(mediaAgain.errors, [])
  assert.equal(getNodeType('mystery-board').executable, false)
  assert.equal(getNodeType('mystery-board').autoRun, false)
  assert.equal(mediaAgain.types.find((item) => item.id === 'mystery-board').executor, 'mystery-engine')
  assert.equal(mediaAgain.types.find((item) => item.id === 'mystery-board').autoRun, true)
})

test('replaying a media image registration as text cannot keep the image executor', () => {
  const first = applyOrchestrationNodeTypes([
    { id: 'flip-memory', group: 'media', title: '海报', executor: 'image', autoRun: true },
    { id: 'flip-field', group: 'media', title: '海报', executor: 'image', autoRun: true },
  ], { executors: ['image'] })
  assert.deepEqual(first.errors, [])
  assert.equal(getNodeType('flip-memory').autoRun, true)
  const fromMemory = applyOrchestrationNodeTypes([{ id: 'flip-memory', group: 'text', title: '改成文本', autoRun: true }])
  assert.equal(fromMemory.errors[0].error, 'bad-executor')
  assert.equal(fromMemory.registered.length, 0)
  assert.notEqual(`${getNodeType('flip-memory').group}:${getNodeType('flip-memory').executor}`, 'text:image')
  const fromField = applyOrchestrationNodeTypes([{ id: 'flip-field', group: 'text', title: '改成文本', executor: 'image', autoRun: true }])
  assert.equal(fromField.errors[0].error, 'bad-executor')
  assert.equal(fromField.registered.length, 0)
  assert.notEqual(`${getNodeType('flip-field').group}:${getNodeType('flip-field').executor}`, 'text:image')
})

test('a saved config admission is not rejected when this process has no memory and the list omits it', () => {
  const opened = applyOrchestrationNodeTypes([{
    id: 'grade-config-mark', group: 'config', title: '规格', executor: 'grade-engine', autoRun: true,
  }], { executors: ['grade-engine'] })
  assert.deepEqual(opened.errors, [])
  const marked = opened.types.find((item) => item.id === 'grade-config-mark')
  assert.equal(marked.executor, 'grade-engine')
  assert.equal(marked.admitted, true)
  const project = normalizeProject({
    id: 'projectcfgmark1',
    title: '规格',
    nodeTypes: opened.types,
    nodes: [],
    edges: [],
  })
  assert.equal(project.nodeTypes.find((item) => item.id === 'grade-config-mark').admitted, true)
  assert.equal(project.nodeTypes.find((item) => item.id === 'grade-config-mark').executor, 'grade-engine')

  const source = {
    id: 'grade-config-foreign', group: 'config', title: '规格', executor: 'grade-engine', admitted: true, autoRun: true,
  }
  const kept = applyOrchestrationNodeTypes([source], { executors: ['other'] })
  assert.deepEqual(kept.errors, [])
  assert.equal(getNodeType('grade-config-foreign').executable, false)
  assert.equal(getNodeType('grade-config-foreign').autoRun, false)
  assert.equal(source.autoRun, true)
  const declared = kept.types.find((item) => item.id === 'grade-config-foreign')
  assert.equal(declared.executor, 'grade-engine')
  assert.equal(declared.admitted, true)
  assert.equal(declared.autoRun, true)
  const restored = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
  assert.deepEqual(restored.errors, [])
  assert.equal(getNodeType('grade-config-foreign').executable, true)
  assert.equal(getNodeType('grade-config-foreign').autoRun, true)

  const rejected = applyOrchestrationNodeTypes([{
    id: 'grade-config-stranger', group: 'config', title: '规格', executor: 'grade-engine', autoRun: true,
  }], { executors: ['other'] })
  assert.equal(rejected.registered.length, 0)
  assert.equal(rejected.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('grade-config-stranger'), undefined)
})

test('a saved media admission is not rejected when this process has no memory and the list omits it', () => {
  const opened = applyOrchestrationNodeTypes([{
    id: 'grade-media-mark', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true,
  }], { executors: ['grade-engine'] })
  assert.deepEqual(opened.errors, [])
  const marked = opened.types.find((item) => item.id === 'grade-media-mark')
  assert.equal(marked.executor, 'grade-engine')
  assert.equal(marked.admitted, true)
  const project = normalizeProject({
    id: 'projectmediamark1',
    title: '评分',
    nodeTypes: opened.types,
    nodes: [],
    edges: [],
  })
  assert.equal(project.nodeTypes.find((item) => item.id === 'grade-media-mark').admitted, true)
  assert.equal(project.nodeTypes.find((item) => item.id === 'grade-media-mark').executor, 'grade-engine')

  const source = {
    id: 'grade-media-foreign', group: 'media', title: '评分', executor: 'grade-engine', admitted: true, autoRun: true,
  }
  const kept = applyOrchestrationNodeTypes([source], { executors: ['other'] })
  assert.deepEqual(kept.errors, [])
  assert.equal(getNodeType('grade-media-foreign').executable, false)
  assert.equal(getNodeType('grade-media-foreign').autoRun, false)
  assert.equal(source.autoRun, true)
  const declared = kept.types.find((item) => item.id === 'grade-media-foreign')
  assert.equal(declared.executor, 'grade-engine')
  assert.equal(declared.admitted, true)
  assert.equal(declared.autoRun, true)
  const restored = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
  assert.deepEqual(restored.errors, [])
  assert.equal(getNodeType('grade-media-foreign').executable, true)
  assert.equal(getNodeType('grade-media-foreign').autoRun, true)

  const rejected = applyOrchestrationNodeTypes([{
    id: 'grade-media-stranger', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true,
  }], { executors: ['other'] })
  assert.equal(rejected.registered.length, 0)
  assert.equal(rejected.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('grade-media-stranger'), undefined)
})

test('export then import keeps admitted true and the executor name', () => {
  const declared = {
    id: 'grade-export-mark',
    group: 'media',
    title: '评分',
    executor: 'grade-engine',
    admitted: true,
    autoRun: true,
  }
  const source = normalizeProject({
    id: 'projectexportmark',
    title: '导出',
    nodeTypes: [declared],
    nodes: [{ id: 'card-1', type: 'grade-export-mark', title: '一张' }],
    edges: [],
  })
  const saved = source.nodeTypes.find((item) => item.id === 'grade-export-mark')
  assert.equal(saved.admitted, true)
  assert.equal(saved.executor, 'grade-engine')

  const file = exportOrchestration(source)
  const exported = file.nodeTypes.find((item) => item.id === 'grade-export-mark')
  assert.equal(exported.admitted, true)
  assert.equal(exported.executor, 'grade-engine')

  const read = readOrchestration(JSON.parse(JSON.stringify(file)))
  assert.equal(read.ok, true)
  const incoming = read.nodeTypes.find((item) => item.id === 'grade-export-mark')
  assert.equal(incoming.admitted, true)
  assert.equal(incoming.executor, 'grade-engine')

  const imported = normalizeProject({
    id: 'projectimportmark',
    title: read.title,
    nodeTypes: read.nodeTypes,
    nodes: read.nodes,
    edges: read.edges,
  })
  const restored = imported.nodeTypes.find((item) => item.id === 'grade-export-mark')
  assert.equal(restored.admitted, true)
  assert.equal(restored.executor, 'grade-engine')
})

test('a cold agent admission stays registered and turns autoRun back on when its executor returns', () => {
  const declared = {
    id: 'grade-agent-foreign', group: 'agent', title: '评分', executor: 'grade-engine', admitted: true, autoRun: true,
  }
  const kept = applyOrchestrationNodeTypes([declared], { executors: ['other'] })
  assert.deepEqual(kept.errors, [])
  assert.equal(getNodeType('grade-agent-foreign').executable, false)
  assert.equal(getNodeType('grade-agent-foreign').autoRun, false)
  assert.equal(declared.autoRun, true)
  const saved = kept.types.find((item) => item.id === 'grade-agent-foreign')
  assert.equal(saved.executor, 'grade-engine')
  assert.equal(saved.admitted, true)
  assert.equal(saved.autoRun, true)

  const restored = applyOrchestrationNodeTypes([saved], { executors: ['grade-engine'] })
  assert.deepEqual(restored.errors, [])
  assert.equal(getNodeType('grade-agent-foreign').executable, true)
  assert.equal(getNodeType('grade-agent-foreign').autoRun, true)
  assert.equal(restored.types.find((item) => item.id === 'grade-agent-foreign').executor, 'grade-engine')
  assert.equal(restored.types.find((item) => item.id === 'grade-agent-foreign').admitted, true)
  assert.equal(restored.types.find((item) => item.id === 'grade-agent-foreign').autoRun, true)

  const stranger = applyOrchestrationNodeTypes([{
    id: 'grade-agent-stranger', group: 'agent', title: '评分', executor: 'grade-engine', autoRun: true,
  }], { executors: ['other'] })
  assert.equal(stranger.registered.length, 0)
  assert.equal(stranger.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('grade-agent-stranger'), undefined)
})

test('export retains admitted executor metadata only for owning declarations and never infers foreign registrations', () => {
  const cases = [
    { id: 'grade-infer-config', group: 'config', title: '规格' },
    { id: 'grade-infer-media', group: 'media', title: '评分' },
    { id: 'grade-infer-agent', group: 'agent', title: '评分' },
  ]
  for (const item of cases) {
    const declared = {
      id: item.id, group: item.group, title: item.title, executor: 'grade-engine', autoRun: true,
      configFields: [{ key: 'takes', label: '条数', kind: 'number' }],
    }
    const opened = applyOrchestrationNodeTypes([declared], { executors: ['grade-engine'] })
    assert.deepEqual(opened.errors, [])
    assert.equal(opened.types.find((entry) => entry.id === item.id).admitted, true)
    const unowned = { title: '反推', nodes: [{ id: 'card-1', type: item.id, title: '一张' }], edges: [] }
    for (const project of [unowned, { ...unowned, nodeTypes: [] }]) {
      assert.equal(resolveNodeType(item.id, project), undefined)
      const exported = exportOrchestration(project)
      assert.equal(exported.nodeTypes, undefined)
      assert.deepEqual(validateProjectConfig(readOrchestration(exported)), { ok: false, error: 'unknown-node-type', detail: item.id })
    }
    const liveProject = { ...unowned, nodeTypes: opened.types }
    assert.ok(resolveNodeType(item.id, liveProject))
    const live = exportOrchestration(liveProject).nodeTypes.find((entry) => entry.id === item.id)
    assert.deepEqual(live, opened.types[0])
    assert.equal(live.admitted, true)
    assert.equal(live.executor, 'grade-engine')
    assert.equal(live.autoRun, true)
    assert.equal(live.title, item.title)

    const revoked = applyOrchestrationNodeTypes([declared], { executors: ['other'] })
    assert.deepEqual(revoked.errors, [])
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    assert.equal(getNodeType(item.id).executor, '')
    const retained = exportOrchestration(liveProject).nodeTypes.find((entry) => entry.id === item.id)
    assert.deepEqual(retained, live)
    assert.equal(retained.admitted, true)
    assert.equal(retained.executor, 'grade-engine')
    assert.equal(retained.autoRun, true)
    assert.equal(retained.configFields[0].key, 'takes')
    assert.equal(exportOrchestration(unowned).nodeTypes, undefined)
    assert.equal(validateProjectConfig(readOrchestration(exportOrchestration(unowned))).error, 'unknown-node-type')
  }

  const idle = applyOrchestrationNodeTypes([{
    id: 'grade-infer-idle', group: 'config', title: '闲置', executor: 'grade-engine', autoRun: true,
  }])
  assert.deepEqual(idle.errors, [])
  assert.equal(idle.types.find((entry) => entry.id === 'grade-infer-idle').admitted, undefined)
  assert.equal(getNodeType('grade-infer-idle').executor, '')
  assert.equal(getNodeType('grade-infer-idle').autoRun, false)
  const idleFile = exportOrchestration({
    title: '闲置', nodeTypes: idle.types, nodes: [{ id: 'card-1', type: 'grade-infer-idle', title: '一张' }], edges: [],
  })
  const idleDeclared = idleFile.nodeTypes.find((entry) => entry.id === 'grade-infer-idle')
  assert.equal(idleDeclared.executor, 'grade-engine')
  assert.equal(idleDeclared.autoRun, true)
  assert.equal(Object.hasOwn(idleDeclared, 'admitted'), false)
})

test('a later admitted mark survives an earlier non-admission of the same executor', () => {
  const cases = [
    { id: 'grade-late-config', norm: 'grade-late-config-norm', group: 'config', title: '规格' },
    { id: 'grade-late-media', norm: 'grade-late-media-norm', group: 'media', title: '评分' },
    { id: 'grade-late-agent', norm: 'grade-late-agent-norm', group: 'agent', title: '评分' },
  ]
  for (const [index, item] of cases.entries()) {
    const plain = { id: item.id, group: item.group, title: item.title, executor: 'grade-engine', autoRun: true }
    const first = applyOrchestrationNodeTypes([plain])
    assert.deepEqual(first.errors, [])
    assert.equal(Object.hasOwn(first.types.find((entry) => entry.id === item.id), 'admitted'), false)
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)

    const blocked = applyOrchestrationNodeTypes([plain], { executors: ['other'] })
    assert.equal(blocked.registered.length, 0)
    assert.equal(blocked.errors[0].error, 'bad-executor')
    assert.equal(getNodeType(item.id).executable, false)

    const marked = { ...plain, admitted: true }
    const kept = applyOrchestrationNodeTypes([marked], { executors: ['other'] })
    assert.deepEqual(kept.errors, [])
    assert.equal(getNodeType(item.id).executable, false)
    assert.equal(getNodeType(item.id).autoRun, false)
    assert.equal(marked.autoRun, true)
    const saved = kept.types.find((entry) => entry.id === item.id)
    assert.equal(saved.admitted, true)
    assert.equal(saved.executor, 'grade-engine')
    assert.equal(saved.autoRun, true)

    const normPlain = { id: item.norm, group: item.group, title: item.title, executor: 'grade-engine', autoRun: true }
    const warmed = applyOrchestrationNodeTypes([normPlain])
    assert.deepEqual(warmed.errors, [])
    assert.equal(Object.hasOwn(warmed.types.find((entry) => entry.id === item.norm), 'admitted'), false)
    const project = normalizeProject({
      id: `projectlatemark${index}`,
      title: item.title,
      nodeTypes: [{ ...normPlain, admitted: true }],
      nodes: [{ id: 'card-1', type: item.norm, title: '一张' }],
      edges: [],
    })
    const normalized = project.nodeTypes.find((entry) => entry.id === item.norm)
    assert.equal(normalized.admitted, true)
    assert.equal(normalized.executor, 'grade-engine')
    assert.equal(normalized.autoRun, true)
    assert.equal(getNodeType(item.norm).executable, false)
    assert.equal(getNodeType(item.norm).autoRun, false)
  }

  const renamed = applyOrchestrationNodeTypes([{
    id: 'grade-late-renamed', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true,
  }])
  assert.deepEqual(renamed.errors, [])
  const otherName = applyOrchestrationNodeTypes([{
    id: 'grade-late-renamed', group: 'media', title: '评分', executor: 'other-engine', admitted: true, autoRun: true,
  }], { executors: ['other'] })
  assert.equal(otherName.registered.length, 0)
  assert.equal(otherName.errors[0].error, 'bad-executor')

  const fresh = applyOrchestrationNodeTypes([{
    id: 'grade-late-stranger', group: 'media', title: '评分', executor: 'grade-engine', autoRun: true,
  }], { executors: ['other'] })
  assert.equal(fresh.registered.length, 0)
  assert.equal(fresh.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('grade-late-stranger'), undefined)
})

test('a declared accent and config fields stay on the public type and survive export', () => {
  const configFields = [
    { key: 'enabled', label: '启用', kind: 'boolean' },
    { key: 'takes', label: '条数', kind: 'number' },
    { key: 'note', label: '备注', kind: 'string' },
  ]
  const applied = applyOrchestrationNodeTypes([{
    id: 'accent-card',
    group: 'config',
    title: '强调卡',
    appearance: { accent: '#1A2B3C' },
    configFields,
  }])
  assert.deepEqual(applied.errors, [])
  assert.deepEqual(applied.registered, ['accent-card'])
  const listed = listNodeTypes().find((item) => item.id === 'accent-card')
  assert.deepEqual(listed.appearance, { accent: '#1A2B3C' })
  assert.deepEqual(listed.configFields, configFields)
  assert.deepEqual(getNodeType('accent-card').appearance, { accent: '#1A2B3C' })
  assert.deepEqual(getNodeType('accent-card').configFields, configFields)
  for (const id of BUILTINS) {
    const builtin = getNodeType(id)
    assert.equal(Object.hasOwn(builtin, 'appearance'), false)
    assert.equal(Object.hasOwn(builtin, 'configFields'), false)
  }
  const plain = applyOrchestrationNodeTypes([{ id: 'plain-accent-none', group: 'text', title: '普通' }])
  assert.equal(Object.hasOwn(getNodeType('plain-accent-none'), 'appearance'), false)
  assert.equal(Object.hasOwn(getNodeType('plain-accent-none'), 'configFields'), false)
  assert.equal(Object.hasOwn(plain.types[0], 'appearance'), false)
  assert.equal(Object.hasOwn(plain.types[0], 'configFields'), false)

  const lower = applyOrchestrationNodeTypes([{ id: 'accent-lower', group: 'text', title: '小写', appearance: { accent: '#abcdef' } }])
  assert.deepEqual(lower.errors, [])
  assert.equal(getNodeType('accent-lower').appearance.accent, '#abcdef')
  assert.equal(Object.hasOwn(getNodeType('accent-lower'), 'configFields'), false)

  const durable = applied.types.find((item) => item.id === 'accent-card')
  assert.deepEqual(durable.appearance, { accent: '#1A2B3C' })
  assert.deepEqual(durable.configFields, configFields)
  const again = applyOrchestrationNodeTypes([durable])
  assert.deepEqual(again.errors, [])
  assert.deepEqual(getNodeType('accent-card').appearance, { accent: '#1A2B3C' })
  assert.deepEqual(again.types.find((item) => item.id === 'accent-card').configFields, configFields)

  const exported = exportOrchestration({
    title: '导出',
    nodeTypes: applied.types,
    nodes: [{ id: 'card-1', type: 'accent-card', title: '一张' }],
    edges: [],
  }).nodeTypes.find((item) => item.id === 'accent-card')
  assert.deepEqual(exported.appearance, { accent: '#1A2B3C' })
  assert.deepEqual(exported.configFields, configFields)
  const fromExport = applyOrchestrationNodeTypes([exported])
  assert.deepEqual(fromExport.errors, [])
  assert.deepEqual(getNodeType('accent-card').appearance, { accent: '#1A2B3C' })
  assert.deepEqual(getNodeType('accent-card').configFields, configFields)

  const saved = normalizeProject({
    id: 'projectaccent1',
    title: '保存',
    nodeTypes: applied.types,
    nodes: [{ id: 'card-1', type: 'accent-card', title: '一张' }],
    edges: [],
  })
  const fromFile = exportOrchestration(saved).nodeTypes.find((item) => item.id === 'accent-card')
  assert.deepEqual(fromFile.appearance, { accent: '#1A2B3C' })
  assert.deepEqual(fromFile.configFields, configFields)
  const reapplied = applyOrchestrationNodeTypes([fromFile])
  assert.deepEqual(reapplied.errors, [])
  assert.deepEqual(getNodeType('accent-card').appearance, { accent: '#1A2B3C' })
  assert.deepEqual(reapplied.types.find((item) => item.id === 'accent-card').configFields, configFields)
})

test('a bad card accent is rejected and does not register', () => {
  const bad = [
    { appearance: { accent: 'red' } },
    { appearance: { accent: '#12' } },
    { appearance: { accent: '#1122334' } },
    { appearance: { accent: '#11223G' } },
    { appearance: { accent: '#112233', extra: true } },
    { appearance: {} },
    { appearance: '#112233' },
    { appearance: null },
    { appearance: ['#112233'] },
    { appearance: { color: '#112233' } },
    { appearance: { accent: ' #112233' } },
  ]
  bad.forEach((item, index) => {
    const id = `bad-accent-${index}`
    const result = applyOrchestrationNodeTypes([{ id, group: 'text', title: '坏', ...item }])
    assert.equal(result.registered.length, 0)
    assert.equal(result.errors[0].error, 'bad-appearance')
    assert.equal(result.types.length, 0)
    assert.equal(getNodeType(id), undefined)
  })
  const nullProto = Object.create(null)
  nullProto.accent = '#112233'
  const foreign = applyOrchestrationNodeTypes([{ id: 'accent-null-proto', group: 'text', title: '空原型', appearance: nullProto }])
  assert.equal(foreign.errors[0].error, 'bad-appearance')
  assert.equal(getNodeType('accent-null-proto'), undefined)
  let ran = false
  const coded = applyOrchestrationNodeTypes([{
    id: 'accent-code',
    group: 'text',
    title: '代码',
    appearance: { accent: '#112233', run() { ran = true } },
  }])
  assert.equal(coded.errors[0].error, 'bad-appearance')
  assert.equal(ran, false)
  assert.equal(getNodeType('accent-code'), undefined)
  const mixed = applyOrchestrationNodeTypes([
    { id: 'accent-bad-mix', group: 'text', appearance: { accent: 'red' } },
    { id: 'accent-good-mix', group: 'text', title: '好', appearance: { accent: '#00ff00' } },
  ])
  assert.deepEqual(mixed.registered, ['accent-good-mix'])
  assert.equal(mixed.errors[0].error, 'bad-appearance')
  assert.equal(getNodeType('accent-bad-mix'), undefined)
  assert.equal(getNodeType('accent-good-mix').appearance.accent, '#00ff00')
})

test('a non-enumerable appearance key or an accent getter does not register', () => {
  const hidden = { accent: '#112233' }
  Object.defineProperty(hidden, 'note', { value: 'hidden', enumerable: false })
  const hiddenResult = applyOrchestrationNodeTypes([{ id: 'accent-hidden-key', group: 'text', title: '隐藏', appearance: hidden }])
  assert.equal(hiddenResult.registered.length, 0)
  assert.equal(hiddenResult.errors[0].error, 'bad-appearance')
  assert.equal(hiddenResult.types.length, 0)
  assert.equal(getNodeType('accent-hidden-key'), undefined)

  const symbol = { accent: '#112233' }
  symbol[Symbol('extra')] = true
  const symbolResult = applyOrchestrationNodeTypes([{ id: 'accent-symbol-key', group: 'text', title: '符号', appearance: symbol }])
  assert.equal(symbolResult.registered.length, 0)
  assert.equal(symbolResult.errors[0].error, 'bad-appearance')
  assert.equal(getNodeType('accent-symbol-key'), undefined)

  let read = false
  const getter = {}
  Object.defineProperty(getter, 'accent', {
    enumerable: true,
    get() {
      read = true
      return '#112233'
    },
  })
  const getterResult = applyOrchestrationNodeTypes([{ id: 'accent-getter', group: 'text', title: '取值', appearance: getter }])
  assert.equal(getterResult.registered.length, 0)
  assert.equal(getterResult.errors[0].error, 'bad-appearance')
  assert.equal(read, false)
  assert.equal(getNodeType('accent-getter'), undefined)

  const valid = applyOrchestrationNodeTypes([{ id: 'accent-plain-object', group: 'text', title: '正常', appearance: { accent: '#112233' } }])
  assert.deepEqual(valid.errors, [])
  assert.deepEqual(valid.registered, ['accent-plain-object'])
  assert.equal(getNodeType('accent-plain-object').appearance.accent, '#112233')
})

test('structural config field keys are rejected and domain keys are free for packs', () => {
  const structural = ['id', 'type', 'title', 'body', 'prompt', 'status', 'error', 'role', 'context', 'checks', 'frozen', 'paused', 'data', 'media', 'output', 'folderId', 'dispatch', 'inputHash', 'attempts', 'cards', 'slots', 'subscribe', 'review', 'channel', 'runs', 'x', 'y', 'provider', 'model', 'report', 'collapsed', 'templateId', 'folder', 'thinking']
  structural.forEach((key, index) => {
    const id = `struct-field-${index}`
    const kind = key === 'body' || key === 'frozen' ? 'boolean' : key === 'prompt' ? 'number' : 'string'
    const result = applyOrchestrationNodeTypes([{
      id,
      group: 'text',
      title: '结构',
      configFields: [
        { key: 'takes', label: '条数', kind: 'number' },
        { key, label: '危险', kind },
      ],
    }])
    assert.equal(result.registered.length, 0, key)
    assert.equal(result.types.length, 0, key)
    assert.equal(result.errors.length, 1, key)
    assert.equal(result.errors[0].index, 0, key)
    assert.equal(result.errors[0].id, id, key)
    assert.equal(result.errors[0].error, 'bad-config', key)
    assert.equal(getNodeType(id), undefined, key)

    const published = registerNodeType({
      id: `direct-struct-${index}`,
      group: 'text',
      labelKey: '直接',
      configFields: [
        { key: 'takes', label: '条数', kind: 'number' },
        { key, label: '危险', kind },
      ],
    })
    assert.equal(published.labelKey, '直接', key)
    assert.equal(Object.hasOwn(published, 'configFields'), false, key)
    assert.equal(Object.hasOwn(getNodeType(`direct-struct-${index}`), 'configFields'), false, key)
  })

  const mixed = applyOrchestrationNodeTypes([
    { id: 'struct-bad', group: 'text', title: '坏', configFields: [{ key: 'body', label: '正文', kind: 'boolean' }] },
    { id: 'struct-safe', group: 'text', title: '好', configFields: [{ key: 'takes', label: '条数', kind: 'number' }] },
  ])
  assert.deepEqual(mixed.registered, ['struct-safe'])
  assert.equal(mixed.errors.length, 1)
  assert.equal(mixed.errors[0].id, 'struct-bad')
  assert.equal(mixed.errors[0].error, 'bad-config')
  assert.equal(mixed.types.some((item) => item.id === 'struct-bad'), false)
  assert.equal(getNodeType('struct-bad'), undefined)
  assert.equal(getNodeType('struct-safe').configFields[0].key, 'takes')
  assert.equal(mixed.types.find((item) => item.id === 'struct-safe').configFields[0].key, 'takes')

  const domainBatch = applyOrchestrationNodeTypes([
    {
      id: 'domain-media-fields',
      group: 'text',
      title: '领域参数',
      configFields: [
        { key: 'duration', label: '时长', kind: 'number' },
        { key: 'aspectRatio', label: '比例', kind: 'string' },
        { key: 'resolution', label: '分辨率', kind: 'string' },
        { key: 'quality', label: '画质', kind: 'string' },
      ],
    },
  ])
  assert.deepEqual(domainBatch.errors, [])
  assert.deepEqual(domainBatch.registered, ['domain-media-fields'])
  assert.deepEqual(getNodeType('domain-media-fields').configFields.map((field) => field.key), ['duration', 'aspectRatio', 'resolution', 'quality'])
  const directDuration = registerNodeType({
    id: 'direct-duration',
    group: 'text',
    labelKey: '时长',
    configFields: [
      { key: 'takes', label: '条数', kind: 'number' },
      { key: 'duration', label: '时长', kind: 'number' },
    ],
  })
  assert.equal(directDuration.labelKey, '时长')
  assert.deepEqual(directDuration.configFields.map((field) => field.key), ['takes', 'duration'])
  assert.deepEqual(getNodeType('direct-duration').configFields.map((field) => field.key), ['takes', 'duration'])
})

test('registerNodeType rejects a bad accent without registering that id', () => {
  assert.throws(
    () => registerNodeType({ id: 'bad-accent-direct', group: 'text', appearance: { accent: 'red' } }),
    (error) => error instanceof Error && error.message === 'bad-appearance',
  )
  assert.equal(getNodeType('bad-accent-direct'), undefined)
  const plain = registerNodeType({ id: 'plain-accent-direct', group: 'text', labelKey: '普通' })
  assert.equal(plain.id, 'plain-accent-direct')
  assert.equal(Object.hasOwn(plain, 'appearance'), false)
  assert.equal(getNodeType('plain-accent-direct').labelKey, '普通')
  const valid = registerNodeType({ id: 'good-accent-direct', group: 'text', appearance: { accent: '#112233' } })
  assert.equal(valid.appearance.accent, '#112233')
  assert.equal(getNodeType('good-accent-direct').appearance.accent, '#112233')
  registerNodeType({ id: 'kept-accent-direct', group: 'text', labelKey: '保留', appearance: { accent: '#abcdef' } })
  assert.throws(
    () => registerNodeType({ id: 'kept-accent-direct', group: 'text', labelKey: '替换', appearance: { accent: 'red' } }),
    (error) => error instanceof Error && error.message === 'bad-appearance',
  )
  assert.equal(getNodeType('kept-accent-direct').labelKey, '保留')
  assert.equal(getNodeType('kept-accent-direct').appearance.accent, '#abcdef')
})

test('a declared accent roundtrips while an invalid saved declaration stays blocked and cannot reimport', () => {
  const applied = applyOrchestrationNodeTypes([{
    id: 'accent-export-read',
    group: 'text',
    title: '强调',
    appearance: { accent: '#112233' },
  }])
  assert.deepEqual(applied.errors, [])
  assert.deepEqual(applied.registered, ['accent-export-read'])
  const project = normalizeProject({
    id: 'projectaccentread',
    title: '导出',
    nodeTypes: applied.types,
    nodes: [{ id: 'card-1', type: 'accent-export-read', title: '一张' }],
    edges: [],
  })
  const file = exportOrchestration(project)
  assert.deepEqual(file.nodeTypes.find((item) => item.id === 'accent-export-read').appearance, { accent: '#112233' })
  const back = readOrchestration(file)
  assert.equal(back.ok, true)
  assert.deepEqual(back.nodeTypes.find((item) => item.id === 'accent-export-read').appearance, { accent: '#112233' })
  const parsed = readOrchestration(JSON.stringify(file))
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.nodeTypes.find((item) => item.id === 'accent-export-read').appearance, { accent: '#112233' })
  const again = applyOrchestrationNodeTypes(parsed.nodeTypes)
  assert.deepEqual(again.errors, [])
  assert.equal(getNodeType('accent-export-read').appearance.accent, '#112233')

  const unowned = exportOrchestration({
    title: '推断',
    nodes: [{ id: 'card-2', type: 'accent-export-read', title: '二张' }],
    edges: [],
  })
  assert.equal(unowned.nodeTypes, undefined)
  const unownedBack = readOrchestration(JSON.stringify(unowned))
  assert.equal(resolveNodeType('accent-export-read', unownedBack), undefined)
  assert.deepEqual(validateProjectConfig(unownedBack), { ok: false, error: 'unknown-node-type', detail: 'accent-export-read' })

  const bad = applyOrchestrationNodeTypes([{
    id: 'accent-export-bad',
    group: 'text',
    title: '坏',
    appearance: { accent: 'red' },
  }])
  assert.equal(bad.registered.length, 0)
  assert.equal(bad.types.length, 0)
  assert.equal(bad.errors[0].error, 'bad-appearance')
  assert.equal(getNodeType('accent-export-bad'), undefined)
  const badProject = normalizeProject({
    id: 'projectaccentbad1',
    title: '坏',
    nodeTypes: [{ id: 'accent-export-bad', group: 'text', title: '坏', appearance: { accent: 'red' } }],
    nodes: [{ id: 'bad-1', type: 'accent-export-bad', title: '坏' }],
    edges: [],
  })
  const badFile = exportOrchestration(badProject)
  assert.deepEqual(badFile.nodeTypes, [{ id: 'accent-export-bad', group: 'text', title: '坏', appearance: { accent: 'red' } }])
  assert.equal(badProject.nodeTypeErrors[0].error, 'bad-appearance')
  assert.equal(badProject.nodes[0].status, 'error')
  assert.equal(badProject.nodes[0].error, 'unknown-node-type')
  assert.equal(resolveNodeType('accent-export-bad', badProject), undefined)
  const rejected = applyOrchestrationNodeTypes(readOrchestration(JSON.stringify(badFile)).nodeTypes, { atomic: true })
  assert.equal(rejected.errors[0].error, 'bad-appearance')
  assert.deepEqual(rejected.registered, [])
  assert.deepEqual(rejected.types, [])
  assert.equal(getNodeType('accent-export-bad'), undefined)
  const inferredBad = exportOrchestration({
    title: '坏',
    nodes: [{ id: 'bad-2', type: 'accent-export-bad', title: '坏' }],
    edges: [],
  })
  assert.equal((inferredBad.nodeTypes || []).some((item) => item.id === 'accent-export-bad' || item.appearance?.accent === 'red'), false)
})

test('registerNodeType rejects an appearance object with any key besides accent', () => {
  assert.throws(
    () => registerNodeType({ id: 'accent-extra-note', group: 'text', appearance: { accent: '#112233', note: 'x' } }),
    (error) => error instanceof Error && error.message === 'bad-appearance',
  )
  assert.equal(getNodeType('accent-extra-note'), undefined)
  const valid = registerNodeType({ id: 'accent-only-accent', group: 'text', appearance: { accent: '#112233' } })
  assert.deepEqual(valid.appearance, { accent: '#112233' })
  assert.deepEqual(getNodeType('accent-only-accent').appearance, { accent: '#112233' })
  assert.throws(
    () => registerNodeType({ id: 'accent-bad-hex', group: 'text', appearance: { accent: 'red' } }),
    (error) => error instanceof Error && error.message === 'bad-appearance',
  )
  assert.equal(getNodeType('accent-bad-hex'), undefined)
})

test('a text declaration admits a runtime-listed executor and rejects an unlisted custom name', () => {
  const listed = applyOrchestrationNodeTypes([{
    id: 'join-note', group: 'text', title: '拼接', executor: 'join-sources', autoRun: true,
  }], { executors: ['join-sources'] })
  assert.deepEqual(listed.errors, [])
  assert.equal(getNodeType('join-note').executor, 'join-sources')
  assert.equal(getNodeType('join-note').executable, true)
  assert.equal(getNodeType('join-note').autoRun, true)
  assert.equal(listed.types.find((item) => item.id === 'join-note').executor, 'join-sources')

  const missing = applyOrchestrationNodeTypes([{
    id: 'missing-join', group: 'text', executor: 'join-sources', autoRun: true,
  }], { executors: ['other-engine'] })
  assert.equal(missing.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('missing-join'), undefined)

  const cold = applyOrchestrationNodeTypes([{
    id: 'cold-join', group: 'text', executor: 'join-sources', autoRun: true,
  }])
  assert.equal(cold.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('cold-join'), undefined)

  const replay = applyOrchestrationNodeTypes([{
    id: 'join-note', group: 'text', title: '拼接', autoRun: true,
  }])
  assert.deepEqual(replay.errors, [])
  assert.equal(getNodeType('join-note').executor, 'join-sources')

  const omitted = applyOrchestrationNodeTypes([{
    id: 'join-note', group: 'text', title: '拼接', executor: 'join-sources', autoRun: true,
  }], { executors: ['other-engine'] })
  assert.equal(omitted.errors[0].error, 'bad-executor')
  assert.equal(omitted.registered.length, 0)
  assert.equal(getNodeType('join-note').executor, 'join-sources')

  const marked = applyOrchestrationNodeTypes([{
    id: 'marked-join', group: 'text', executor: 'join-sources', admitted: true, autoRun: true,
  }], { executors: ['other-engine'] })
  assert.equal(marked.errors[0].error, 'bad-executor')
  assert.equal(getNodeType('marked-join'), undefined)

  const media = applyOrchestrationNodeTypes([{
    id: 'media-join', group: 'media', executor: 'join-sources', autoRun: true,
  }], { executors: ['join-sources'] })
  assert.equal(media.errors.length, 0)
  assert.equal(getNodeType('media-join').executor, 'join-sources')
})

