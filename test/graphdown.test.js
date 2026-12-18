import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { toolDefinition } from '../index.js'
import { autoReadyIds, normalizeProject } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { GRAPHDOWN_GUIDE, compileGraphdownToOrchestration, decompileOrchestrationToGraphdown } from '../src/canvas/graphdown.js'
import { compilePythonToOrchestration, decompileOrchestrationToPython } from '../src/canvas/python-dsl.js'
import { validateGraphTopology } from '../src/workflow/graph-admission.js'
import { readOrchestration } from '../src/workflow/orchestration.js'
import { validateProjectConfig } from '../src/workflow/templates.js'

const FENCE = '```'

const DELIVERY = `---
canvas: Feature Delivery Swarm
thinking: high
loop: 2
auto_run: false
skills:
  group:text: []
  group:agent: []
  role:planner: [architecture]
---

## types
- spec-card [text, #336699, SPEC] "Spec Card" (layout: stack, auto_run: false):
    phase: enum(draft, verified) -> badge "Phase"
    coverage: number(0..100) -> progress "Coverage"
    tags: list(string(80), max=32) -> list "Tags"
    meta.title: string(120) -> kv "Metadata"
    meta.owner: string(60)
    body -> markdown "Specification"
- audit-card [text, #B86B35, QA] "Audit Report" (layout: grid, auto_run: false):
    output.checks -> table "Checks"
    data.screenshot -> image "Screenshot"
    body -> markdown "Findings"

## edges
- design-basis: source [#336699, solid] "Design Basis"

## roles
- visual-auditor < reviewer [edit_node, glob, read_file, read_image] "Visual Auditor":
    Inspect real files and screenshots; report reproducible defects and unverified gaps.

## graph
brief:record "Task Brief"

@team crew "Core Swarm" [inputs: brief, folder] {
  (arch:planner "Architect" + spec_critic:writer "Critic") => spec:spec-card "Implementation Spec"
  spec --design-basis--> builder:developer "Builder" (reuse, seq) => [impl:record "Impl Summary", test_notes:record "Test Notes"]
  [spec, impl, test_notes] -> auditor:visual-auditor "Auditor" => audit:audit-card "Audit Report"
  audit -.feedback.-> [arch, builder]
}
## @brief

Open the delivery.
### Subheading
kept verbatim

${FENCE}text
## @builder
not a real section
${FENCE}

## @arch

Read workspace files and write a concrete implementation spec.

## @spec_critic

Tighten edge cases and acceptance criteria in the spec.

## @builder [checks: git status; git diff]

Implement the feature and write tests, then record implementation summary and test notes.

## @auditor

Verify files, test output, and screenshots. Write findings and structured output.checks.

## @spec (data)

{"phase":"draft","coverage":40,"tags":["alpha"],"meta":{"title":"Spec title","owner":"Ada"}}
`

const POTETO = `---
canvas: Poteto swarm
thinking: low
---

## types
- look-spec [config, #7E6AA8, LOOK] "Look Spec"
- shot-frame [media, #4E8A6E, SHOT] "Shot Frame" (layout: stack, auto_run: false):
    output.media_url -> media "Frame"

## edges
- style-ref: source [#7E6AA8, dashed] "Style Ref"
- format-ref: source [#5A7EA8, dotted] "Format Ref"
- identity-ref: source [#B86B35, solid] "Identity Ref"
- prev-ref: source [#4E8A6E, solid] "Prev Ref"

## graph
look:look-spec "Look"
who:record "Rider" (frozen)
prior:shot-frame "Prior" (frozen)
@for s in [core, runtime, client, workflow] {
  scout_{s}:split_writer "Scout {s}" => shot_{s}:shot-frame "Shot {s}"
  look --style-ref--> shot_{s}
  look --format-ref--> shot_{s}
  who --identity-ref--> shot_{s}
  prior --prev-ref--> shot_{s}
}
@for n in 1..3 {
  beat_{n}:record "Beat {n}"
}

## @scout_{s}

Watch the {s} lane.
### Lane notes
Shared template.

## @scout_core

Core override.

## @shot_{s}

Frame the {s} lane.
`

const REVIEW = `---
canvas: Review folders
auto_run: true
review_loop:
  max_rounds: 3
  workers: [maker]
  reviews: [made]
  record: notes
  require_acceptance: false
---

## graph
@folder group "First group" {
  maker:developer "Maker" => made:record "Made"
  notes:record "Notes"
}
@folder packed "Packed" (collapsed) {
  seed:record "Seed" (frozen)
}

## @notes

Review notes stay here.
`

function lineOf(source, needle) {
  const index = source.indexOf(needle)
  assert.notEqual(index, -1, needle)
  return source.slice(0, index).split('\n').length
}

function nodeBy(orchestration, id) {
  return orchestration.nodes.find((node) => node.id === id)
}

function hasEdge(orchestration, from, to, role, type = '') {
  return orchestration.edges.some((edge) => edge.from === from && edge.to === to && (edge.role || '') === role && (edge.type || '') === type)
}

function fieldOf(type, key) {
  return type.configFields.find((field) => field.key === key)
}

function cardField(type, display, label) {
  return type.card.fields.find((field) => field.display === display && field.label === label)
}

function idsOf(list) {
  return (list || []).map((item) => item.id).sort()
}

function nodeSignature(orchestration) {
  return (orchestration.nodes || []).map((node) => ({
    id: node.id,
    type: node.type,
    role: node.role || '',
    title: node.title || '',
    folderId: node.folderId || '',
    dispatch: node.dispatch || '',
    thinking: node.thinking || '',
    provider: node.provider || '',
    model: node.model || '',
    frozen: node.frozen === true,
    collapsed: node.collapsed === true,
    useUpstream: node.useUpstream === false ? false : null,
    body: node.body || '',
    prompt: node.prompt || '',
    checks: node.checks || [],
    data: node.data && Object.keys(node.data).length ? node.data : null,
    context: node.context || null,
  })).sort((left, right) => left.id.localeCompare(right.id))
}

function edgeSignature(orchestration) {
  return (orchestration.edges || []).map((edge) => ({
    from: edge.from,
    to: edge.to,
    role: edge.role || '',
    type: edge.type || '',
    priority: edge.priority ?? null,
    loopLimit: edge.loopLimit ?? null,
  })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
}

function semantic(orchestration) {
  return {
    title: orchestration.title || '',
    autoRun: orchestration.autoRun === true ? true : orchestration.autoRun === false ? false : null,
    workflow: orchestration.workflow || null,
    skillAssignments: orchestration.skillAssignments || null,
    nodeTypes: orchestration.nodeTypes?.length ? orchestration.nodeTypes : null,
    edgeTypes: orchestration.edgeTypes?.length ? orchestration.edgeTypes : null,
    agentRoles: orchestration.agentRoles?.length ? orchestration.agentRoles : null,
    nodes: nodeSignature(orchestration),
    edges: edgeSignature(orchestration),
  }
}

function expectFailure(result, line, pattern) {
  assert.equal(result.ok, false)
  assert.equal(result.error, 'graphdown-error')
  assert.equal(result.line, line)
  assert.equal(Number.isInteger(result.col) && result.col >= 0, true)
  assert.match(result.detail, pattern)
}

async function expectValid(result) {
  assert.equal(result.ok, true, result.detail || result.error)
  const read = readOrchestration(result.orchestration)
  assert.equal(read.ok, true, read.detail)
  const config = validateProjectConfig(structuredClone(result.orchestration))
  assert.equal(config.ok, true, config.detail)
  const topology = validateGraphTopology(result.orchestration)
  assert.equal(topology.ok, true, topology.detail)
  const project = normalizeProject(structuredClone(result.orchestration))
  assert.equal(project.nodes.length, result.orchestration.nodes.length)
  return project
}

async function roundTrip(orchestration) {
  const viaGraphdown = await compileGraphdownToOrchestration(decompileOrchestrationToGraphdown(orchestration))
  await expectValid(viaGraphdown)
  const viaPython = await compilePythonToOrchestration(decompileOrchestrationToPython(orchestration))
  await expectValid(viaPython)
  const pythonViaGraphdown = await compileGraphdownToOrchestration(decompileOrchestrationToGraphdown(viaPython.orchestration))
  await expectValid(pythonViaGraphdown)
  assert.deepEqual(semantic(viaGraphdown.orchestration), semantic(orchestration))
  assert.deepEqual(semantic(viaPython.orchestration), semantic(orchestration))
  assert.deepEqual(semantic(pythonViaGraphdown.orchestration), semantic(orchestration))
}

test('guide documents Graphdown constructs', () => {
  for (const pattern of [/## types/, /## edges/, /## roles/, /## graph/, /@team/, /@for/, /-\.feedback\.->/, /=>/, /## @/, /patch_nodes/]) {
    assert.match(GRAPHDOWN_GUIDE, pattern)
  }
})

test('feature delivery swarm compiles declarations, collaboration, sequential outputs, feedback, and verbatim bodies', async () => {
  const result = await compileGraphdownToOrchestration(DELIVERY, { filename: 'delivery.gd.md' })
  await expectValid(result)
  const orchestration = result.orchestration
  const specType = orchestration.nodeTypes.find((item) => item.id === 'spec-card')
  const auditType = orchestration.nodeTypes.find((item) => item.id === 'audit-card')
  assert.equal(orchestration.title, 'Feature Delivery Swarm')
  assert.equal(orchestration.autoRun, false)
  assert.deepEqual(orchestration.workflow, { enabled: true, mode: 'loop', maxRounds: 2 })
  assert.deepEqual(orchestration.skillAssignments, { 'group:text': [], 'group:agent': [], 'role:planner': ['architecture'] })
  assert.equal(specType.group, 'text')
  assert.equal(specType.autoRun, false)
  assert.equal(specType.title, 'Spec Card')
  assert.deepEqual(specType.appearance, { accent: '#336699', mark: 'SPEC' })
  assert.equal(specType.card.version, 1)
  assert.equal(specType.card.layout, 'stack')
  assert.deepEqual(fieldOf(specType, 'phase').values, ['draft', 'verified'])
  assert.equal(fieldOf(specType, 'phase').kind, 'enum')
  assert.deepEqual(cardField(specType, 'badge', 'Phase').path, ['data', 'phase'])
  assert.equal(fieldOf(specType, 'coverage').min, 0)
  assert.equal(fieldOf(specType, 'coverage').max, 100)
  assert.equal(fieldOf(specType, 'coverage').kind, 'number')
  assert.deepEqual(cardField(specType, 'progress', 'Coverage').path, ['data', 'coverage'])
  assert.equal(fieldOf(specType, 'tags').kind, 'list')
  assert.equal(fieldOf(specType, 'tags').maxItems, 32)
  assert.deepEqual(fieldOf(specType, 'tags').items, { kind: 'string', maxLength: 80 })
  assert.deepEqual(cardField(specType, 'list', 'Tags').path, ['data', 'tags'])
  assert.equal(fieldOf(specType, 'meta').kind, 'object')
  assert.deepEqual(fieldOf(specType, 'meta').fields.map((field) => ({ key: field.key, kind: field.kind, maxLength: field.maxLength })), [
    { key: 'title', kind: 'string', maxLength: 120 },
    { key: 'owner', kind: 'string', maxLength: 60 },
  ])
  assert.deepEqual(cardField(specType, 'kv', 'Metadata').path, ['data', 'meta'])
  assert.deepEqual(cardField(specType, 'markdown', 'Specification').path, ['body'])
  assert.equal(auditType.card.layout, 'grid')
  assert.deepEqual(cardField(auditType, 'table', 'Checks').path, ['output', 'checks'])
  assert.deepEqual(cardField(auditType, 'image', 'Screenshot').path, ['data', 'screenshot'])
  assert.deepEqual(cardField(auditType, 'markdown', 'Findings').path, ['body'])
  assert.deepEqual(orchestration.edgeTypes[0], { id: 'design-basis', label: 'Design Basis', role: 'source', accent: '#336699', pattern: 'solid' })
  assert.equal(orchestration.agentRoles[0].id, 'visual-auditor')
  assert.equal(orchestration.agentRoles[0].base, 'reviewer')
  assert.equal(orchestration.agentRoles[0].label, 'Visual Auditor')
  assert.deepEqual(orchestration.agentRoles[0].tools, ['edit_node', 'glob', 'read_file', 'read_image'])
  assert.match(orchestration.agentRoles[0].instructions, /Inspect real files/)
  assert.equal(nodeBy(orchestration, 'crew').type, 'team')
  assert.equal(nodeBy(orchestration, 'crew').title, 'Core Swarm')
  assert.equal(nodeBy(orchestration, 'crew_folder').type, 'folder')
  for (const id of ['arch', 'spec_critic', 'builder', 'auditor']) {
    assert.equal(nodeBy(orchestration, id).folderId, 'crew_folder')
    assert.equal(nodeBy(orchestration, id).thinking, 'high')
    assert.equal(hasEdge(orchestration, 'crew', id, 'source'), true)
    assert.equal(hasEdge(orchestration, 'brief', id, 'source'), true)
  }
  assert.equal(nodeBy(orchestration, 'arch').role, 'planner')
  assert.equal(nodeBy(orchestration, 'arch').title, 'Architect')
  assert.equal(nodeBy(orchestration, 'spec_critic').role, 'writer')
  assert.equal(nodeBy(orchestration, 'spec_critic').context.includeTarget, true)
  assert.notEqual(nodeBy(orchestration, 'arch').context?.includeTarget, true)
  assert.equal(orchestration.edges.find((edge) => edge.from === 'arch' && edge.to === 'spec' && edge.role === 'target').priority, 20)
  assert.equal(orchestration.edges.find((edge) => edge.from === 'spec_critic' && edge.to === 'spec' && edge.role === 'target').priority, 19)
  assert.equal(nodeBy(orchestration, 'builder').context.session, 'reuse')
  assert.equal(nodeBy(orchestration, 'builder').role, 'developer')
  assert.deepEqual(nodeBy(orchestration, 'builder').checks, ['git status', 'git diff'])
  assert.equal(orchestration.edges.find((edge) => edge.from === 'builder' && edge.to === 'impl' && edge.role === 'target').priority, 20)
  assert.equal(orchestration.edges.find((edge) => edge.from === 'builder' && edge.to === 'test_notes' && edge.role === 'target').priority, 19)
  assert.equal(hasEdge(orchestration, 'spec', 'builder', 'source', 'design-basis'), true)
  assert.equal(hasEdge(orchestration, 'audit', 'arch', 'feedback'), true)
  assert.equal(hasEdge(orchestration, 'audit', 'builder', 'feedback'), true)
  assert.equal(hasEdge(orchestration, 'spec', 'auditor', 'source'), true)
  assert.equal(hasEdge(orchestration, 'impl', 'auditor', 'source'), true)
  assert.equal(hasEdge(orchestration, 'test_notes', 'auditor', 'source'), true)
  assert.equal(hasEdge(orchestration, 'auditor', 'audit', 'target'), true)
  assert.equal(nodeBy(orchestration, 'auditor').role, 'visual-auditor')
  assert.match(nodeBy(orchestration, 'brief').body, /### Subheading\nkept verbatim/)
  assert.match(nodeBy(orchestration, 'brief').body, /## @builder\nnot a real section/)
  assert.doesNotMatch(nodeBy(orchestration, 'builder').body, /not a real section/)
  assert.match(nodeBy(orchestration, 'arch').body, /concrete implementation spec/)
  assert.equal(nodeBy(orchestration, 'spec').type, 'spec-card')
  assert.equal(nodeBy(orchestration, 'spec').data.phase, 'draft')
  assert.equal(nodeBy(orchestration, 'spec').data.coverage, 40)
  assert.deepEqual(nodeBy(orchestration, 'spec').data.tags, ['alpha'])
  assert.equal(nodeBy(orchestration, 'spec').data.meta.title, 'Spec title')
  assert.equal(nodeBy(orchestration, 'spec').data.meta.owner, 'Ada')
  await roundTrip(orchestration)
})

test('poteto fan-out unrolls templates, overrides, split dispatch, and declared edge types', async () => {
  const result = await compileGraphdownToOrchestration(POTETO, { filename: 'poteto.gd.md' })
  await expectValid(result)
  const orchestration = result.orchestration
  const shots = ['core', 'runtime', 'client', 'workflow']
  assert.deepEqual(shots.map((name) => nodeBy(orchestration, `scout_${name}`).dispatch), ['split', 'split', 'split', 'split'])
  assert.equal(shots.every((name) => nodeBy(orchestration, `scout_${name}`).role === 'writer' && nodeBy(orchestration, `scout_${name}`).thinking === 'low'), true)
  assert.equal(nodeBy(orchestration, 'scout_core').title, 'Scout core')
  assert.match(nodeBy(orchestration, 'scout_core').body, /Core override/)
  assert.doesNotMatch(nodeBy(orchestration, 'scout_core').body, /Watch the/)
  assert.match(nodeBy(orchestration, 'scout_runtime').body, /Watch the runtime lane\./)
  assert.match(nodeBy(orchestration, 'scout_runtime').body, /### Lane notes/)
  assert.match(nodeBy(orchestration, 'shot_client').prompt, /Frame the client lane\./)
  assert.equal(nodeBy(orchestration, 'shot_client').type, 'shot-frame')
  assert.equal(nodeBy(orchestration, 'who').frozen, true)
  assert.equal(nodeBy(orchestration, 'prior').frozen, true)
  assert.equal(nodeBy(orchestration, 'prior').type, 'shot-frame')
  for (const name of shots) {
    const incoming = orchestration.edges.filter((edge) => edge.to === `shot_${name}`)
    assert.deepEqual(incoming.map((edge) => edge.type || edge.role).sort(), ['format-ref', 'identity-ref', 'prev-ref', 'style-ref', 'target'])
    assert.equal(incoming.filter((edge) => edge.type).every((edge) => edge.role === 'source'), true)
  }
  assert.deepEqual(['beat_1', 'beat_2', 'beat_3'].map((id) => nodeBy(orchestration, id).title), ['Beat 1', 'Beat 2', 'Beat 3'])
  await roundTrip(orchestration)
})

test('folders and review loops keep collapsed state and workflow ids', async () => {
  const result = await compileGraphdownToOrchestration(REVIEW, { filename: 'review.gd.md' })
  await expectValid(result)
  const orchestration = result.orchestration
  assert.equal(orchestration.autoRun, true)
  assert.deepEqual(orchestration.workflow, {
    enabled: true,
    maxRounds: 3,
    workerIds: ['maker'],
    reviewIds: ['made'],
    recordId: 'notes',
    requireAcceptance: false,
  })
  assert.equal(nodeBy(orchestration, 'group').type, 'folder')
  assert.equal(nodeBy(orchestration, 'group').title, 'First group')
  assert.notEqual(nodeBy(orchestration, 'group').collapsed, true)
  assert.equal(nodeBy(orchestration, 'packed').collapsed, true)
  assert.equal(nodeBy(orchestration, 'packed').title, 'Packed')
  for (const id of ['maker', 'made', 'notes']) assert.equal(nodeBy(orchestration, id).folderId, 'group')
  assert.equal(nodeBy(orchestration, 'seed').folderId, 'packed')
  assert.equal(nodeBy(orchestration, 'seed').frozen, true)
  assert.equal(nodeBy(orchestration, 'maker').role, 'developer')
  assert.match(nodeBy(orchestration, 'notes').body, /Review notes stay here/)
  assert.equal(hasEdge(orchestration, 'maker', 'made', 'target'), true)
  await roundTrip(orchestration)
})

test('diagnostics reject unsafe and invalid Graphdown', async () => {
  const empty = await compileGraphdownToOrchestration('')
  expectFailure(empty, 1, /empty|missing|graph/i)
  const missing = '---\ncanvas: Bare\n---\n'
  const missingResult = await compileGraphdownToOrchestration(missing)
  expectFailure(missingResult, 1, /graph/i)
  const reserved = `## types
- spec-card [text] "Spec":
    status: string(40)
## graph
item:spec-card "Item"
`
  expectFailure(await compileGraphdownToOrchestration(reserved), lineOf(reserved, 'status: string(40)'), /reserved/i)
  assert.match((await compileGraphdownToOrchestration(reserved)).detail, /object|nest/i)
  const skills = `---
canvas: Bad skills
skills: []
---
## graph
item:record "Item"
`
  expectFailure(await compileGraphdownToOrchestration(skills), lineOf(skills, 'skills: []'), /skill|list|mapping|object|dictionary/i)
  const feedback = `## graph
note:record "Note"
editor:writer "Editor" => draft:record "Draft"
note -.feedback.-> editor
`
  expectFailure(await compileGraphdownToOrchestration(feedback), lineOf(feedback, '-.feedback.->'), /loop|feedback/i)
  const unknownEdge = `## graph
left:record "Left" --unknown-edge--> right:record "Right"
`
  expectFailure(await compileGraphdownToOrchestration(unknownEdge), lineOf(unknownEdge, '--unknown-edge-->'), /unknown|edges/i)
  const unknownType = `## graph
foo:nonexistent-type "Nope"
`
  expectFailure(await compileGraphdownToOrchestration(unknownType), lineOf(unknownType, 'foo:nonexistent-type'), /nonexistent-type|unknown|type/i)
  const names = Array.from({ length: 51 }, (_, index) => `i${String(index).padStart(2, '0')}`)
  const tooMany = `## graph
@for n in [${names.join(', ')}] {
  node_{n}:record "Node"
}
`
  expectFailure(await compileGraphdownToOrchestration(tooMany), lineOf(tooMany, '@for n'), /50/)
  const cycle = `## graph
left:record "Left" -> right:record "Right"
right -> left
`
  expectFailure(await compileGraphdownToOrchestration(cycle), lineOf(cycle, 'right -> left'), /cycle/i)
  const ghost = `## graph
note:record "Note"
## @ghost
missing body
`
  expectFailure(await compileGraphdownToOrchestration(ghost), lineOf(ghost, '## @ghost'), /ghost|unknown|not declared|no node/i)
  const polluted = `## types
- spec-card [text] "Spec":
    __proto__: string(8)
## graph
item:spec-card "Item"
`
  expectFailure(await compileGraphdownToOrchestration(polluted), lineOf(polluted, '__proto__'), /__proto__|prototype|forbidden|unsafe|reserved/i)
})

test('theater_canvas compile_graphdown, export_graphdown, export_python, and patch_nodes', async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'canvas-graphdown-tool-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = rootDir
  const parent = {
    id: 'session-gd-lead',
    session: { id: 'session-gd-lead', header: { id: 'session-gd-lead', cwd: rootDir, agentPreset: 'theater' }, append() {} },
    followup() {},
    steer() {},
  }
  const theater = createTheater({ get: (name) => name === 'agents' ? { get: (id) => id === parent.id ? parent : null } : undefined }, createStore(), createExtensions())
  const tool = toolDefinition(theater)
  try {
    await theater.setControls({ paused: true }, parent.id)
    const before = await tool.execute({ action: 'list_projects' }, { agent: parent })
    const dry = await tool.execute({ action: 'compile_graphdown', code: DELIVERY, dryRun: true }, { agent: parent })
    assert.equal(dry.ok, true, JSON.stringify(dry))
    assert.equal(dry.dryRun, true)
    assert.equal(dry.orchestration.title, 'Feature Delivery Swarm')
    assert.equal(dry.orchestration.nodes.find((node) => node.id === 'spec_critic').context.includeTarget, true)
    const midway = await tool.execute({ action: 'list_projects' }, { agent: parent })
    assert.deepEqual(midway.projects.map((item) => item.id), before.projects.map((item) => item.id))
    assert.equal(midway.projects.some((item) => item.title === 'Feature Delivery Swarm'), false)
    const caps = await tool.execute({ action: 'capabilities' }, { agent: parent })
    assert.equal(caps.ok, true, JSON.stringify(caps))
    assert.equal(caps.graphdownGuide, GRAPHDOWN_GUIDE)
    assert.match(caps.pythonDslGuide, /compilePythonToOrchestration|with canvas/)
    await writeFile(path.join(rootDir, 'feature.gd.md'), DELIVERY, 'utf8')
    const fromFile = await tool.execute({ action: 'compile_graphdown', file: 'feature.gd.md', dryRun: true }, { agent: parent })
    assert.equal(fromFile.ok, true, JSON.stringify(fromFile))
    assert.equal(fromFile.orchestration.nodes.some((node) => node.id === 'builder'), true)
    const mini = `---
canvas: Mini
---
## graph
note:record "Note"
`
    await writeFile(path.join(rootDir, 'mini.graphdown'), mini, 'utf8')
    const fromGraphdown = await tool.execute({ action: 'compile_graphdown', file: 'mini.graphdown', dryRun: true }, { agent: parent })
    assert.equal(fromGraphdown.ok, true, JSON.stringify(fromGraphdown))
    assert.equal(fromGraphdown.orchestration.title, 'Mini')
    const escapePath = await tool.execute({ action: 'compile_graphdown', file: '../escape.gd.md' }, { agent: parent })
    assert.equal(escapePath.ok, false)
    assert.equal(escapePath.error, 'orchestration-path')
    const imported = await tool.execute({ action: 'compile_graphdown', code: DELIVERY }, { agent: parent })
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.title, 'Feature Delivery Swarm')
    assert.equal(imported.project.workflow.status, 'paused')
    assert.equal(imported.autoStart.started, false)
    const lead = imported.project.nodes.find((node) => node.type === 'lead')
    assert.ok(lead)
    assert.equal(imported.project.edges.some((edge) => edge.from === lead.id && edge.to === 'brief' && edge.role === 'source'), true)
    assert.equal(imported.project.nodes.filter((node) => node.type === 'agent').every((node) => node.status === 'idle'), true)
    const projectId = imported.project.id
    const exported = await tool.execute({ action: 'export_graphdown', projectId, file: 'feature-out.gd.md' }, { agent: parent })
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.match(exported.code, /canvas: Feature Delivery Swarm|canvas: "Feature Delivery Swarm"/)
    assert.equal(await readFile(path.join(rootDir, 'feature-out.gd.md'), 'utf8'), exported.code)
    const reexported = await tool.execute({ action: 'export_graphdown', projectId, file: 'feature-out.gd.md' }, { agent: parent })
    assert.equal(reexported.ok, true, JSON.stringify(reexported))
    assert.equal(await readFile(path.join(rootDir, 'feature-out.gd.md'), 'utf8'), reexported.code)
    const beforeEdges = await tool.execute({ action: 'get_project', projectId }, { agent: parent })
    const mapped = await tool.execute({
      action: 'patch_nodes',
      projectId,
      patches: {
        brief: 'Updated brief from the map.',
        arch: 'Refined architect instructions.',
        impl: { title: 'Impl Revised' },
      },
    }, { agent: parent })
    assert.equal(mapped.ok, true, JSON.stringify(mapped))
    const smuggled = await tool.execute({
      action: 'patch_nodes',
      projectId,
      patches: {
        impl: { body: 'Lead must not smuggle worker output.' },
      },
    }, { agent: parent })
    assert.equal(smuggled.ok, false)
    assert.equal(smuggled.error, 'lead-write')
    const listed = await tool.execute({
      action: 'patch_nodes',
      projectId,
      patches: [
        { id: 'spec', data: { coverage: 80, phase: 'verified', tags: ['beta'], meta: { title: 'Updated spec', owner: 'Ada' } } },
        { id: 'builder', checks: ['git diff'], thinking: 'xhigh' },
      ],
    }, { agent: parent })
    assert.equal(listed.ok, true, JSON.stringify(listed))
    const brief = await tool.execute({ action: 'get_project', projectId, nodeId: 'brief' }, { agent: parent })
    const arch = await tool.execute({ action: 'get_project', projectId, nodeId: 'arch' }, { agent: parent })
    const impl = await tool.execute({ action: 'get_project', projectId, nodeId: 'impl' }, { agent: parent })
    const spec = await tool.execute({ action: 'get_project', projectId, nodeId: 'spec' }, { agent: parent })
    const builder = await tool.execute({ action: 'get_project', projectId, nodeId: 'builder' }, { agent: parent })
    assert.equal(brief.nodes[0].body, 'Updated brief from the map.')
    assert.equal(arch.nodes[0].body, 'Refined architect instructions.')
    assert.equal(impl.nodes[0].title, 'Impl Revised')
    assert.equal(impl.nodes[0].body || '', '')
    assert.equal(impl.nodes[0].type, 'record')
    assert.equal(spec.nodes[0].type, 'spec-card')
    assert.equal(spec.nodes[0].data.coverage, 80)
    assert.equal(spec.nodes[0].data.phase, 'verified')
    assert.deepEqual(spec.nodes[0].data.tags, ['beta'])
    assert.equal(spec.nodes[0].data.meta.title, 'Updated spec')
    assert.deepEqual(builder.nodes[0].checks, ['git diff'])
    assert.equal(builder.nodes[0].thinking, 'xhigh')
    const afterEdges = await tool.execute({ action: 'get_project', projectId }, { agent: parent })
    assert.deepEqual(edgeSignature({ edges: afterEdges.edges }), edgeSignature({ edges: beforeEdges.edges }))
    assert.equal(afterEdges.nodes.find((node) => node.id === 'spec').type, 'spec-card')
    assert.equal(afterEdges.edges.some((edge) => edge.type === 'design-basis' && edge.from === 'spec' && edge.to === 'builder'), true)
    const denied = await tool.execute({
      action: 'patch_nodes',
      projectId,
      patches: {
        brief: 'Should not persist.',
        spec: { data: { coverage: 500 } },
      },
    }, { agent: parent })
    assert.equal(denied.ok, false)
    const briefKept = await tool.execute({ action: 'get_project', projectId, nodeId: 'brief' }, { agent: parent })
    const specKept = await tool.execute({ action: 'get_project', projectId, nodeId: 'spec' }, { agent: parent })
    assert.equal(briefKept.nodes[0].body, 'Updated brief from the map.')
    assert.equal(specKept.nodes[0].data.coverage, 80)
    const deniedEdges = await tool.execute({ action: 'get_project', projectId }, { agent: parent })
    assert.deepEqual(edgeSignature({ edges: deniedEdges.edges }), edgeSignature({ edges: beforeEdges.edges }))
    const refreshed = await tool.execute({ action: 'export_graphdown', projectId, file: 'feature-out.gd.md' }, { agent: parent })
    assert.equal(refreshed.ok, true, JSON.stringify(refreshed))
    assert.match(await readFile(path.join(rootDir, 'feature-out.gd.md'), 'utf8'), /Updated brief from the map\./)
    await writeFile(path.join(rootDir, 'notes.md'), '# Notes\n\nThis is ordinary markdown.\n', 'utf8')
    const conflict = await tool.execute({ action: 'export_graphdown', projectId, file: 'notes.md' }, { agent: parent })
    assert.equal(conflict.ok, false)
    assert.equal(conflict.error, 'orchestration-file-conflict')
    assert.match(await readFile(path.join(rootDir, 'notes.md'), 'utf8'), /ordinary markdown/)
    const python = await tool.execute({ action: 'export_python', projectId, file: 'from-graphdown.py' }, { agent: parent })
    assert.equal(python.ok, true, JSON.stringify(python))
    assert.match(python.code, /Feature Delivery Swarm/)
    assert.equal(await readFile(path.join(rootDir, 'from-graphdown.py'), 'utf8'), python.code)
    const pythonDry = await tool.execute({ action: 'compile_python', file: 'from-graphdown.py', dryRun: true }, { agent: parent })
    assert.equal(pythonDry.ok, true, JSON.stringify(pythonDry))
    const projectIds = idsOf(imported.project.nodes.filter((node) => node.type !== 'lead' && !(node.type === 'skill' && node.title === 'theater-canvas')))
    assert.deepEqual(idsOf(pythonDry.orchestration.nodes), projectIds)
    assert.doesNotMatch(refreshed.code, /theater-canvas/)
    assert.doesNotMatch(python.code, /theater-canvas/)
    assert.equal(pythonDry.orchestration.nodes.find((node) => node.id === 'spec_critic').context.includeTarget, true)
    assert.equal(pythonDry.orchestration.edges.some((edge) => edge.type === 'design-basis' && edge.from === 'spec' && edge.to === 'builder'), true)
    const scaffold = `---
canvas: Build Only Scaffold
auto_run: false
loop: 2
---
## graph
task:record "Task Input"
worker:writer => result:record "Result"
task -> worker
`
    const held = await tool.execute({ action: 'compile_graphdown', code: scaffold }, { agent: parent })
    assert.equal(held.ok, true, JSON.stringify(held))
    assert.equal(held.project.workflow.status, 'paused')
    assert.equal(held.autoStart.started, false)
    const scaffoldLead = held.project.nodes.find((node) => node.type === 'lead')
    assert.equal(held.project.edges.some((edge) => edge.from === scaffoldLead.id && edge.to === 'task' && edge.role === 'source'), true)
    assert.equal(held.project.nodes.find((node) => node.id === 'worker').status, 'idle')
    assert.deepEqual(autoReadyIds(held.project), [])
    const filled = structuredClone(held.project)
    filled.nodes.find((node) => node.id === 'task').body = 'Execute this concrete user task.'
    assert.deepEqual(autoReadyIds(filled), ['worker'])
    const nonLoop = await tool.execute({
      action: 'compile_graphdown',
      code: `---
canvas: Non-Loop Scaffold
auto_run: false
---
## graph
task:record "Task"
worker:writer
task -> worker
## @task
Ready text
`,
    }, { agent: parent })
    assert.equal(nonLoop.ok, true, JSON.stringify(nonLoop))
    assert.equal(nonLoop.project.scaffoldPaused, true)
    assert.equal(nonLoop.project.execution.status, 'ready')
    assert.equal(nonLoop.project.nodes.find((node) => node.id === 'worker').status, 'idle')
    assert.equal(nonLoop.autoStart.started, false)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('workflow-builder Graphdown examples compile and round-trip', async () => {
  const doc = await readFile(new URL('../agent/workflow-builder/SKILL.md', import.meta.url), 'utf8')
  const blocks = [...doc.matchAll(/```graphdown\r?\n([\s\S]*?)\r?\n```/g)].map((match) => match[1])
  assert.ok(blocks.length >= 1, 'workflow-builder SKILL.md must contain a Graphdown example')
  for (const block of blocks) {
    const compiled = await compileGraphdownToOrchestration(block)
    await expectValid(compiled)
    await roundTrip(compiled.orchestration)
  }
})

test('hardening: fenced JSON data blocks, escaped titles, range options, header-like bodies, and orphan lead edges round-trip cleanly', async () => {
  const source = `---
canvas: Hardening Edge Cases
---

## types
- card-x [text] "Card X":
    score: number(0..100) -> progress "Score"

## graph
doc:record "Doc" (file="README.md", range=0..4000)
card:card-x "Card"
doc -> card

## @doc "Title with \\"quotes\\""
Plain text
## graph
not a new section once re-emitted

## @card (data)
${FENCE}json
{"score": 77}
${FENCE}
`
  const compiled = await compileGraphdownToOrchestration(source.replace('## graph\nnot a new section', '### sub\nkept'))
  await expectValid(compiled)
  assert.equal(compiled.orchestration.nodes.find((n) => n.id === 'doc').title, 'Title with "quotes"')
  assert.equal(compiled.orchestration.nodes.find((n) => n.id === 'doc').data.range, '0..4000')
  assert.equal(compiled.orchestration.nodes.find((n) => n.id === 'card').data.score, 77)

  const trickyOrch = structuredClone(compiled.orchestration)
  trickyOrch.nodes.find((n) => n.id === 'doc').body = 'Intro\n## graph\n## @card\nTrailing'
  trickyOrch.edges.push({ id: 'orphan-lead-skill', from: 'doc', to: 'missing-lead-uuid', role: 'skill' })
  const emitted = decompileOrchestrationToGraphdown(trickyOrch)
  const recompiled = await compileGraphdownToOrchestration(emitted)
  await expectValid(recompiled)
  assert.equal(recompiled.orchestration.nodes.find((n) => n.id === 'doc').body, 'Intro\n## graph\n## @card\nTrailing')
  assert.equal(recompiled.orchestration.nodes.some((n) => n.id === 'missing-lead-uuid'), false)
})

test('multi-diagnostic collection surfaces Poteto-style declaration errors in a single pass', async () => {
  const flawed = `---
canvas: Multi-Error Poteto Draft
auto_run: false
---

## types
- route-card [text, #C4A35A, ROUTE] "Route":
    v1: boolean -> badge "V1"
    v2: boolean -> badge "V2"
    v3: boolean -> badge "V3"
    v4: boolean -> badge "V4"
    v5: boolean -> badge "V5"
    v6: boolean -> badge "V6"
    v7: boolean -> badge "V7"
    v8: boolean -> badge "V8"
    v9: boolean -> badge "V9"
    lanes.prototype: boolean

## edges
- bad_edge: source [#C4A35A, solid] "Bad Edge"

## roles
- dispatcher < planner [edit_node, git_read] "Dispatcher":
    Route tasks.
- maker < developer [edit_node, write_file, team_post] "Maker":
    Build code.
- ops_lead < reviewer [edit_node, read_file] "Ops":
    Handle ops.

## graph
task:record "Task"
`
  const result = await compileGraphdownToOrchestration(flawed)
  assert.equal(result.ok, false)
  assert.equal(result.error, 'graphdown-error')
  assert.ok(Array.isArray(result.diagnostics), 'diagnostics array must be returned')
  assert.equal(result.diagnostics.length, 6, JSON.stringify(result.diagnostics, null, 2))
  assert.match(result.detail, /at most 8 views/i)
  assert.match(result.detail, /prototype/i)
  assert.match(result.detail, /bad-edge/)
  assert.match(result.detail, /git_read.*allowed:/i)
  assert.match(result.detail, /team_post.*automatically/i)
  assert.match(result.detail, /ops-lead/)
})

test('Graphdown accepts snake_case config keys, suggests valid names for hyphenated keys, and deduplicates explicit @team input edges', async () => {
  const snakeSource = `---
canvas: Snake Ok
---
## types
- card [text, #336699, C] "Card":
    done_check: boolean -> badge "Done"
## graph
task:record "Task"
`
  const snakeResult = await compileGraphdownToOrchestration(snakeSource)
  assert.equal(snakeResult.ok, true, JSON.stringify(snakeResult))
  assert.equal(snakeResult.orchestration.nodeTypes[0].configFields[0].key, 'done_check')

  const badKeySource = `---
canvas: Bad Key Hint
---
## types
- card [text, #336699, C] "Card":
    _done_check: boolean -> badge "Done"
## graph
task:record "Task"
`
  const badKeyResult = await compileGraphdownToOrchestration(badKeySource)
  assert.equal(badKeyResult.ok, false)
  assert.match(badKeyResult.detail, /Unsafe or invalid config field key "_done_check"/)
  assert.match(badKeyResult.detail, /"doneCheck"/)

  const teamSource = `---
canvas: Team Dedup
---
## graph
task:record "Task"
@team crew "Crew" [inputs: task] {
  restate:writer => out:record "Out"
  task -> restate
}
`
  const teamResult = await compileGraphdownToOrchestration(teamSource)
  assert.equal(teamResult.ok, true, JSON.stringify(teamResult))
  assert.equal(teamResult.orchestration.edges.filter((edge) => edge.from === 'task' && edge.to === 'restate' && edge.role === 'source').length, 1)

  const realDup = `---
canvas: Real Dup
---
## graph
task:record "Task"
restate:writer => out:record "Out"
task -> restate
task -> restate
`
  const dupResult = await compileGraphdownToOrchestration(realDup)
  assert.equal(dupResult.ok, false)
  assert.match(dupResult.detail, /Duplicate edge task -> restate/)
})

test('Graphdown accepts YAML block lists in frontmatter, Unicode badge marks, and keeps paused loop autoRun false', async () => {
  const source = `---
canvas: 并发压测回归
loop: 2
auto_run: false
skills:
  role:planner:
    - clear-expression
  role:developer:
  - clear-expression
---

## types
- plan-card [text, #2F6F8F, 方案] "实现方案" (layout: stack, auto_run: false):
    phase: enum(pending, ready, blocked) -> badge "状态"
    body -> markdown "说明"

## graph
task:record "任务输入"
architect:planner => plan:plan-card "实现方案"
task -> architect
`
  const compiled = await compileGraphdownToOrchestration(source)
  assert.equal(compiled.ok, true, JSON.stringify(compiled))
  assert.deepEqual(compiled.orchestration.skillAssignments, {
    'role:planner': ['clear-expression'],
    'role:developer': ['clear-expression'],
  })
  assert.equal(compiled.orchestration.nodeTypes[0].appearance.mark, '方案')
  assert.equal(compiled.orchestration.autoRun, false)

  const roundTripped = await compileGraphdownToOrchestration(decompileOrchestrationToGraphdown(compiled.orchestration))
  assert.equal(roundTripped.ok, true, JSON.stringify(roundTripped))
  assert.equal(roundTripped.orchestration.nodeTypes[0].appearance.mark, '方案')

  const badTopList = `---
canvas: Bad Skills List
skills:
  - clear-expression
---
## graph
task:record "Task"
`
  const badRes = await compileGraphdownToOrchestration(badTopList)
  assert.equal(badRes.ok, false)
  assert.match(badRes.detail, /skills must be a mapping/)

  const normalizedPausedLoop = normalizeProject({
    ...compiled.orchestration,
    autoRun: false,
    workflow: { enabled: true, mode: 'loop', maxRounds: 2, status: 'paused' },
  })
  assert.equal(normalizedPausedLoop.workflow.status, 'paused')
  assert.equal(normalizedPausedLoop.autoRun, true)
})
