import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { registerNodeTypeScoped } from '../src/node-types.js'
import { selectTypeSkills, matchTaskSkills } from '../src/canvas/type-skills.js'
import { applyOrchestrationNodeTypes } from '../src/workflow/node-type-template.js'

const catalog = [
  { name: 'script', description: '写剧本' },
  { name: 'image', description: '生图' },
  { name: 'video', description: '生视频' },
  { name: 'direction', description: '导演' },
]

test('selectTypeSkills keeps assignment order and falls back to the type name', () => {
  assert.deepEqual(selectTypeSkills(catalog, ['script'], {}), ['script'])
  assert.deepEqual(selectTypeSkills(catalog, ['video', 'outline', 'script', 'script'], {}), ['video', 'script'])
  assert.deepEqual(selectTypeSkills(catalog, ['script'], { script: ['direction', 'missing', 'direction'] }), ['direction'])
  assert.deepEqual(selectTypeSkills(catalog, ['image', 'script'], { image: ['video', 'nope'] }), ['video', 'script'])
  assert.deepEqual(selectTypeSkills(catalog, ['script'], { script: [] }), [])
  assert.deepEqual(selectTypeSkills([], ['script'], {}), [])
})

test('selectTypeSkills falls back to the group skill only when the type has no assignment and no same-name skill', () => {
  const removeText = registerNodeTypeScoped({ id: 'group-beat', group: 'text' })
  const removeMedia = registerNodeTypeScoped({ id: 'still-frame', group: 'media' })
  const removeConfig = registerNodeTypeScoped({ id: 'shot-spec', group: 'config' })
  const grouped = [...catalog, { name: 'text', description: '文本' }, { name: 'media', description: '媒体' }, { name: 'config', description: '配置' }]
  try {
    assert.deepEqual(selectTypeSkills(grouped, ['group-beat'], {}), ['text'])
    assert.deepEqual(selectTypeSkills(grouped, ['still-frame'], {}), ['media'])
    assert.deepEqual(selectTypeSkills(grouped, ['shot-spec'], {}), ['config'])
    assert.deepEqual(selectTypeSkills(grouped, ['record'], {}), ['text'])
    assert.deepEqual(selectTypeSkills(grouped, ['group-beat'], { 'group-beat': ['direction'] }), ['direction'])
    assert.deepEqual(selectTypeSkills(grouped, ['group-beat'], { 'group-beat': ['missing'] }), [])
    assert.deepEqual(selectTypeSkills(grouped, ['group-beat'], { 'group-beat': [] }), [])
    assert.deepEqual(selectTypeSkills([...grouped, { name: 'group-beat', description: '分场' }], ['group-beat'], {}), ['group-beat'])
    assert.deepEqual(selectTypeSkills(catalog, ['group-beat', 'record'], {}), [])
    assert.deepEqual(selectTypeSkills(grouped, ['script', 'group-beat'], {}), ['script', 'text'])
  } finally {
    removeText()
    removeMedia()
    removeConfig()
  }
})

test('selectTypeSkills resolves group fallback in the owning project and preserves three-argument compatibility', () => {
  const id = 'project-skill-type'
  const grouped = [{ name: 'text' }, { name: 'config' }, { name: 'chosen' }]
  const textType = applyOrchestrationNodeTypes([{ id, group: 'text' }], { executors: [], atomic: true })
  const configType = applyOrchestrationNodeTypes([{ id, group: 'config' }], { executors: [], atomic: true })
  assert.deepEqual(textType.errors, [])
  assert.deepEqual(configType.errors, [])
  const a = { nodeTypes: textType.types }
  const b = { nodeTypes: configType.types }
  assert.deepEqual(selectTypeSkills(grouped, [id], {}, a), ['text'])
  assert.deepEqual(selectTypeSkills(grouped, [id], {}, b), ['config'])
  assert.deepEqual(selectTypeSkills(grouped, [id], {}), ['config'])
  assert.deepEqual(selectTypeSkills(grouped, [id], {}, { nodeTypes: [] }), [])
  assert.deepEqual(selectTypeSkills(grouped, [id], { [id]: ['chosen'] }, a), ['chosen'])
  assert.deepEqual(selectTypeSkills([...grouped, { name: id }], [id], {}, a), [id])
  assert.deepEqual(selectTypeSkills(grouped, [id], { [id]: [] }, a), [])
  assert.deepEqual(selectTypeSkills(grouped, [id], { [id]: [], 'group:text': ['chosen'] }, a), [])
})

test('description matching requires multiple task terms and ranks deterministically in English and Chinese', () => {
  const skills = [{ name: 'release-review', description: 'deployment release risk analysis' }, { name: 'irrelevant', description: 'write text with an agent' }, { name: 'release-plan', description: 'release planning' }, { name: 'visual-audit', description: '检查镜头构图，评估画面质量' }]
  assert.deepEqual(matchTaskSkills(skills, 'Analyze deployment release risk'), ['release-review'])
  assert.deepEqual(matchTaskSkills(skills, 'write text'), [])
  assert.deepEqual(matchTaskSkills(skills, '检查镜头构图和画面质量'), ['visual-audit'])
  assert.deepEqual(matchTaskSkills([...skills].reverse(), 'Analyze deployment release risk'), ['release-review'])
  assert.deepEqual(matchTaskSkills(skills, 'Create HTML. Do not analyze deployment release risk.'), [])
  assert.deepEqual(matchTaskSkills(skills, '创建HTML；不要检查镜头构图和画面质量。'), [])
  assert.deepEqual(matchTaskSkills(skills, 'Analyze deployment release risk without modifying files.'), ['release-review'])
})

test('role, group and team selectors attach traceable skills to children and executable nodes and round-trip', async () => {
  const h = await openTheater()
  try {
    await h.theater.setControls({ paused: true }, h.sessionId)
    for (const [name, description] of [['planner', 'Planning perspectives'], ['code-review', 'Code review correctness'], ['release-method', 'deployment release risk analysis'], ['group-method', 'Structured transform method'], ['team-method', 'Team coordination method']]) {
      const dir = path.join(h.root, '.agents', 'skills', name)
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n${description}\n`)
    }
    const assignment = { 'role:reviewer': ['code-review'], 'group:text': ['group-method'], 'team:release-team': ['team-method'] }
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      skillAssignments: assignment,
      nodeTypes: [{ id: 'scoped-transform', group: 'text', executor: 'upstream-text', autoRun: true }],
      nodes: [{ id: 'reviewer', type: 'agent', role: 'reviewer' }, { id: 'review', type: 'record' },
        { id: 'planner', type: 'agent', role: 'planner' }, { id: 'plan', type: 'record' },
        { id: 'release-team', type: 'team' }, { id: 'input', type: 'record', body: 'Structured input' }, { id: 'transform', type: 'scoped-transform' }],
      edges: [{ from: 'reviewer', to: 'review', role: 'target' }, { from: 'planner', to: 'plan', role: 'target' }, { from: 'release-team', to: 'reviewer', role: 'source' }, { from: 'input', to: 'transform', role: 'source' }],
    }, '', h.sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    const state = await h.theater.state(h.sessionId)
    const reviewer = state.project.nodes.find((node) => node.id === 'reviewer')
    const planner = state.project.nodes.find((node) => node.id === 'planner')
    const transform = state.project.nodes.find((node) => node.id === 'transform')
    assert.ok(reviewer.skillTrace.some((entry) => entry.name === 'code-review' && entry.source === 'role'))
    assert.ok(reviewer.skillTrace.some((entry) => entry.name === 'team-method' && entry.source === 'team'))
    assert.ok(planner.skillTrace.some((entry) => entry.name === 'planner' && entry.source === 'role'))
    assert.ok(transform.skillTrace.some((entry) => entry.name === 'group-method' && entry.source === 'group'))
    assert.ok(state.project.edges.some((edge) => edge.role === 'skill' && edge.to === 'transform'))
    const exported = await h.theater.exportOrchestration(state.project.id, '', h.sessionId)
    assert.deepEqual(exported.orchestration.skillAssignments, assignment)
    const again = await h.theater.importOrchestration(exported.orchestration, '', h.sessionId)
    assert.equal(again.ok, true, JSON.stringify(again))
    assert.deepEqual(again.project.skillAssignments, assignment)
    assert.deepEqual(again.project.nodes.find((node) => node.id === 'reviewer').collaboration.skillNames, reviewer.collaboration.skillNames)
    const matched = await h.theater.createProject('Match skills', h.sessionId)
    await h.theater.upsertNodes(matched.project.id, [{ id: 'worker', type: 'agent', role: 'developer', body: 'Analyze deployment release risk' }, { id: 'result', type: 'record', upstream: [{ id: 'worker', role: 'target' }] }], h.sessionId)
    const match = (await h.theater.state(h.sessionId)).project.nodes.find((node) => node.id === 'worker')
    assert.ok(match.skillTrace.some((entry) => entry.name === 'release-method' && entry.source === 'match'), JSON.stringify(match.skillTrace))
    assert.deepEqual(h.calls, [])
  } finally { await h.close() }
})

test('standalone and team skill bodies survive export and reimport without the local catalog', async () => {
  const h = await openTheater()
  try {
    await h.theater.setControls({ paused: true }, h.sessionId)
    const methods = [
      { name: 'portable-transform', body: 'Standalone transformation method' },
      { name: 'portable-team-method', body: 'Connected team coordination method' },
    ].map((method) => ({ ...method, body: `---\nname: ${method.name}\ndescription: ${method.body}\n---\n${method.body}\n` }))
    for (const method of methods) {
      const dir = path.join(h.root, '.agents', 'skills', method.name)
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, 'SKILL.md'), method.body)
    }
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      nodeTypes: [{ id: 'portable-transform', group: 'text', executor: 'upstream-text', autoRun: true }],
      nodes: [{ id: 'input', type: 'record', body: 'Input' }, { id: 'transform', type: 'portable-transform' },
        { id: 'team', type: 'team', collaboration: { skillNames: ['portable-team-method'] } }],
      edges: [{ from: 'input', to: 'transform', role: 'source' }],
    }, '', h.sessionId)
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.deepEqual(skillTitles(imported.project, 'transform'), ['portable-transform'])
    const exported = await h.theater.exportOrchestration(imported.project.id, '', h.sessionId)
    assert.deepEqual(exported.orchestration.skillFiles, methods)
    for (const method of methods) await rm(path.join(h.root, '.agents', 'skills', method.name), { recursive: true })
    const replay = await h.theater.importOrchestration(exported.orchestration, '', h.sessionId)
    assert.equal(replay.ok, true, JSON.stringify(replay))
    const exportedAgain = await h.theater.exportOrchestration(replay.project.id, '', h.sessionId)
    const expected = structuredClone(exported.orchestration)
    expected.nodes.find((node) => node.id === 'transform').skillTrace = [{ name: 'portable-transform', source: 'carried' }]
    assert.deepEqual(exportedAgain.orchestration, expected)
    assert.deepEqual(h.calls, [])
  } finally { await h.close() }
})

test('explicit skills replace and clear automatic bindings while manual links and agent group assignment survive', async () => {
  const h = await openTheater()
  try {
    await h.theater.setControls({ paused: true }, h.sessionId)
    await h.theater.updateSettings({ skillMode: 'preset', skillAssignments: {} }, h.sessionId)
    const names = ['method-a', 'method-b', 'manual-method', 'agent-method', 'team-method']
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      skillFiles: names.map((name) => ({ name, body: name + ' instructions' })),
      skillAssignments: { 'role:planner': ['method-a'], 'group:agent': ['agent-method'], 'team:team': ['team-method'] },
      nodes: [{ id: 'worker', type: 'agent', role: 'planner' }, { id: 'result', type: 'record' },
        { id: 'team', type: 'team' }, { id: 'manual', type: 'skill', title: 'manual-method' }],
      edges: [{ from: 'worker', to: 'result', role: 'target' }, { id: 'membership', from: 'team', to: 'worker', role: 'source' },
        { from: 'manual', to: 'worker', role: 'skill' }],
    }, '', h.sessionId)
    const id = imported.project.id
    const state = async () => (await h.theater.state(h.sessionId)).project
    assert.ok(skillTitles(await state(), 'worker').includes('agent-method'))
    await h.theater.assignSkills(id, [{ type: 'role:planner', skills: ['method-b'] }], h.sessionId)
    assert.equal(skillTitles(await state(), 'worker').includes('method-a'), false)
    assert.ok(skillTitles(await state(), 'worker').includes('method-b'))
    await h.theater.assignSkills(id, [{ type: 'role:planner', skills: [] }], h.sessionId)
    assert.equal(skillTitles(await state(), 'worker').includes('method-b'), false)
    await h.theater.disconnect(id, 'membership', h.sessionId)
    assert.deepEqual(skillTitles(await state(), 'worker').sort(), ['agent-method', 'manual-method'])
    const exported = await h.theater.exportOrchestration(id, '', h.sessionId)
    const replay = await h.theater.importOrchestration(exported.orchestration, '', h.sessionId)
    await h.theater.assignSkills(replay.project.id, [{ type: 'group:agent', skills: [] }], h.sessionId)
    assert.deepEqual(skillTitles(await state(), 'worker'), ['manual-method'])
    assert.deepEqual(h.calls, [])
  } finally { await h.close() }
})

test('legacy automatic skill bindings migrate from explicit trace while a manual override remains manual', async () => {
  const h = await openTheater()
  try {
    await h.theater.setControls({ paused: true }, h.sessionId)
    await h.theater.updateSettings({ skillMode: 'preset', skillAssignments: {} }, h.sessionId)
    const imported = await h.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      skillFiles: [{ name: 'method-a', body: 'Legacy method' }, { name: 'method-b', body: 'Replacement method' }],
      skillAssignments: { 'role:planner': ['method-a'] },
      nodes: [{ id: 'worker', type: 'agent', role: 'planner', collaboration: { skillNames: ['method-a'] }, skillTrace: [{ name: 'method-a', source: 'role' }] },
        { id: 'result', type: 'record' }, { id: 'method', type: 'skill', title: 'method-a' }],
      edges: [{ from: 'worker', to: 'result', role: 'target' }, { from: 'method', to: 'worker', role: 'skill' }],
    }, '', h.sessionId)
    await h.theater.assignSkills(imported.project.id, [{ type: 'role:planner', skills: ['method-b'] }], h.sessionId)
    assert.deepEqual(skillTitles((await h.theater.state(h.sessionId)).project, 'worker'), ['method-b'])
    const edge = (await h.theater.state(h.sessionId)).project.edges.find((item) => item.role === 'skill' && item.to === 'worker')
    await h.theater.connect(imported.project.id, edge.from, edge.to, h.sessionId, 'skill')
    const exported = await h.theater.exportOrchestration(imported.project.id, '', h.sessionId)
    assert.equal(exported.orchestration.edges.find((item) => item.id === edge.id).autoSkill, false)
    const replay = await h.theater.importOrchestration(exported.orchestration, '', h.sessionId)
    await h.theater.assignSkills(replay.project.id, [{ type: 'role:planner', skills: [] }], h.sessionId)
    assert.deepEqual(skillTitles((await h.theater.state(h.sessionId)).project, 'worker'), ['method-b'])
  } finally { await h.close() }
})

test('explicit empty skill assignments survive free-mode saves and export/import', async () => {
  const harness = await openTheater()
  try {
    await harness.theater.setControls({ paused: true }, harness.sessionId)
    await harness.theater.updateSettings({ skillMode: 'free', skillAssignments: {} }, harness.sessionId)
    const imported = await harness.theater.importOrchestration({ kind: 'theater-orchestration', version: 1,
      skillFiles: [{ name: 'planner', body: 'Plan the task.' }, { name: 'record', body: 'Write a record.' }],
      nodes: [{ id: 'writer', type: 'agent', role: 'planner' }, { id: 'output', type: 'record' }],
      edges: [{ from: 'writer', to: 'output', role: 'target' }] }, '', harness.sessionId)
    assert.equal(imported.ok, true)
    const assignments = { 'role:planner': [], record: [], 'group:agent': [] }
    await harness.theater.assignSkills(imported.project.id, Object.entries(assignments).map(([type, skills]) => ({ type, skills })), harness.sessionId)
    const project = (await harness.theater.state(harness.sessionId)).project
    assert.deepEqual(skillTitles(project, 'writer'), [])
    assert.deepEqual(project.skillAssignments, assignments)
    const exported = await harness.theater.exportOrchestration(project.id, '', harness.sessionId)
    assert.deepEqual(exported.orchestration.skillAssignments, assignments)
    const replay = await harness.theater.importOrchestration(exported.orchestration, '', harness.sessionId)
    assert.equal(replay.ok, true, JSON.stringify(replay))
    assert.deepEqual(replay.project.skillAssignments, assignments)
    assert.deepEqual(skillTitles(replay.project, 'writer'), [])
  } finally { await harness.close() }
})

test('free mode links the same-name skill, assignments win, and fixed skills stay off', async () => {
  const harness = await openTheater()
  const { theater, sessionId } = harness
  const removeAltType = registerNodeTypeScoped({ id: 'alt-card', group: 'config' })
  try {
    for (const [name, desc] of [['record', '写记录'], ['alt-a', '方法甲'], ['alt-b', '方法乙']]) {
      const dir = path.join(harness.root, '.agents', 'skills', name)
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n${desc}\n`)
    }
    harness.extensions.registerWorkflowCapability({ id: 'fixed-skills', title: 'Fixed skills' }, {
      matches: (project) => project?.title === '固定技能',
      status: () => ({ status: 'idle', controls: [] }),
      async control() { return { ok: true } },
      policy: () => ({ fixedSkills: true, managed: true, concurrency: 0 }),
    })
    harness.extensions.registerWorkflowCapability({ id: 'free-schedule', title: 'Free schedule' }, {
      matches: (project) => project?.title === '自由调度',
      status: () => ({ status: 'idle', controls: [] }),
      async control() { return { ok: true } },
      policy: () => ({ managed: true, concurrency: 0 }),
    })
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, sessionId)
    await theater.setControls({ paused: true }, sessionId)

    const sameName = await theater.createProject('同名技能', sessionId)
    await theater.upsertNode(sameName.activeProjectId, { id: 'writerone01', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(sameName.activeProjectId, {
      id: 'scriptone01', type: 'record', title: '记录', upstream: [{ id: 'writerone01', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, sameName.activeProjectId, 'writerone01'), ['record'])

    await theater.updateSettings({
      skillMode: 'free',
      skillAssignments: { record: ['alt-a', 'not-a-skill', 'alt-a'] },
    }, sessionId)
    const assigned = await theater.createProject('指定优先', sessionId)
    await theater.upsertNode(assigned.activeProjectId, { id: 'writertwo01', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(assigned.activeProjectId, {
      id: 'scripttwo01', type: 'record', title: '记录', upstream: [{ id: 'writertwo01', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, assigned.activeProjectId, 'writertwo01'), ['alt-a'])

    await theater.updateSettings({
      skillMode: 'preset',
      skillAssignments: { record: ['alt-b', 'missing-skill'] },
    }, sessionId)
    const preset = await theater.createProject('只按指定', sessionId)
    await theater.upsertNode(preset.activeProjectId, { id: 'writerpreset', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(preset.activeProjectId, {
      id: 'scriptpreset', type: 'record', title: '记录', upstream: [{ id: 'writerpreset', role: 'target' }],
    }, sessionId)
    await theater.upsertNode(preset.activeProjectId, {
      id: 'imagepreset1', type: 'alt-card', title: '卡片', upstream: [{ id: 'writerpreset', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, preset.activeProjectId, 'writerpreset'), ['alt-b'])

    await theater.updateSettings({ skillMode: 'free', skillAssignments: {} }, sessionId)
    const kept = await theater.createProject('已有连线', sessionId)
    await theater.upsertNode(kept.activeProjectId, { id: 'writerthree1', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(kept.activeProjectId, { id: 'customskill1', type: 'skill', title: '用户指定' }, sessionId)
    const connected = await theater.connect(kept.activeProjectId, 'customskill1', 'writerthree1', sessionId, 'skill')
    assert.equal(connected.ok, true, JSON.stringify(connected))
    await theater.upsertNode(kept.activeProjectId, {
      id: 'scriptthree1', type: 'record', title: '记录', upstream: [{ id: 'writerthree1', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, kept.activeProjectId, 'writerthree1'), ['用户指定', 'record'])

    const reviewer = await theater.createProject('评审不接', sessionId)
    await theater.upsertNode(reviewer.activeProjectId, { id: 'reviewer0001', type: 'agent', role: 'reviewer', title: '评审' }, sessionId)
    await theater.upsertNode(reviewer.activeProjectId, {
      id: 'scriptreview', type: 'record', title: '记录', upstream: [{ id: 'reviewer0001', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, reviewer.activeProjectId, 'reviewer0001'), [])

    const fixed = await theater.createProject('固定技能', sessionId)
    await theater.upsertNode(fixed.activeProjectId, { id: 'writerfour01', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(fixed.activeProjectId, {
      id: 'scriptfour01', type: 'record', title: '记录', upstream: [{ id: 'writerfour01', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, fixed.activeProjectId, 'writerfour01'), [])
    await theater.setActive(fixed.activeProjectId, sessionId)
    await theater.updateSettings({ runMode: 'auto', skillMode: 'free' }, sessionId)
    const fixedPass = await theater.state(sessionId)
    assert.notEqual(fixedPass.scheduler.status, 'error', fixedPass.scheduler.error)
    assert.equal(await waitIdle(theater, sessionId, fixed.activeProjectId), true)
    assert.deepEqual(await linkedSkills(theater, sessionId, fixed.activeProjectId, 'writerfour01'), [])

    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, sessionId)
    const scheduled = await theater.createProject('自由调度', sessionId)
    await theater.upsertNode(scheduled.activeProjectId, { id: 'writerfive01', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(scheduled.activeProjectId, { id: 'scriptfive01', type: 'record', title: '记录' }, sessionId)
    const wired = await theater.connect(scheduled.activeProjectId, 'writerfive01', 'scriptfive01', sessionId, 'target')
    assert.equal(wired.ok, true, JSON.stringify(wired))
    assert.deepEqual(await linkedSkills(theater, sessionId, scheduled.activeProjectId, 'writerfive01'), ['record'])
    await theater.setControls({ paused: false }, sessionId)
    await theater.updateSettings({ runMode: 'auto' }, sessionId)
    const linked = await waitForSkill(theater, sessionId, scheduled.activeProjectId, 'writerfive01', 'record')
    assert.deepEqual(linked, ['record'])
    await theater.setControls({ paused: true }, sessionId)
    assert.deepEqual(harness.calls, [])
  } finally {
    removeAltType()
    await harness.close()
  }
})

test('free mode links an explicit skill to a reviewer and not a same-name group skill', async () => {
  const harness = await openTheater()
  const { theater, sessionId } = harness
  const explicitSkill = 'reference-analysis'
  try {
    for (const [name, desc] of [['text', 'group text'], [explicitSkill, 'explicit audit'], ['custom-note', 'same name skill']]) {
      await mkdir(path.join(harness.root, '.agents', 'skills', name), { recursive: true })
      await writeFile(path.join(harness.root, '.agents', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n`)
    }
    await theater.updateSettings({ runMode: 'manual', skillMode: 'free', skillAssignments: {} }, sessionId)
    await theater.setControls({ paused: true }, sessionId)

    const grouped = await theater.createProject('分组同名', sessionId)
    await theater.upsertNode(grouped.activeProjectId, { id: 'writergroup1', type: 'agent', title: '编剧' }, sessionId)
    await theater.upsertNode(grouped.activeProjectId, {
      id: 'outlinegrp01', type: 'record', title: '大纲', upstream: [{ id: 'writergroup1', role: 'target' }],
    }, sessionId)
    assert.deepEqual(await linkedSkills(theater, sessionId, grouped.activeProjectId, 'writergroup1'), ['text'])

    await theater.updateSettings({
      skillMode: 'free',
      skillAssignments: { record: [explicitSkill] },
    }, sessionId)
    const reviewer = await theater.createProject('评审显式技能', sessionId)
    await theater.upsertNode(reviewer.activeProjectId, { id: 'reviewerout1', type: 'agent', role: 'reviewer', title: '评审' }, sessionId)
    await theater.upsertNode(reviewer.activeProjectId, {
      id: 'outlineout01', type: 'record', title: '大纲', upstream: [{ id: 'reviewerout1', role: 'target' }],
    }, sessionId)
    const linked = await linkedSkills(theater, sessionId, reviewer.activeProjectId, 'reviewerout1')
    assert.deepEqual(linked, [explicitSkill])
    assert.equal(linked.includes('text'), false)
  } finally {
    await harness.close()
  }
})

function skillTitles(view, writerId) {
  const titles = new Map((view.nodes || []).map((node) => [node.id, node.title]))
  return (view.edges || []).filter((edge) => edge.role === 'skill' && edge.to === writerId).map((edge) => titles.get(edge.from))
}

async function linkedSkills(theater, sessionId, projectId, writerId) {
  const view = await theater.tool('get_project', { projectId }, sessionId)
  assert.equal(view.ok, true, JSON.stringify(view))
  return skillTitles(view, writerId)
}

async function waitForSkill(theater, sessionId, projectId, writerId, title) {
  const start = Date.now()
  let latest = []
  while (Date.now() - start < 4000) {
    latest = await linkedSkills(theater, sessionId, projectId, writerId)
    if (latest.includes(title)) return latest
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
  return latest
}

async function waitIdle(theater, sessionId, projectId) {
  const start = Date.now()
  while (Date.now() - start < 4000) {
    const status = await theater.workflowStatus(projectId, sessionId)
    if (status.scheduler?.status === 'idle') return true
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return false
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-type-skills-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const calls = []
  const store = createStore({})
  await store.snapshot()
  const session = { id: 'lead-session', session: { header: { cwd: root, agentPreset: 'theater' } } }
  const agents = new Map([[session.id, session]])
  const ctx = {
    agents: { get: (id) => agents.get(id) },
    get(name) {
      if (name === 'agents') return ctx.agents
      if (name === 'llm') {
        return {
          async *stream() {
            calls.push('stream')
            throw new Error('skill picker must not call the model')
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'mock', model: 'mock-text' }) }
      return undefined
    },
  }
  const extensions = createExtensions()
  const theater = createTheater(ctx, store, extensions)
  return {
    theater,
    extensions,
    calls,
    root,
    sessionId: session.id,
    async close() {
      await theater.dispose().catch(() => {})
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}
