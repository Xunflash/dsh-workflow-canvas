import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { toolDefinition } from '../index.js'
import { normalizeProject } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { PYTHON_DSL_GUIDE, compilePythonToOrchestration, decompileOrchestrationToPython } from '../src/canvas/python-dsl.js'
import { validateGraphTopology } from '../src/workflow/graph-admission.js'
import { readOrchestration } from '../src/workflow/orchestration.js'
import { validateProjectConfig } from '../src/workflow/templates.js'

const root = fileURLToPath(new URL('..', import.meta.url))

function rolesOf(orchestration) {
  const declared = new Map((orchestration.edgeTypes || []).map((item) => [item.id, item.role]))
  return (orchestration.edges || []).map((edge) => edge.role || declared.get(edge.type) || '').sort()
}

function idsOf(list) {
  return (list || []).map((item) => item.id).sort()
}

function expectFailure(result, line, pattern) {
  assert.equal(result.ok, false)
  assert.equal(result.error, 'python-dsl-error')
  assert.equal(result.line, line)
  assert.match(result.detail, pattern)
}

async function expectValid(result) {
  assert.equal(result.ok, true, result.detail)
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

test('guide documents the bounded Python DSL', () => {
  assert.match(PYTHON_DSL_GUIDE, /with loop/)
  assert.match(PYTHON_DSL_GUIDE, /feedback/)
  assert.match(PYTHON_DSL_GUIDE, /compilePythonToOrchestration/)
  assert.match(PYTHON_DSL_GUIDE, /field\.string/)
  assert.match(PYTHON_DSL_GUIDE, /view\.markdown/)
  assert.match(PYTHON_DSL_GUIDE, /team_group/)
  assert.match(PYTHON_DSL_GUIDE, /collaborate/)
  assert.match(PYTHON_DSL_GUIDE, /xhigh/)
})

test('swarm compiles loop, parallel fan-out, split writers, feedback, and declared media types', async () => {
  const source = `
with canvas("Swarm pipeline", skills={"role:writer": ["shot-craft"], "group:media": ["frame-audit"]}):
    still_t = node_type("still-card", group="media", title="Still")
    motion_t = node_type("motion-card", group="media", title="Motion")
    style_e = edge_type("style-ref", role="source", title="Style")
    prev_e = edge_type("prev-ref", role="source", title="Previous")
    look = record("风格", id="look", body="暖色胶片", frozen=True)
    who = input_node("角色", id="who", type="record", frozen=True, body="同一位骑手")
    prior = artifact("上一帧", id="prior", type=still_t, frozen=True, prompt="上一帧海报")
    chan = team("频道", id="chan")
    with loop(max_rounds=3):
        still, motion = parallel(
            writer("甲机位", id="cam_a", skills=["shot-craft"], inputs=[typed(look, style_e), typed(prior, prev_e), source(who)], output=artifact("甲画面", id="still", type=still_t, prompt="甲机位画面")),
            writer("乙机位", id="cam_b", inputs=[typed(look, style_e), source(who)], output=artifact("乙成片", id="motion", type=motion_t, prompt="乙机位成片")),
        )
        board_a, board_b = split_writer("分镜 swarm", id="split_cam", outputs=[record("分镜甲", id="board_a"), record("分镜乙", id="board_b")])
        proof = reviewer("审片", id="critic", team=chan, inputs=[still, motion, feedback("still"), feedback(motion)], output=record("审片记录", id="proof"))
`
  const result = await compilePythonToOrchestration(source, { filename: 'poteto.py' })
  await expectValid(result)
  const orchestration = result.orchestration
  assert.equal(orchestration.workflow.mode, 'loop')
  assert.equal(orchestration.workflow.maxRounds, 3)
  assert.deepEqual(orchestration.skillAssignments, { 'role:writer': ['shot-craft'], 'group:media': ['frame-audit'] })
  assert.equal(orchestration.nodes.find((node) => node.id === 'cam_a').provider, undefined)
  assert.equal(orchestration.nodes.find((node) => node.id === 'cam_a').model, undefined)
  assert.equal(orchestration.nodes.find((node) => node.id === 'split_cam').dispatch, 'split')
  assert.equal(orchestration.edges.some((edge) => edge.from === 'look' && edge.to === 'cam_a' && edge.type === 'style-ref'), true)
  assert.equal(orchestration.edges.some((edge) => edge.from === 'prior' && edge.to === 'cam_a' && edge.type === 'prev-ref'), true)
  assert.equal(orchestration.edges.some((edge) => edge.from === 'who' && edge.to === 'cam_a' && edge.role === 'source'), true)
  assert.equal(orchestration.edges.some((edge) => edge.from === 'shot-craft' && edge.to === 'cam_a' && edge.role === 'skill'), true)
  assert.equal(orchestration.edges.some((edge) => edge.from === 'chan' && edge.to === 'critic' && edge.role === 'source'), true)
  assert.equal(orchestration.edges.some((edge) => edge.from === 'still' && edge.to === 'critic' && edge.role === 'feedback'), true)
  assert.equal(orchestration.edges.some((edge) => edge.from === 'motion' && edge.to === 'critic' && edge.role === 'feedback'), true)
  const again = await compilePythonToOrchestration(decompileOrchestrationToPython(orchestration))
  await expectValid(again)
  assert.equal(again.orchestration.nodes.length, orchestration.nodes.length)
  assert.deepEqual(rolesOf(again.orchestration), rolesOf(orchestration))
  assert.equal(again.orchestration.workflow.mode, 'loop')
  assert.equal(again.orchestration.workflow.maxRounds, 3)
})

test('static for loops unroll f-strings and inherit the canvas route', async () => {
  const source = `
with canvas("镜头展开", provider="studio", model="scene-model", thinking="low"):
    for i in range(1, 4):
        writer(f"镜头 {i}", output=record(f"记录 {i + 1}"))
    for name in ["甲", "乙"]:
        input_node(name, type="record")
    writer("特写", model="close-up", output=record("特写记录", id="close_up"))
`
  const result = await compilePythonToOrchestration(source)
  await expectValid(result)
  const titles = result.orchestration.nodes.map((node) => node.title).sort()
  assert.deepEqual(titles, ['镜头 1', '镜头 2', '镜头 3', '记录 2', '记录 3', '记录 4', '甲', '乙', '特写', '特写记录'].sort())
  const inherited = result.orchestration.nodes.filter((node) => node.type === 'agent' && node.title.startsWith('镜头'))
  assert.equal(inherited.length, 3)
  assert.equal(inherited.every((node) => node.provider === 'studio' && node.model === 'scene-model' && node.thinking === 'low'), true)
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'close_up_agent' || node.title === '特写').model, 'close-up')
})

test('declarations, folders, teams, and review loops use resolved ids', async () => {
  const source = `
with canvas("声明", auto_run=True, skills={"group:text": ["copy-edit"], "record": ["scene-craft"]}):
    node_type(
        "shot-card",
        group="config",
        title="镜头卡",
        auto_run=False,
        appearance={"accent": "#336699", "mark": "SHOT"},
        config_fields=[{"key": "goal", "label": "目标", "kind": "string", "max_length": 200}],
        defaults={"data": {"goal": "开门"}},
        card={"version": 1, "layout": "stack", "fields": [{"label": "预览", "path": ["data", "goal"], "display": "image"}]},
    )
    edge_type("mood", role="source", title="情绪", accent="#AA88CC", pattern="dotted")
    agent_role("scout", base="reviewer", title="侦察", tools=["read_file"], instructions="只读观察")
    with folder("第一组", id="group"):
        chan = team("频道", id="chan")
        brief = input_node("简报", id="brief", type="shot-card")
        scout_out = agent("观察", id="scout_agent", role="scout", inputs=[brief], output=record("观察记录", id="scout_out"))
        made = developer("实现", id="maker", team=chan, skills=["scene-craft"], checks=["git status"], inputs=[typed(brief, "mood")], context={"max_chars": 4000}, output=record("结果", id="made"))
    with review_loop(max_rounds=3, workers=[made, "scout_agent"], reviews=[made], record="scout_out", require_acceptance=False):
        pass
`
  const result = await compilePythonToOrchestration(source)
  const project = await expectValid(result)
  assert.equal(result.orchestration.autoRun, true)
  assert.equal(result.orchestration.nodeTypes[0].configFields[0].maxLength, 200)
  assert.equal(result.orchestration.nodeTypes[0].card.fields[0].display, 'image')
  assert.equal(result.orchestration.edgeTypes[0].role, 'source')
  assert.equal(result.orchestration.agentRoles[0].base, 'reviewer')
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'brief').folderId, 'group')
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'made').folderId, 'group')
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'maker').context.maxChars, 4000)
  assert.deepEqual(result.orchestration.workflow.workerIds, ['maker', 'scout_agent'])
  assert.deepEqual(result.orchestration.workflow.reviewIds, ['made'])
  assert.equal(result.orchestration.workflow.recordId, 'scout_out')
  assert.equal(result.orchestration.edges.some((edge) => edge.type === 'mood' && edge.role === 'source' && edge.to === 'maker'), true)
  assert.equal(project.nodes.find((node) => node.id === 'brief').data.goal, '开门')
  const again = await compilePythonToOrchestration(decompileOrchestrationToPython(result.orchestration))
  await expectValid(again)
  assert.deepEqual(again.orchestration.nodeTypes, result.orchestration.nodeTypes)
  assert.deepEqual(again.orchestration.edgeTypes, result.orchestration.edgeTypes)
  assert.deepEqual(again.orchestration.agentRoles, result.orchestration.agentRoles)
  assert.deepEqual(idsOf(again.orchestration.nodes), idsOf(result.orchestration.nodes))
  assert.deepEqual(rolesOf(again.orchestration), rolesOf(result.orchestration))
})

test('unsafe syntax and builtins are rejected without executing code', async () => {
  const marker = path.join(await mkdtemp(path.join(tmpdir(), 'python-dsl-')), 'pwned')
  const cases = [
    ['import os\n', 1, /os/],
    ['value = exec("print(1)")\n', 1, /exec/],
    ['value = open("/etc/passwd")\n', 1, /open/],
    ['while True:\n    pass\n', 1, /while/],
    ['class X:\n    pass\n', 1, /class/],
    ['for i in range(1000):\n    pass\n', 1, /50/],
    ['value = "".__class__\n', 1, /[Dd]under/],
    [`__import__("os").system("touch ${marker.replaceAll('\\', '\\\\')}")\n`, 1, /[Dd]under|__import__/],
  ]
  for (const [source, line, pattern] of cases) expectFailure(await compilePythonToOrchestration(source), line, pattern)
  await assert.rejects(stat(marker))
  expectFailure(await compilePythonToOrchestration('canvas(\n'), 1, /syntax|was never closed|invalid|parser/i)
})

test('semantic errors keep the originating line', async () => {
  const cases = [
    ['record("A", id="a")\nfeedback("a")\n', 2, /feedback/],
    ['with loop(max_rounds=2):\n    with loop(max_rounds=1):\n        pass\n', 2, /Nested with loop/],
    ['with loop(max_rounds=2):\n    writer("A", inputs=[feedback("missing")])\n', 2, /missing/],
    ['writer("A", inputs=[missing])\n', 1, /missing/],
    ['input_node("A", id="same")\ninput_node("B", id="same")\n', 2, /same/],
    ['left = record("L", id="left")\nright = record("R", id="right")\nlink(left, right)\nlink(right, left)\n', 4, /cycle/],
    ['with loop(max_rounds=0):\n    pass\n', 1, /max_rounds/],
    ['with loop(max_rounds=1):\n    with loop(max_rounds=2):\n        pass\n', 2, /Nested with loop/],
  ]
  for (const [source, line, pattern] of cases) expectFailure(await compilePythonToOrchestration(source), line, pattern)
})

test('decompiled templates and a custom graph loop compile back', async () => {
  const custom = {
    kind: 'theater-orchestration',
    version: 1,
    title: '图循环',
    workflow: { enabled: true, mode: 'loop', maxRounds: 4 },
    nodeTypes: [{
      id: 'beat-card',
      title: '节拍',
      group: 'text',
      autoRun: false,
      card: { version: 1, layout: 'stack', fields: [{ label: '正文', path: ['body'], display: 'text' }] },
    }],
    edgeTypes: [{ id: 'carry', label: '承接', role: 'source', accent: '#6699CC', pattern: 'dashed' }],
    agentRoles: [{ id: 'beat-writer', label: '节拍作者', base: 'writer', instructions: '只改节拍。' }],
    nodes: [
      { id: 'folder_main', type: 'folder', title: '主组' },
      { id: 'channel', type: 'team', title: '频道' },
      { id: 'brief', type: 'beat-card', title: '前提', body: '事实', frozen: true, folderId: 'folder_main' },
      { id: 'author', type: 'agent', role: 'beat-writer', title: '改写', body: '改一版', folderId: 'folder_main' },
      { id: 'draft', type: 'beat-card', title: '草稿', folderId: 'folder_main' },
      { id: 'look', type: 'record', title: '格式', body: '16:9' },
      { id: 'painter', type: 'agent', role: 'writer', title: '画师', body: '画', folderId: 'folder_main' },
      { id: 'frame', type: 'record', title: '画面', prompt: '一个人', folderId: 'folder_main' },
    ],
    edges: [
      { from: 'channel', to: 'author', role: 'source' },
      { from: 'brief', to: 'author', type: 'carry' },
      { from: 'author', to: 'draft', role: 'target' },
      { from: 'draft', to: 'author', role: 'feedback' },
      { from: 'draft', to: 'painter', role: 'source' },
      { from: 'look', to: 'painter', role: 'source' },
      { from: 'painter', to: 'frame', role: 'target' },
    ],
  }
  const files = [
    ['custom-graph-loop', custom],
    ['html-delivery', JSON.parse(readFileSync(path.join(root, 'templates/html-delivery.orchestration.json'), 'utf8'))],
    ['portable-text', JSON.parse(readFileSync(path.join(root, 'templates/portable-text.orchestration.json'), 'utf8'))],
  ]
  for (const [label, original] of files) {
    const compiled = await compilePythonToOrchestration(decompileOrchestrationToPython(original))
    await expectValid(compiled)
    assert.equal(compiled.orchestration.nodes.length, original.nodes.length, label)
    assert.deepEqual(rolesOf(compiled.orchestration), rolesOf(original), label)
    assert.equal(compiled.orchestration.workflow?.mode || null, original.workflow?.mode || null, label)
    assert.equal(compiled.orchestration.workflow?.maxRounds ?? null, original.workflow?.maxRounds ?? null, label)
    assert.deepEqual(compiled.orchestration.nodeTypes || null, original.nodeTypes || null, label)
    assert.deepEqual(compiled.orchestration.edgeTypes || null, original.edgeTypes || null, label)
    assert.deepEqual(compiled.orchestration.agentRoles || null, original.agentRoles || null, label)
    assert.deepEqual(idsOf(compiled.orchestration.nodes), idsOf(original.nodes), label)
  }
})

function edgeSignature(orchestration) {
  return orchestration.edges.map((edge) => ({
    from: edge.from,
    to: edge.to,
    role: edge.role || '',
    type: edge.type || '',
    priority: edge.priority ?? null,
    loopLimit: edge.loopLimit ?? null,
  })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))
}

function nodeSignature(orchestration) {
  return orchestration.nodes.map((node) => ({
    id: node.id,
    type: node.type,
    role: node.role || '',
    folderId: node.folderId || '',
    dispatch: node.dispatch || '',
    thinking: node.thinking || '',
    context: node.context || null,
  })).sort((left, right) => left.id.localeCompare(right.id))
}

test('field, card, and view builders return declaration ids and accept xhigh', async () => {
  const source = `
with canvas("卡片", thinking="xhigh"):
    qa = node_type(
        "qa-card",
        group="config",
        title="评分",
        fields=[
            field.number("score", "分数", min=0, max=10),
            field.string("headline", "标题", max_length=80),
            field.boolean("passed", "通过"),
            field.enum("tone", "语气", ["warm", "cool"]),
            field.list("tags", "标签", item=field.string(max_length=20), max_items=4),
            field.object("meta", "元信息", fields=[field.string("file", "文件", max_length=80)]),
        ],
        card=card.stack(
            view.text("正文", "body"),
            view.badge("语气", "data.tone"),
            view.list("标签", ["data", "tags"]),
            view.image("图", "media"),
            view.mindmap("图解", "body"),
            view.code("源码", "prompt"),
            view.progress("进度", "data.score"),
            view.table("表", "output.rows"),
        ),
        accent="#336699",
        mark="QA",
    )
    node_type(
        "extra-card",
        group="text",
        title="补充",
        card=card.grid([
            view.kv("项", "data.meta"),
            view.markdown("说明", "output.note"),
        ]),
    )
    critic = agent_role("visual-critic", base="reviewer", title="评委", instructions="核对约束")
    rev = edge_type("rev-note", role="feedback", title="修订", accent="#AA88CC", pattern="dotted")
    note = artifact("评分", id="note", type=qa, frozen=True)
    side = artifact("补充", id="side", type="extra-card", frozen=True)
    with loop(max_rounds=2):
        agent("评委", id="judge", role=critic, thinking="xhigh", inputs=[edge(note, type=rev), typed(side, rev)], output=record("意见", id="opinion"))
`
  const result = await compilePythonToOrchestration(source)
  await expectValid(result)
  const card = result.orchestration.nodeTypes.find((item) => item.id === 'qa-card')
  const extra = result.orchestration.nodeTypes.find((item) => item.id === 'extra-card')
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'note').type, 'qa-card')
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'judge').role, 'visual-critic')
  assert.equal(result.orchestration.nodes.find((node) => node.id === 'judge').thinking, 'xhigh')
  assert.deepEqual(card.appearance, { accent: '#336699', mark: 'QA' })
  assert.equal(card.configFields.find((field) => field.key === 'headline').maxLength, 80)
  assert.deepEqual(card.configFields.find((field) => field.key === 'score'), { key: 'score', label: '分数', kind: 'number', min: 0, max: 10 })
  assert.deepEqual(card.configFields.find((field) => field.key === 'passed'), { key: 'passed', label: '通过', kind: 'boolean' })
  assert.deepEqual(card.configFields.find((field) => field.key === 'tone').values, ['warm', 'cool'])
  assert.deepEqual(card.configFields.find((field) => field.key === 'tags').items, { kind: 'string', maxLength: 20 })
  assert.equal(card.configFields.find((field) => field.key === 'tags').maxItems, 4)
  assert.equal(card.configFields.find((field) => field.key === 'meta').fields[0].key, 'file')
  assert.deepEqual(card.card.fields.map((field) => field.display), ['text', 'badge', 'list', 'image', 'mindmap', 'code', 'progress', 'table'])
  assert.deepEqual(card.card.fields.find((field) => field.display === 'progress').path, ['data', 'score'])
  assert.deepEqual(card.card.fields.find((field) => field.display === 'list').path, ['data', 'tags'])
  assert.deepEqual(extra.card.fields.map((field) => field.display), ['kv', 'markdown'])
  assert.equal(result.orchestration.edges.filter((edge) => edge.type === 'rev-note' && edge.role === 'feedback').length, 2)
  const rendered = decompileOrchestrationToPython(result.orchestration)
  assert.ok(rendered.indexOf('node_type(') < rendered.indexOf('with loop('))
  assert.match(rendered, /agent_node\(/)
  assert.doesNotMatch(rendered, /type="agent"/)
  const again = await compilePythonToOrchestration(rendered)
  await expectValid(again)
  assert.deepEqual(again.orchestration.nodeTypes, result.orchestration.nodeTypes)
  assert.deepEqual(nodeSignature(again.orchestration), nodeSignature(result.orchestration))
  assert.deepEqual(edgeSignature(again.orchestration), edgeSignature(result.orchestration))
  expectFailure(await compilePythonToOrchestration('value = record("A").title\n'), 1, /Attribute/)
  expectFailure(await compilePythonToOrchestration('field.__class__()\n'), 1, /[Dd]under/)
  expectFailure(await compilePythonToOrchestration('field.nope()\n'), 1, /field/)
})

test('team groups and collaboration wire one target, priorities, and shared context', async () => {
  const source = `
with canvas("共创"):
    critic = agent_role("visual-critic", base="reviewer", title="评委", instructions="核对约束")
    poster_t = node_type("poster-card", group="media", title="海报")
    style_e = edge_type("style-ref", role="source", title="风格")
    brief = record("简报", id="brief", frozen=True)
    look = record("风格", id="look", body="暖色", frozen=True)
    with team_group("主创", id="crew", inputs=[brief], folder=True) as crew:
        writer("甲", id="maker_a", team=crew, inputs=[brief], output=record("甲稿", id="a_out"))
        poster = collaborate(
            target=artifact("海报", id="poster", type=poster_t),
            inputs=[brief, typed(look, style_e)],
            team=crew,
            agents=[
                writer("编剧初稿", prompt="写出完整初稿"),
                writer("台词精修", prompt="逐句打磨节奏与张力"),
                agent("终审把关", role=critic, prompt="核对约束"),
            ],
        )
`
  const result = await compilePythonToOrchestration(source)
  await expectValid(result)
  const orchestration = result.orchestration
  const folderId = orchestration.nodes.find((node) => node.type === 'folder').id
  const titles = ['编剧初稿', '台词精修', '终审把关']
  const agents = titles.map((title) => orchestration.nodes.find((node) => node.title === title))
  assert.equal(orchestration.nodes.filter((node) => node.type === 'poster-card').length, 1)
  assert.deepEqual(orchestration.nodes.filter((node) => node.type === 'record').map((node) => node.id).sort(), ['a_out', 'brief', 'look'])
  assert.equal(orchestration.nodes.find((node) => node.id === 'poster').folderId, folderId)
  assert.equal(orchestration.nodes.find((node) => node.id === 'crew').folderId, folderId)
  assert.equal(orchestration.nodes.find((node) => node.id === 'maker_a').folderId, folderId)
  assert.equal(agents.every((agent) => agent.folderId === folderId), true)
  assert.equal(agents[0].context, undefined)
  assert.equal(agents[1].context.includeTarget, true)
  assert.equal(agents[2].context.includeTarget, true)
  assert.equal(agents[2].role, 'visual-critic')
  assert.deepEqual(agents.map((agent) => orchestration.edges.find((edge) => edge.from === agent.id && edge.role === 'target').priority), [20, 19, 18])
  assert.equal(orchestration.edges.filter((edge) => edge.type === 'style-ref' && edge.from === 'look').length, 3)
  for (const agent of [orchestration.nodes.find((node) => node.id === 'maker_a'), ...agents]) {
    assert.equal(orchestration.edges.filter((edge) => edge.from === 'crew' && edge.to === agent.id && edge.role === 'source').length, 1)
    assert.equal(orchestration.edges.filter((edge) => edge.from === 'brief' && edge.to === agent.id && edge.role === 'source').length, 1)
  }
  const suppressed = await compilePythonToOrchestration(`
with canvas("覆盖"):
    collaborate(
        target=record("稿", id="draft"),
        agents=[
            writer("甲", prompt="a"),
            writer("乙", prompt="b", include_target=False),
        ],
    )
`)
  await expectValid(suppressed)
  const second = suppressed.orchestration.nodes.find((node) => node.title === '乙')
  assert.equal(second.context.includeTarget, false)
  const again = await compilePythonToOrchestration(decompileOrchestrationToPython(orchestration))
  await expectValid(again)
  assert.deepEqual(nodeSignature(again.orchestration), nodeSignature(orchestration))
  assert.deepEqual(edgeSignature(again.orchestration), edgeSignature(orchestration))
  assert.deepEqual(again.orchestration.agentRoles, orchestration.agentRoles)
})

test('sequential outputs reuse one agent session and keep declared order', async () => {
  const source = `
with canvas("顺序"):
    writer("分镜", id="seq", session="reuse", sequential=True, max_chars=4000, outputs=[record("甲", id="board_a"), record("乙", id="board_b"), record("丙", id="board_c")])
`
  const result = await compilePythonToOrchestration(source)
  await expectValid(result)
  const agent = result.orchestration.nodes.find((node) => node.id === 'seq')
  assert.equal(agent.context.session, 'reuse')
  assert.equal(agent.context.maxChars, 4000)
  assert.equal(agent.dispatch, undefined)
  const priorities = result.orchestration.edges.filter((edge) => edge.from === 'seq' && edge.role === 'target').map((edge) => edge.priority)
  assert.deepEqual(priorities, [20, 19, 18])
  const again = await compilePythonToOrchestration(decompileOrchestrationToPython(result.orchestration))
  await expectValid(again)
  assert.deepEqual(edgeSignature(again.orchestration), edgeSignature(result.orchestration))
  assert.equal(again.orchestration.nodes.find((node) => node.id === 'seq').context.session, 'reuse')
})

test('nested static loops and list growth stop at the execution budget', async () => {
  expectFailure(await compilePythonToOrchestration('for i in range(50):\n    for j in range(50):\n        for k in range(5):\n            pass\n'), 4, /4000/)
  expectFailure(await compilePythonToOrchestration('items = []\nfor i in range(50):\n    items.append(i)\n    items.append(i)\n    items.append(i)\n    items.append(i)\n    items.append(i)\n'), 3, /200 items/)
})

test('nested object fields, static growth bounds, multiple forward feedbacks, and lossless decompile', async () => {
  const source = `
with canvas("边界"):
    node_type(
        "nested-card",
        group="config",
        title="嵌套",
        fields=[
            field.object("meta", "元信息", fields=[
                field.string("title", "标题", max_length=60),
                field.string("model", "模型", max_length=60),
            ]),
        ],
        card=card.stack(view.kv("元信息", "data.meta")),
    )
    seed = artifact("种子", id="seed", type="nested-card", frozen=True, collapsed=True, use_upstream=False)
    with loop(max_rounds=3):
        with team_group("共创组", id="grp", inputs=[seed, feedback("rev_a"), feedback("rev_b")]):
            draft = collaborate(
                target=record("剧本", id="draft"),
                inputs=[feedback("rev_a")],
                agents=[
                    writer("初稿", id="first_w", prompt="写"),
                    writer("润色", id="second_w", prompt="改"),
                ],
            )
            rev_a = reviewer("甲评", id="rev_a_agent", inputs=[draft], output=record("甲意见", id="rev_a"))
            rev_b = reviewer("乙评", id="rev_b_agent", inputs=[draft], output=record("乙意见", id="rev_b"))
`
  const compiled = await compilePythonToOrchestration(source)
  await expectValid(compiled)
  const feedbacks = compiled.orchestration.edges.filter((edge) => edge.role === 'feedback')
  assert.equal(feedbacks.some((edge) => edge.from === 'rev_a' && edge.to === 'first_w'), true)
  assert.equal(feedbacks.some((edge) => edge.from === 'rev_b' && edge.to === 'first_w'), true)
  assert.equal(feedbacks.some((edge) => edge.from === 'rev_a' && edge.to === 'second_w'), true)
  assert.equal(feedbacks.some((edge) => edge.from === 'rev_b' && edge.to === 'second_w'), true)
  const roundtrip = await compilePythonToOrchestration(decompileOrchestrationToPython(compiled.orchestration))
  await expectValid(roundtrip)
  const seedNode = roundtrip.orchestration.nodes.find((node) => node.id === 'seed')
  assert.equal(seedNode.collapsed, true)
  assert.equal(seedNode.useUpstream, false)
  expectFailure(await compilePythonToOrchestration('with canvas("坏"):\n    node_type("bad", group="config", title="坏", fields=[field.string("model", "模型")])\n'), 2, /reserved.*field\.object/)
  expectFailure(await compilePythonToOrchestration('with canvas("t"):\n    slice_t = node_type("slice-card", group="text", title="Slice")\n    slice_t("One")\n'), 3, /artifact\("Title", id="\.\.\.", type=slice_t/)
  expectFailure(await compilePythonToOrchestration('with canvas("t"):\n    node_type("slice-card", group="text", title="Slice")\n    slice_card("One")\n'), 3, /artifact\("Title", id="\.\.\.", type="slice-card"/)
  expectFailure(await compilePythonToOrchestration('with canvas("t"):\n    record("One", kind="slice-card")\n'), 2, /Use artifact\("Title", type=\.\.\.\)/)
  expectFailure(await compilePythonToOrchestration('items = [1]\nfor i in range(12):\n    items = items + items\n'), 3, /200 items/)
  expectFailure(await compilePythonToOrchestration('items = [1]\nfor i in range(12):\n    items = [*items, *items]\n'), 3, /200 items/)
  expectFailure(await compilePythonToOrchestration('text = "ab"\nfor i in range(20):\n    text = text + text\n'), 3, /static limit/)
})

test('theater_canvas compile_python and export_python wire dry-run, import, file I/O, and conflict guard', async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'canvas-python-tool-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = rootDir
  const parent = {
    id: 'session-py-lead',
    session: { id: 'session-py-lead', header: { id: 'session-py-lead', cwd: rootDir, agentPreset: 'theater' }, append() {} },
    followup() {},
    steer() {},
  }
  const theater = createTheater({ get: (name) => name === 'agents' ? { get: (id) => id === parent.id ? parent : null } : undefined }, createStore(), createExtensions())
  const tool = toolDefinition(theater)
  try {
    await theater.setControls({ paused: true }, parent.id)
    const source = `
with canvas("Python 工具链路", thinking="xhigh"):
    brief = record("题目", id="brief", body="内容", frozen=True)
    draft = collaborate(
        target=record("剧本", id="draft"),
        inputs=[brief],
        agents=[writer("初稿", id="w1"), writer("润色", id="w2")],
    )
`
    const dry = await tool.execute({ action: 'compile_python', code: source, dryRun: true }, { agent: parent })
    assert.equal(dry.ok, true, JSON.stringify(dry))
    assert.equal(dry.dryRun, true)
    assert.equal(dry.orchestration.title, 'Python 工具链路')
    assert.equal(dry.orchestration.nodes.find((node) => node.id === 'w1').thinking, 'xhigh')

    const imported = await tool.execute({ action: 'compile_python', code: source }, { agent: parent })
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.title, 'Python 工具链路')
    assert.equal(imported.project.nodes.find((node) => node.id === 'w2').context.includeTarget, true)

    const exported = await tool.execute({ action: 'export_python', projectId: imported.project.id, file: 'workflow.py' }, { agent: parent })
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.match(exported.code, /with canvas\("Python 工具链路"/)
    assert.equal(exported.code.includes('undefined'), false)
    const diskText = await readFile(path.join(rootDir, 'workflow.py'), 'utf8')
    assert.equal(diskText, exported.code)

    const reimported = await tool.execute({ action: 'compile_python', file: 'workflow.py', dryRun: true }, { agent: parent })
    assert.equal(reimported.ok, true, JSON.stringify(reimported))
    assert.equal(reimported.orchestration.nodes.some((node) => node.id === 'draft'), true)
    assert.equal(reimported.orchestration.edges.some((edge) => edge.from === 'w2' && edge.to === 'draft' && edge.role === 'target' && edge.priority === 19), true)

    await writeFile(path.join(rootDir, 'app.py'), 'import os\nprint(os.getcwd())\n', 'utf8')
    const conflict = await tool.execute({ action: 'export_python', projectId: imported.project.id, file: 'app.py' }, { agent: parent })
    assert.equal(conflict.ok, false)
    assert.equal(conflict.error, 'orchestration-file-conflict')
    assert.match(await readFile(path.join(rootDir, 'app.py'), 'utf8'), /import os/)

    const caps = await tool.execute({ action: 'capabilities' }, { agent: parent })
    assert.equal(caps.ok, true)
    assert.match(caps.pythonDslGuide, /artifact\("Title", id="\.\.\.", type=t/)

    const escapePath = await tool.execute({ action: 'compile_python', file: '../outside.py' }, { agent: parent })
    assert.equal(escapePath.ok, false)
    assert.equal(escapePath.error, 'orchestration-path')
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('workflow-builder Python DSL documentation example compiles and round-trips cleanly', async () => {
  const doc = await readFile(new URL('../agent/workflow-builder/SKILL.md', import.meta.url), 'utf8')
  const blocks = [...doc.matchAll(/```python\r?\n([\s\S]*?)\r?\n```/g)].map((match) => match[1])
  assert.ok(blocks.length >= 1, 'workflow-builder SKILL.md must contain a Python DSL example')
  for (const block of blocks) {
    const compiled = await compilePythonToOrchestration(block)
    await expectValid(compiled)
    const roundtrip = await compilePythonToOrchestration(decompileOrchestrationToPython(compiled.orchestration))
    await expectValid(roundtrip)
  }
})

test('compile_python connects lead to entry task node, honors auto_run=False, holds on empty task input, and allows max_items up to 128', async () => {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'canvas-python-scaffold-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = rootDir
  const parent = {
    id: 'session-py-scaffold',
    session: { id: 'session-py-scaffold', header: { id: 'session-py-scaffold', cwd: rootDir, agentPreset: 'theater' }, append() {} },
    followup() {},
    steer() {},
  }
  const theater = createTheater({ get: (name) => name === 'agents' ? { get: (id) => id === parent.id ? parent : null } : undefined }, createStore(), createExtensions())
  const tool = toolDefinition(theater)
  const { autoReadyIds } = await import('../src/logic.js')
  try {
    const source = `
with canvas("Build Only Scaffold", auto_run=False):
    slice_t = node_type(
        "slice-card",
        group="text",
        title="Slice",
        auto_run=False,
        fields=[field.list("skills", "Skills", item=field.string(max_length=80), max_items=64)],
        card=card.stack(view.list("Skills", "data.skills"), view.markdown("Notes", "body")),
    )
    task = input_node("Task Input", id="task", type="record", frozen=False, body="")
    with loop(max_rounds=2):
        out = writer("Worker", id="worker", inputs=[task], output=artifact("Result", id="result", type=slice_t))
`
    const imported = await tool.execute({ action: 'compile_python', code: source }, { agent: parent })
    assert.equal(imported.ok, true, JSON.stringify(imported))
    assert.equal(imported.project.workflow.status, 'paused')
    const nonLoop = await tool.execute({
      action: 'compile_python',
      code: 'with canvas("Non-Loop Scaffold", auto_run=False):\n    brief = input_node("Task", id="brief", type="record", body="Ready text")\n    out = writer("W", id="w", inputs=[brief])\n',
    }, { agent: parent })
    assert.equal(nonLoop.ok, true, JSON.stringify(nonLoop))
    assert.equal(nonLoop.project.scaffoldPaused, true)
    assert.equal(nonLoop.project.execution.status, 'ready')
    assert.equal(nonLoop.project.nodes.find((node) => node.id === 'w').status, 'idle')
    const lead = imported.project.nodes.find((node) => node.type === 'lead')
    assert.ok(lead)
    assert.equal(imported.project.edges.some((edge) => edge.from === lead.id && edge.to === 'task' && edge.role === 'source'), true)
    assert.equal(imported.project.nodes.find((node) => node.id === 'worker').status, 'idle')
    assert.deepEqual(autoReadyIds(imported.project), [])

    const filled = structuredClone(imported.project)
    filled.nodes.find((node) => node.id === 'task').body = 'Execute this concrete user task.'
    assert.deepEqual(autoReadyIds(filled), ['worker'])

    const exported = await tool.execute({ action: 'export_python', projectId: imported.project.id }, { agent: parent })
    assert.equal(exported.ok, true)
    assert.match(exported.code, /auto_run=False/)
  } finally {
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('Python DSL field.list defaults item to string and gives actionable hint when key or label is passed on item', async () => {
  const defaultItemSource = `
with canvas("Default List Item"):
    req_t = node_type(
        "req-spec",
        group="text",
        title="需求",
        auto_run=False,
        fields=[
            field.list("commands", "命令", max_items=12),
            field.list("acceptance", "验收项"),
        ],
        card=card.stack(
            view.list("命令", "data.commands"),
            view.list("验收项", "data.acceptance"),
        ),
    )
    task = input_node("任务", id="task", type="record", frozen=True, body="做工具")
    out = planner("分析", id="analyst", inputs=[task], output=artifact("需求卡", id="req", type=req_t))
`
  const okRes = await compilePythonToOrchestration(defaultItemSource)
  assert.equal(okRes.ok, true, JSON.stringify(okRes))
  assert.deepEqual(okRes.orchestration.nodeTypes[0].configFields[0].items, { kind: 'string' })
  const rtRes = await compilePythonToOrchestration(decompileOrchestrationToPython(okRes.orchestration))
  assert.equal(rtRes.ok, true, JSON.stringify(rtRes))

  const namedItemSource = `
with canvas("Named List Item"):
    req_t = node_type(
        "req-spec",
        group="text",
        title="需求",
        auto_run=False,
        fields=[field.list("commands", "命令", item=field.string("cmd", "命令", max_length=80))],
        card=card.stack(view.list("命令", "data.commands")),
    )
    task = input_node("任务", id="task", type="record", frozen=True, body="做工具")
`
  const badRes = await compilePythonToOrchestration(namedItemSource)
  assert.equal(badRes.ok, false)
  assert.match(badRes.detail, /item=field\.string\(max_length=80\)/)
})
