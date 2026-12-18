import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { theaterAgentSkill } from '../index.js'
import { readSkillBody, readSkills, saveCanvas, syncLeadSkills } from '../src/workspace.js'
import { compileAgentContext } from '../src/runtime/context.js'
import { registerNodeTypeScoped } from '../src/node-types.js'
import { adoptRunHash, advanceDevRound, autoReadyIds, blankProject, teamPostDecision, teamDeliveryPlan, ifUndeliveredScheduleNodeIds, compilePacket, composePrompt, connectNodes, contentStamp, ensureLeadSkills, executionPlan, finishedRewrites, getNodeType, keepServerGeneration, leadSettleText, listNodeTypes, clampRetry, prepareRetry, shouldReport, mediaRecord, mergeClientSave, nodeInputHash, normalizeNode, normalizeProject, openTargetEdges, parseExitCard, parseNodeDraft, placeFileText, placeLayerNode, readersOf, recoverStaleGenerations, registerNodeType, retireNodeType, reviewRun, rewritesOf, scriptSlots, settleWriteBack, sourceStampOf, TEXT_TYPES, shareSkillNodes, skillNamesOn, splitAgentNodes, teamsFor, theaterToolDenial, withMainAgent, workPath, writerAgent } from '../src/logic.js'

const MEDIA_TYPE = 'test-media'
const unregisterGraphMedia = registerNodeTypeScoped({
  id: MEDIA_TYPE,
  group: 'media',
  executable: true,
  autoRun: true,
  executor: MEDIA_TYPE,
})
test.after(() => unregisterGraphMedia())

test('a finished teammate cannot keep posting', () => {
  const channel = [
    { from: '规格', text: '规格已定' },
    { from: '规格', text: '不用改' },
    { from: '规格', text: '仍不改' },
    { from: '规格', text: '还是不改' },
  ]
  assert.equal(teamPostDecision(channel, '规格', '再一句', 'generating'), null)
  assert.match(teamPostDecision([{ from: '规格', text: '规格已定' }], '规格', '规格已定', 'generating').message, /已经发过/)
  assert.match(teamPostDecision([], '规格', '开工', 'done').message, /已经写完/)
  assert.equal(teamPostDecision([], '规格', '开工', 'generating'), null)
})

test('a team message names live peers and idle peers the scheduler may start', () => {
  const project = {
    id: 'project-team-plan',
    executionSessionId: 'session-lead',
    nodes: [
      { id: 'team', type: 'team', title: '频道', status: 'idle', channel: [{ from: '规格', text: '规格已定' }] },
      { id: 'spec', type: 'agent', title: '规格', status: 'generating', liveSessionId: 'session-spec' },
      { id: 'impl', type: 'agent', title: '实现', status: 'generating', liveSessionId: 'session-impl' },
      { id: 'idle-live', type: 'agent', title: '空闲在线', status: 'idle', liveSessionId: 'session-idle' },
      { id: 'ready', type: 'agent', title: '可排', status: 'idle', liveSessionId: '' },
      { id: 'waiting', type: 'agent', title: '等待', status: 'idle', liveSessionId: '' },
      { id: 'offline', type: 'agent', title: '生成无会话', status: 'generating', liveSessionId: '' },
      { id: 'failed', type: 'agent', title: '失败', status: 'error', liveSessionId: '' },
      { id: 'done-peer', type: 'agent', title: '写完', status: 'done', liveSessionId: 'session-done' },
      { id: 'brief', type: 'record', title: '大纲', status: 'done' },
      { id: 'open-brief', type: 'record', title: '未完', status: 'idle' },
      { id: 'lead-writer', type: 'agent', title: '误绑主人', status: 'idle', liveSessionId: 'session-lead' },
      { id: 'alone', type: 'agent', title: '只连团队', status: 'idle' },
      { id: 'target-only', type: 'agent', title: '写回', status: 'idle', liveSessionId: 'session-target' },
      { id: 'idle-sourced', type: 'agent', title: '在线可排', status: 'idle', liveSessionId: 'session-sourced' },
      { id: 'idle-open', type: 'agent', title: '在线未齐', status: 'idle', liveSessionId: 'session-open' },
      { id: 'lead-open', type: 'agent', title: '主人未齐', status: 'idle', liveSessionId: 'session-lead' },
    ],
    edges: [
      { id: 'e1', from: 'spec', to: 'team', role: 'source' },
      { id: 'e2', from: 'team', to: 'impl', role: 'source' },
      { id: 'e3', from: 'idle-live', to: 'team', role: 'source' },
      { id: 'e4', from: 'team', to: 'ready', role: 'source' },
      { id: 'e5', from: 'brief', to: 'ready', role: 'source' },
      { id: 'e6', from: 'team', to: 'waiting', role: 'source' },
      { id: 'e7', from: 'open-brief', to: 'waiting', role: 'source' },
      { id: 'e8', from: 'team', to: 'offline', role: 'source' },
      { id: 'e9', from: 'failed', to: 'team', role: 'source' },
      { id: 'e10', from: 'done-peer', to: 'team', role: 'source' },
      { id: 'e11', from: 'lead-writer', to: 'team', role: 'source' },
      { id: 'e12', from: 'alone', to: 'team', role: 'source' },
      { id: 'e13', from: 'target-only', to: 'team', role: 'target' },
      { id: 'e14', from: 'idle-sourced', to: 'team', role: 'source' },
      { id: 'e15', from: 'brief', to: 'idle-sourced', role: 'source' },
      { id: 'e16', from: 'idle-open', to: 'team', role: 'source' },
      { id: 'e17', from: 'open-brief', to: 'idle-open', role: 'source' },
      { id: 'e18', from: 'lead-open', to: 'team', role: 'source' },
      { id: 'e19', from: 'open-brief', to: 'lead-open', role: 'source' },
    ],
  }
  const plan = teamDeliveryPlan(project, 'team', 'spec', '  新事实  ')
  assert.equal(plan.stopped, false)
  assert.equal(plan.duplicate, false)
  assert.deepEqual(plan.deliver, [
    { nodeId: 'impl', sessionId: 'session-impl' },
    { nodeId: 'idle-live', sessionId: 'session-idle' },
    { nodeId: 'idle-sourced', sessionId: 'session-sourced' },
    { nodeId: 'idle-open', sessionId: 'session-open' },
  ])
  assert.deepEqual(plan.scheduleNodeIds, ['ready', 'lead-writer', 'alone'])
  assert.deepEqual(plan.ifUndeliveredScheduleNodeIds, ['idle-live', 'lead-writer', 'idle-sourced'])
  assert.deepEqual(ifUndeliveredScheduleNodeIds(project, 'team', 'spec'), plan.ifUndeliveredScheduleNodeIds)
  assert.equal(JSON.stringify(plan).includes('session-lead'), false)
  assert.equal(JSON.stringify(plan).includes('session-spec'), false)
  const duplicate = teamDeliveryPlan(project, 'team', 'spec', '规格已定')
  assert.equal(duplicate.stopped, false)
  assert.equal(duplicate.duplicate, true)
  assert.deepEqual(duplicate.deliver, [])
  assert.deepEqual(duplicate.scheduleNodeIds, [])
  assert.deepEqual(duplicate.ifUndeliveredScheduleNodeIds, [])
  const speaker = project.nodes.find((node) => node.id === 'spec')
  speaker.status = 'done'
  const finished = teamDeliveryPlan(project, 'team', 'spec', '另一句')
  assert.equal(finished.stopped, true)
  assert.equal(finished.duplicate, false)
  assert.deepEqual(finished.deliver, [])
  assert.deepEqual(finished.scheduleNodeIds, [])
  assert.deepEqual(finished.ifUndeliveredScheduleNodeIds, [])
  assert.equal(project.nodes.find((node) => node.id === 'team').channel.length, 1)
})

test('a revise round restarts the developers without the lead', () => {
  const project = normalizeProject({
    id: 'project-dev-loop',
    nodes: [
      { id: 'agentdevspec1', type: 'agent', title: '规格', role: 'writer', body: '写规格', status: 'done' },
      { id: 'outlinespec001', type: 'record', title: '规格大纲', body: '16:9', status: 'done' },
      { id: 'agentdevimpl1', type: 'agent', title: '实现', role: 'developer', body: '去改', status: 'error', error: 'cannot create effect on inactive context' },
      { id: 'outlineimpl001', type: 'record', title: '实现结果', status: 'error', error: 'cannot create effect on inactive context' },
      { id: 'agentdevtest1', type: 'agent', title: '测试', role: 'runner', body: '去测', status: 'done' },
      { id: 'outlinetest001', type: 'record', title: '测试结果', body: '失败', status: 'done' },
      { id: 'agentdevcmit1', type: 'agent', title: '提交', role: 'runner', body: '去交', status: 'done' },
      { id: 'outlinecmit001', type: 'record', title: '提交结果', body: '已提交', status: 'done' },
      { id: 'agentreviewe1', type: 'agent', title: '评审甲', role: 'reviewer', status: 'done' },
      { id: 'outlinereva001', type: 'record', title: '评审甲结论', body: 'revise\n不要提交画布状态', status: 'done' },
      { id: 'agentreviewf1', type: 'agent', title: '评审乙', role: 'reviewer', status: 'done' },
      { id: 'outlinerevb001', type: 'record', title: '评审乙结论', body: 'revise\n测试还没过', status: 'done' },
      { id: 'agentreviewg1', type: 'agent', title: '评审丙', role: 'reviewer', status: 'done' },
      { id: 'outlinerevc001', type: 'record', title: '评审丙结论', body: 'pass\n其余仍要改', status: 'done' },
      { id: 'agentrecord001', type: 'agent', title: '记录', role: 'writer', status: 'done' },
      { id: 'recordround001', type: 'record', title: '轮次记录', body: '三条都要再看', status: 'done' },
    ],
    edges: [
      { id: 'edge-spec-out', from: 'agentdevspec1', to: 'outlinespec001', role: 'target' },
      { id: 'edge-impl-out', from: 'agentdevimpl1', to: 'outlineimpl001', role: 'target' },
      { id: 'edge-test-out', from: 'agentdevtest1', to: 'outlinetest001', role: 'target' },
      { id: 'edge-cmit-out', from: 'agentdevcmit1', to: 'outlinecmit001', role: 'target' },
      { id: 'edge-reva-out', from: 'agentreviewe1', to: 'outlinereva001', role: 'target' },
      { id: 'edge-revb-out', from: 'agentreviewf1', to: 'outlinerevb001', role: 'target' },
      { id: 'edge-revc-out', from: 'agentreviewg1', to: 'outlinerevc001', role: 'target' },
      { id: 'edge-note-out', from: 'agentrecord001', to: 'recordround001', role: 'target' },
    ],
  })
  assert.equal(advanceDevRound(project), true)
  const impl = project.nodes.find((node) => node.title === '实现')
  const implOut = project.nodes.find((node) => node.title === '实现结果')
  const review = project.nodes.find((node) => node.title === '评审甲结论')
  const record = project.nodes.find((node) => node.title === '轮次记录')
  assert.equal(impl.status, 'idle')
  assert.equal(impl.error, '')
  assert.match(impl.body, /上一轮评审/)
  assert.equal(implOut.status, 'idle')
  assert.equal(implOut.body, '')
  assert.equal(review.status, 'idle')
  assert.equal(review.body, '')
  assert.equal(record.status, 'done')
  assert.equal(advanceDevRound(project), false)
})

test('edges keep core roles and reject cycles on source links', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本' },
      { id: 'skillnode001', type: 'skill', title: '写法' },
      { id: 'medianode001', type: MEDIA_TYPE, title: '产物甲' },
      { id: 'medianode002', type: MEDIA_TYPE, title: '产物乙' },
    ],
    edges: [
      { id: 'edge-old-01', from: 'scriptnode01', to: 'medianode001' },
      { id: 'edge-skill-1', from: 'skillnode001', to: 'medianode001' },
      { id: 'edge-next-01', from: 'medianode001', to: 'medianode002', role: 'source', scope: 'global' },
    ],
  })
  const byId = new Map(project.edges.map((edge) => [edge.id, edge]))
  assert.equal(byId.get('edge-old-01').role, 'source')
  assert.equal(byId.get('edge-old-01').scope, 'global')
  assert.equal(byId.get('edge-skill-1').role, 'skill')
  assert.equal(byId.get('edge-next-01').role, 'source')

  const linked = connectNodes(project, 'skillnode001', 'medianode002')
  assert.equal(linked.ok, true)
  assert.equal(linked.project.edges.find((edge) => edge.from === 'skillnode001' && edge.to === 'medianode002').role, 'skill')
  const cycle = connectNodes(linked.project, 'medianode002', 'scriptnode01')
  assert.equal(cycle.ok, false)
  assert.equal(cycle.error, 'cycle')
})

test('execution plan keeps upstream until a node is frozen', () => {
  const project = {
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本' },
      { id: 'medianode001', type: MEDIA_TYPE, title: '第 1 步' },
      { id: 'medianode002', type: MEDIA_TYPE, title: '第 2 步' },
      { id: 'skillnode001', type: 'skill', title: '写法' },
    ],
    edges: [
      { from: 'scriptnode01', to: 'medianode001', role: 'source', scope: 'global' },
      { from: 'medianode001', to: 'medianode002', role: 'source', scope: 'global' },
      { from: 'skillnode001', to: 'medianode002', role: 'skill', scope: 'global' },
    ],
  }
  const open = executionPlan(project, 'medianode002')
  assert.deepEqual(open.nodes.map((node) => node.id), ['scriptnode01', 'medianode001', 'medianode002'])
  project.nodes[1].frozen = true
  const frozen = executionPlan(project, 'medianode002')
  assert.deepEqual(frozen.nodes.map((node) => [node.id, node.skip]), [['medianode001', true], ['medianode002', false]])
})

test('a changed scene only expires the node that subscribes to it', () => {
  const body = '第1场\n甲上场。\n\n第2场\n乙离开。'
  assert.deepEqual(scriptSlots(body).map((slot) => slot.id), ['scene-1', 'scene-2'])
  const project = {
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本', body, prompt: '', model: '', collaboration: { skillNames: [] }, subscribe: [], cards: { identity: '', intent: '', exit: '' }, inputHash: '' },
      { id: 'medianode001', type: MEDIA_TYPE, title: '第一镜', body: '', prompt: '一', model: 'm', collaboration: { skillNames: [] }, subscribe: ['scene-1'], cards: { identity: '', intent: '甲走进来', exit: '' }, inputHash: '' },
      { id: 'medianode002', type: MEDIA_TYPE, title: '第二镜', body: '', prompt: '二', model: 'm', collaboration: { skillNames: [] }, subscribe: ['scene-2'], cards: { identity: '', intent: '', exit: '' }, inputHash: '' },
    ],
    edges: [
      { from: 'scriptnode01', to: 'medianode001', role: 'source', scope: 'global' },
      { from: 'scriptnode01', to: 'medianode002', role: 'source', scope: 'global' },
    ],
  }
  for (const node of project.nodes) node.inputHash = nodeInputHash(project, node).hash
  const before = nodeInputHash(project, project.nodes[1]).hash
  project.nodes[0].cards.intent = '这句意图不该改变下游'
  assert.equal(nodeInputHash(project, project.nodes[1]).hash, before)
  project.nodes[0].body = '第1场\n甲上场。\n\n第2场\n乙跑开。'
  assert.equal(reviewRun(project, 'medianode001').nodes.find((node) => node.id === 'medianode001').action, 'ready')
  assert.equal(reviewRun(project, 'medianode002').nodes.find((node) => node.id === 'medianode002').action, 'stale')
  project.nodes[1].frozen = true
  project.nodes[0].body = '第1场\n完全不同。\n\n第2场\n乙跑开。'
  assert.equal(reviewRun(project, 'medianode001').nodes.find((node) => node.id === 'medianode001').action, 'skip')
})

test('rewriting a source body expires the writer that actually receives it', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'directnode1', type: 'record', title: '导演', body: '第一版分镜', cards: { identity: '', intent: '暗黑国风', exit: '' } },
      { id: 'agentimage01', type: 'agent', title: '身份图' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '沈阙', prompt: '十七岁书生' },
    ],
    edges: [
      { id: 'edge-source-01', from: 'directnode1', to: 'agentimage01', role: 'source' },
      { id: 'edge-target01', from: 'agentimage01', to: 'imagenode001', role: 'target' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentimage01')
  agent.inputHash = nodeInputHash(project, agent).hash
  project.nodes.find((node) => node.id === 'directnode1').body = '反工后的整集分镜'
  assert.notEqual(nodeInputHash(project, agent).hash, agent.inputHash)
  assert.equal(reviewRun(project, agent.id).nodes.find((node) => node.id === agent.id).action, 'stale')
})

test('rewriting a script lists the finished nodes that would be recreated', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '第一场', status: 'done' },
      { id: 'agentimage01', type: 'agent', title: '身份图', status: 'done' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '沈阙', prompt: '书生', status: 'done', media: { id: 'media-1', kind: 'image' } },
      { id: 'imagenode002', type: MEDIA_TYPE, title: '崔守拙', prompt: '掌案', status: 'done', media: { id: 'media-2', kind: 'image' } },
    ],
    edges: [
      { id: 'edge-source01', from: 'scriptnode01', to: 'agentimage01', role: 'source' },
      { id: 'edge-target01', from: 'agentimage01', to: 'imagenode001', role: 'target' },
      { id: 'edge-target02', from: 'agentimage01', to: 'imagenode002', role: 'target' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentimage01')
  agent.inputHash = nodeInputHash(project, agent).hash
  project.nodes.find((node) => node.id === 'scriptnode01').body = '改过的第一场'
  assert.deepEqual(rewritesOf(project, ['scriptnode01']).map((node) => node.title).sort(), ['剧本', '崔守拙', '沈阙'])
})

test('the prompt packet includes skill method text and hides intent cards', () => {
  const project = {
    nodes: [
      { id: 'medianode002', type: MEDIA_TYPE, title: '第二镜', prompt: '二', body: '她已经进门', cards: { identity: '', intent: '第二镜意图', exit: '她已经进门' }, media: null },
      { id: 'medianode003', type: MEDIA_TYPE, title: '第三镜', prompt: '三', body: '', cards: { identity: '', intent: '', exit: '' }, media: null },
      { id: 'skillnode001', type: 'skill', title: '写法', body: '这不是技能全文' },
    ],
    edges: [
      { from: 'medianode002', to: 'medianode003', role: 'source', scope: 'global' },
      { from: 'skillnode001', to: 'medianode003', role: 'skill', scope: 'global' },
    ],
  }
  const packet = compilePacket(project, project.nodes[1], [{ name: 'method', body: '技能全文：逐字保留对白。' }])
  assert.match(packet, /她已经进门/)
  assert.match(packet, /技能全文：逐字保留对白/)
  assert.equal(packet.includes('第二镜意图'), false)
  assert.equal(packet.includes('这不是技能全文'), false)
})

test('stale recovery leaves active executions under their own timeout and only recovers abandoned work', () => {
  const node = { id: 'active-agent', type: 'agent', status: 'generating', lastRequest: { at: 1 }, attempts: 0 }
  const project = { id: 'active-project', nodes: [node] }
  const data = { projects: { [project.id]: project } }
  assert.equal(recoverStaleGenerations(data, 25 * 60000, (candidate, active) => candidate.id === project.id && active.id === node.id), false)
  assert.equal(node.status, 'generating')
  assert.equal(node.attempts, 0)
  assert.equal(recoverStaleGenerations(data, 25 * 60000, () => false), true)
  assert.equal(node.status, 'error')
  assert.equal(node.attempts, 1)
})

test('a canvas save cannot put a finished node back into generating', () => {
  const stored = { nodes: [{ id: 'imagenode001', status: 'done', error: '', media: { id: 'media-image-00000001' }, prompt: '新提示词' }] }
  const incoming = { nodes: [{ id: 'imagenode001', status: 'generating', error: '', media: null, prompt: '用户改过的提示词' }] }
  keepServerGeneration(stored, incoming)
  assert.equal(incoming.nodes[0].status, 'done')
  assert.equal(incoming.nodes[0].media.id, 'media-image-00000001')
  assert.equal(incoming.nodes[0].prompt, '用户改过的提示词')
  const data = { projects: { one: { nodes: [
    { id: 'imagenode001', type: MEDIA_TYPE, status: 'generating', lastRequest: { at: 1 } },
    { id: 'imagenode002', type: MEDIA_TYPE, status: 'generating', lastRequest: { at: Date.now() } },
    { id: 'agentnode001', type: 'agent', status: 'generating' },
  ] } } }
  assert.equal(recoverStaleGenerations(data, Date.now()), true)
  assert.equal(data.projects.one.nodes[0].status, 'error')
  assert.equal(data.projects.one.nodes[1].status, 'generating')
  assert.equal(data.projects.one.nodes[2].status, 'generating')
  assert.ok(data.projects.one.nodes[2].lastRequest.at)
  const storedGraph = {
    nodes: [
      { id: 'scriptnode01', status: 'idle' },
      { id: 'imagenode001', status: 'idle', title: '灰档司' },
    ],
    edges: [{ id: 'edge-scene-1', from: 'scriptnode01', to: 'imagenode001', role: 'source' }],
  }
  const stale = { nodes: [{ id: 'scriptnode01', status: 'generating', prompt: '本地' }], edges: [] }
  mergeClientSave(storedGraph, stale, { nodeIds: ['scriptnode01'], edgeIds: [] })
  assert.equal(stale.nodes.map((node) => node.id).join(','), 'scriptnode01,imagenode001')
  assert.equal(stale.edges[0].id, 'edge-scene-1')
  const deleted = { nodes: [{ id: 'scriptnode01', status: 'idle' }], edges: [] }
  mergeClientSave(storedGraph, deleted, { nodeIds: ['scriptnode01', 'imagenode001'], edgeIds: ['edge-scene-1'] })
  assert.deepEqual(deleted.nodes.map((node) => node.id), ['scriptnode01'])
  assert.equal(deleted.edges.length, 0)
})

test('video input uses the picture file, not the node id', () => {
  const record = mediaRecord({
    id: 'node-id-is-not-a-file',
    media: { id: 'e0df4c02-4c66-417d-9b55-04549b356f8e', remoteUrl: 'https://example.invalid/a.jpg', mime: 'image/jpeg', kind: 'image' },
  })
  assert.equal(record.id, 'e0df4c02-4c66-417d-9b55-04549b356f8e')
  assert.equal(record.remoteUrl, 'https://example.invalid/a.jpg')
  assert.equal(mediaRecord({ id: 'only-a-node', type: MEDIA_TYPE }), null)
})

test('theater mode blocks the terminal in the tool layer and still allows reading a file', () => {
  const cwd = '/workspace/demo-project'
  assert.equal(theaterToolDenial('standard', 'terminal_open'), undefined)
  assert.match(theaterToolDenial('theater', 'terminal_open'), /theater_canvas/)
  assert.match(theaterToolDenial('theater', 'bash'), /theater_canvas/)
  for (const name of ['send_message', 'list_agents', 'spawn_teammate', 'interrupt_agent', 'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update']) {
    assert.match(theaterToolDenial('theater', name), /只用 team_post/)
    assert.equal(theaterToolDenial('theater', name, {}, cwd, true), undefined)
  }
  assert.match(theaterToolDenial('theater', 'wait_agent'), /不要 wait_agent/)
  assert.equal(theaterToolDenial('theater', 'wait_agent', {}, cwd, true), undefined)
  assert.equal(theaterToolDenial('theater', 'read_file'), undefined)
  assert.equal(theaterToolDenial('theater', 'edit_node'), undefined)
  assert.equal(theaterToolDenial('theater', 'team_post'), undefined)
  assert.equal(theaterToolDenial('standard', 'spawn_teammate'), undefined)
  assert.match(theaterToolDenial('theater', 'grep'), /theater_canvas/)
  assert.match(theaterToolDenial('theater', 'write'), /theater_canvas/)
  assert.equal(theaterToolDenial('theater', 'read'), undefined)
  assert.equal(theaterToolDenial('theater', 'glob'), undefined)
  assert.equal(theaterToolDenial('theater', 'theater_canvas'), undefined)
  assert.equal(theaterToolDenial('theater', 'read', { file_path: `${cwd}/核心大纲.md` }, cwd), undefined)
  assert.match(theaterToolDenial('theater', 'read', { file_path: `${cwd}/.ai-theater/canvas.json` }, cwd), /不要读取画布存储文件/)
  assert.match(theaterToolDenial('theater', 'glob', { path: `${cwd}/.ai-theater` }, cwd), /不要读取画布存储文件/)
  assert.match(theaterToolDenial('theater', 'read', { file_path: '/opt/host/dsh/service.js' }, cwd), /当前工作区/)
  assert.match(theaterToolDenial('theater', 'glob', { path: '/opt/host/dsh' }, cwd), /当前工作区/)
  assert.equal(theaterToolDenial('theater', 'bash', {}, cwd, true), undefined)
  assert.equal(theaterToolDenial('theater', 'read', { file_path: `${cwd}/service.js` }, cwd, true), undefined)
  assert.equal(theaterToolDenial('theater', 'glob', { pattern: '**/*.{js,mjs}', path: cwd }, cwd, true), undefined)
})

test('the theater agent skill tells it how to create nodes without asking', () => {
  const skill = theaterAgentSkill()
  assert.equal(skill.name, 'theater-canvas')
  assert.match(skill.description, /without asking|build nodes/i)
  assert.match(skill.content, /upsert_node/)
  assert.match(skill.content, /compile_python/)
  assert.match(skill.content, /current workspace/i)
  assert.match(skill.content, /internal child agents/i)
  assert.match(skill.content, /governed by canvas settings/i)
})

test('the next layer sits to the right and siblings stack in that column', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本' },
      { id: 'directnode1', type: 'record', title: '导演' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '甲' },
      { id: 'imagenode002', type: MEDIA_TYPE, title: '乙' },
      { id: 'videonode001', type: MEDIA_TYPE, title: '第一镜' },
    ],
    edges: [
      { id: 'edge-direct1', from: 'scriptnode01', to: 'directnode1', role: 'source' },
      { id: 'edge-image-01', from: 'directnode1', to: 'imagenode001', role: 'source' },
      { id: 'edge-image-02', from: 'scriptnode01', to: 'imagenode001', role: 'source' },
      { id: 'edge-image-03', from: 'directnode1', to: 'imagenode002', role: 'source' },
      { id: 'edge-image-04', from: 'scriptnode01', to: 'imagenode002', role: 'source' },
      { id: 'edge-video-01', from: 'imagenode001', to: 'videonode001', role: 'source' },
    ],
  })
  for (const id of ['scriptnode01', 'directnode1', 'imagenode001', 'imagenode002', 'videonode001']) placeLayerNode(project, id)
  const at = Object.fromEntries(project.nodes.map((node) => [node.id, node]))
  assert.ok(at.directnode1.x > at.scriptnode01.x)
  assert.equal(at.imagenode001.x, at.imagenode002.x)
  assert.ok(at.imagenode001.x > at.directnode1.x)
  assert.notEqual(at.imagenode001.y, at.imagenode002.y)
  assert.ok(at.videonode001.x > at.imagenode001.x)
})

test('a linked skill is applied even before its name is stored on the node', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'skillnode001', type: 'skill', title: 'clear-expression' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '沈阙' },
    ],
    edges: [{ id: 'edge-skill-1', from: 'skillnode001', to: 'imagenode001', role: 'skill' }],
  })
  assert.deepEqual(skillNamesOn(project, project.nodes[1]), ['clear-expression'])
})

test('bundled skills fill in when the workspace has none of that name', async () => {
  const dir = await mkdtemp(`${tmpdir()}/ai-theater-skills-`)
  const skills = await readSkills(dir)
  const names = skills.map((skill) => skill.name)
  assert.deepEqual(names, [...new Set(names)].sort((a, b) => a.localeCompare(b)))
  for (const name of ['clear-expression', 'graph-loop', 'plan-interview', 'theater-canvas', 'workflow-builder']) {
    assert.ok(names.includes(name), `missing bundled skill: ${name}`)
  }
  for (const removed of ['canvas-dev-loop', 'creative-core', 'creative-direction', 'asset-development', 'script-development', 'video-direction', 'first-film-script', 'first-film-image', 'first-film-video', 'drama-skill-evolution', 'short-drama']) {
    assert.equal(names.includes(removed), false, `pruned skill still present: ${removed}`)
  }
  const builder = await readSkillBody(dir, 'workflow-builder')
  assert.match(builder.body, /compile_graphdown/i)
  const music = await readSkillBody(dir, 'music')
  assert.equal(music, null)
})

test('skills wired to the lead are copied into the workspace and unwired ones leave', async () => {
  const dir = await mkdtemp(`${tmpdir()}/ai-theater-lead-skills-`)
  const project = withMainAgent(normalizeProject({ id: 'project-0001', nodes: [], edges: [] }))
  await saveCanvas(dir, { revision: 1, activeProjectId: project.id, projects: { [project.id]: project } })
  const copied = await readFile(`${dir}/.agents/skills/theater-canvas/SKILL.md`, 'utf8')
  assert.match(copied, /upsert_node/)
  const skill = project.nodes.find((node) => node.type === 'skill')
  skill.title = 'workflow-builder'
  await syncLeadSkills(dir, { [project.id]: project })
  assert.match(await readFile(`${dir}/.agents/skills/workflow-builder/SKILL.md`, 'utf8'), /compile_graphdown/)
  await syncLeadSkills(dir, { [project.id]: { nodes: [], edges: [] } })
  await assert.rejects(readFile(`${dir}/.agents/skills/workflow-builder/SKILL.md`, 'utf8'))
})

test('new leads start with only the canvas capability skill', () => {
  const project = withMainAgent(blankProject('试'))
  const lead = project.nodes.find((node) => node.type === 'lead')
  const titles = project.nodes.filter((node) => node.type === 'skill').map((node) => node.title).sort()
  assert.deepEqual(titles, ['theater-canvas'])
  for (const title of titles) {
    const skill = project.nodes.find((node) => node.title === title)
    assert.equal(project.edges.some((edge) => edge.from === skill.id && edge.to === lead.id && edge.role === 'skill'), true)
  }
  const again = ensureLeadSkills(project)
  assert.equal(again.nodes.filter((node) => node.type === 'skill').length, 1)
})

test('default canvas skill is seeded once and intentional removal survives reload', () => {
  const project = withMainAgent(blankProject('custom workflow'))
  const removed = project.nodes.find((node) => node.title === 'theater-canvas')
  project.nodes = project.nodes.filter((node) => node.id !== removed.id)
  project.edges = project.edges.filter((edge) => edge.from !== removed.id)
  const loaded = ensureLeadSkills(normalizeProject(project))
  assert.equal(loaded.leadSkillsInitialized, true)
  assert.equal(loaded.nodes.some((node) => node.title === 'theater-canvas'), false)
})

test('stale client saves cannot replace server write-back edge evidence', () => {
  const stored = normalizeProject({ nodes: [
    { id: 'writer', type: 'agent' }, { id: 'result', type: 'record' }, { id: 'other', type: 'record' },
  ], edges: [{ id: 'write-edge', from: 'writer', to: 'result', role: 'target', readHash: 'server-input', targetHash: 'server-target', selfStamp: 'server-output', sourceStamp: 'server-source', loopCount: 2, verdict: 'pass' }] })
  const incoming = structuredClone(stored)
  Object.assign(incoming.edges[0], { readHash: 'old-input', targetHash: 'old-target', selfStamp: 'old-output', sourceStamp: 'old-source', loopCount: 1, verdict: 'revise', priority: 10 })
  mergeClientSave(stored, incoming)
  for (const key of ['readHash', 'targetHash', 'selfStamp', 'sourceStamp', 'loopCount', 'verdict']) assert.equal(incoming.edges[0][key], stored.edges[0][key])
  assert.equal(incoming.edges[0].priority, 10)
  for (const patch of [{ id: 'new-write-edge' }, { to: 'other' }, { role: 'source' }]) {
    const forged = structuredClone(incoming)
    Object.assign(forged.edges[0], patch)
    mergeClientSave(stored, forged)
    assert.equal(forged.edges[0].readHash, '')
    assert.equal(forged.edges[0].targetHash, '')
    assert.equal(forged.edges[0].selfStamp, '')
    assert.equal(forged.edges[0].sourceStamp, '')
    assert.equal(forged.edges[0].loopCount, 0)
    assert.equal(forged.edges[0].verdict, '')
  }
})

test('a draft keeps the last JSON object when the model also repeats the example', () => {
  const text = '只返回 JSON: {"body":"..."}\n{"body":"第1场\\n沈阙：今天收租。"}'
  assert.equal(parseNodeDraft(text, 'record').body, '第1场\n沈阙：今天收租。')
})

test('an exit card is empty unless the reader returns one', () => {
  assert.equal(parseExitCard('她面向门口'), '')
  assert.equal(parseExitCard('{"exit":"她面向门口，左手拿伞"}'), '她面向门口，左手拿伞')
})

test('a write-back edge can point at its own input without becoming a dependency', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '第1场', status: 'done' },
      { id: 'agentnode001', type: 'agent', title: '生图' },
      { id: 'reviewnode01', type: 'agent', title: '评审' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '旧图' },
    ],
    edges: [
      { id: 'edge-source1', from: 'scriptnode01', to: 'agentnode001', role: 'source' },
      { id: 'edge-target1', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10, loopLimit: 1 },
      { id: 'edge-readimg1', from: 'imagenode001', to: 'reviewnode01', role: 'source' },
      { id: 'edge-target2', from: 'reviewnode01', to: 'imagenode001', role: 'target', priority: 1, loopLimit: 3 },
    ],
  })
  assert.equal(project.edges.length, 4)
  const back = connectNodes(project, 'reviewnode01', 'scriptnode01', 'target')
  assert.equal(back.ok, true)
  assert.equal(back.project.edges.some((edge) => edge.role === 'target' && edge.to === 'scriptnode01'), true)
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  image.inputHash = nodeInputHash(project, image).hash
  const script = project.nodes.find((node) => node.id === 'scriptnode01')
  script.inputHash = nodeInputHash(project, script).hash
  assert.deepEqual(autoReadyIds(project), ['agentnode001'])
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  writer.inputHash = nodeInputHash(project, writer).hash
  const edge = project.edges.find((item) => item.id === 'edge-target1')
  const settled = settleWriteBack(edge, writer.inputHash, contentStamp(image), contentStamp({ ...image, prompt: '新图' }), 'revise')
  Object.assign(edge, settled)
  image.prompt = '新图'
  image.status = 'done'
  image.media = { id: 'completed-image', kind: 'image' }
  writer.status = 'done'
  image.inputHash = nodeInputHash(project, image).hash
  writer.inputHash = nodeInputHash(project, writer).hash
  assert.deepEqual(autoReadyIds(project), ['reviewnode01'])
  const review = project.nodes.find((node) => node.id === 'reviewnode01')
  const reviewEdge = project.edges.find((item) => item.id === 'edge-target2')
  reviewEdge.selfStamp = contentStamp(image)
  const post = nodeInputHash(project, review).hash
  reviewEdge.readHash = post
  reviewEdge.loopCount = 1
  reviewEdge.verdict = 'revise'
  assert.equal(nodeInputHash(project, review).hash, post)
  assert.deepEqual(autoReadyIds(project), ['reviewnode01'])
  const stopped = settleWriteBack({ ...reviewEdge, loopCount: 2 }, post, 'a', 'b', 'revise')
  assert.equal(stopped.verdict, 'limit')
  assert.equal(stopped.review, 'needs-review')
  const passed = settleWriteBack(reviewEdge, post, 'a', 'b', 'pass')
  assert.equal(passed.verdict, 'pass')
  assert.equal(passed.review, '')
})

test('a write-back limit above 3 is kept and does not stop on the third revision', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', body: '再写' },
      { id: 'outlinenode1', type: 'record' },
    ],
    edges: [{ id: 'edge-target1', from: 'agentnode001', to: 'outlinenode1', role: 'target', loopLimit: 5 }],
  })
  const edge = project.edges[0]
  assert.equal(edge.loopLimit, 5)
  const third = settleWriteBack({ ...edge, loopCount: 2, readHash: 'same' }, 'same', 'before', 'after', 'revise')
  assert.equal(third.loopCount, 3)
  assert.equal(third.verdict, 'revise')
  const fifth = settleWriteBack({ ...edge, loopCount: 4, readHash: 'same' }, 'same', 'before', 'after', 'revise')
  assert.equal(fifth.loopCount, 5)
  assert.equal(fifth.verdict, 'limit')
})

test('a write-back already at 99 stays at 99 and stops as a limit', () => {
  const settled = settleWriteBack({ loopLimit: 99, loopCount: 99, readHash: 'same' }, 'same', 'before', 'after', 'revise')
  assert.equal(settled.loopCount, 99)
  assert.equal(settled.verdict, 'limit')
  const passed = settleWriteBack({ loopLimit: 99, loopCount: 99, readHash: 'same' }, 'same', 'before', 'after', 'pass')
  assert.equal(passed.loopCount, 99)
  assert.equal(passed.verdict, 'pass')
})

test('automatic run starts a node only after its upstream is ready', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'outlinenode1', type: 'record', prompt: '原文', status: 'done' },
      { id: 'scriptnode01', type: 'record', prompt: '写剧本' },
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '定妆' },
    ],
    edges: [
      { id: 'edge-000001', from: 'outlinenode1', to: 'scriptnode01', role: 'source' },
      { id: 'edge-000002', from: 'scriptnode01', to: 'imagenode001', role: 'source' },
    ],
  })
  const outline = project.nodes.find((node) => node.id === 'outlinenode1')
  outline.inputHash = nodeInputHash(project, outline).hash
  assert.deepEqual(autoReadyIds(project), ['imagenode001'])
  const script = project.nodes.find((node) => node.id === 'scriptnode01')
  script.status = 'done'
  script.body = '第1场'
  script.inputHash = nodeInputHash(project, script).hash
  assert.deepEqual(autoReadyIds(project), ['imagenode001'])
  script.status = 'error'

  assert.deepEqual(autoReadyIds(project), [])
})

test('an upstream error holds a stale downstream image', () => {
  const imageProject = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '上游已经失败', status: 'error', error: 'gateway' },
      { id: 'imagenode002', type: MEDIA_TYPE, prompt: '下游仍要画', inputHash: 'stale-downstream' },
    ],
    edges: [{ id: 'edge-source1', from: 'imagenode001', to: 'imagenode002', role: 'source' }],
  })
  assert.notEqual(imageProject.nodes.find((node) => node.id === 'imagenode001').status, 'generating')
  assert.equal(autoReadyIds(imageProject).includes('imagenode002'), false)
  imageProject.nodes.find((node) => node.id === 'imagenode001').status = 'generating'
  assert.equal(autoReadyIds(imageProject).includes('imagenode002'), false)

  const textProject = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', body: '第1场', status: 'error', error: 'tool' },
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '定妆', inputHash: 'stale-downstream' },
    ],
    edges: [{ id: 'edge-source1', from: 'scriptnode01', to: 'imagenode001', role: 'source' }],
  })
  assert.equal(autoReadyIds(textProject).includes('imagenode001'), false)
  textProject.nodes.find((node) => node.id === 'scriptnode01').status = 'generating'
  assert.equal(autoReadyIds(textProject).includes('imagenode001'), false)

  const waiting = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', status: 'idle' },
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '定妆', inputHash: 'stale-downstream' },
    ],
    edges: [{ id: 'edge-source1', from: 'scriptnode01', to: 'imagenode001', role: 'source' }],
  })
  assert.equal(autoReadyIds(waiting).includes('imagenode001'), false)
})

test('a failed or paused higher-priority writer does not block the lower-priority edge', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '高优先级', status: 'idle' },
      { id: 'agentnode002', type: 'agent', title: '低优先级', status: 'idle' },
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '角色' },
    ],
    edges: [
      { id: 'edge-high01', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10 },
      { id: 'edge-low001', from: 'agentnode002', to: 'imagenode001', role: 'target', priority: 1 },
    ],
  })
  const high = project.nodes.find((node) => node.id === 'agentnode001')
  const low = project.nodes.find((node) => node.id === 'agentnode002')
  const lowEdge = (edges) => edges.some((edge) => edge.id === 'edge-low001')
  assert.equal(openTargetEdges(project, high).length, 1)
  assert.equal(lowEdge(openTargetEdges(project, low)), false)
  high.status = 'error'
  assert.equal(lowEdge(openTargetEdges(project, low)), true)
  high.status = 'idle'
  high.paused = true
  assert.equal(lowEdge(openTargetEdges(project, low)), true)
  high.paused = false
  high.frozen = true
  assert.equal(lowEdge(openTargetEdges(project, low)), true)
  high.frozen = false
  high.status = 'generating'
  assert.equal(lowEdge(openTargetEdges(project, low)), false)
})

test('a generating higher-priority writer still blocks while paused or frozen', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '高优先级', status: 'generating', paused: true },
      { id: 'agentnode002', type: 'agent', title: '低优先级', status: 'idle' },
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '角色' },
    ],
    edges: [
      { id: 'edge-high01', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10 },
      { id: 'edge-low001', from: 'agentnode002', to: 'imagenode001', role: 'target', priority: 1 },
    ],
  })
  const high = project.nodes.find((node) => node.id === 'agentnode001')
  const low = project.nodes.find((node) => node.id === 'agentnode002')
  const lowEdge = (edges) => edges.some((edge) => edge.id === 'edge-low001')
  assert.equal(lowEdge(openTargetEdges(project, low)), false)
  high.paused = false
  high.frozen = true
  assert.equal(lowEdge(openTargetEdges(project, low)), false)
})

test('a settled media write-back can run, and a script write-back cannot', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'done' },
      { id: 'reviewnode01', type: 'agent', title: '评审', body: '看图', status: 'done' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
      { id: 'agentnode002', type: 'agent', title: '摄像', body: '拍开场', status: 'done' },
      { id: 'videonode001', type: MEDIA_TYPE, title: '开场', prompt: '石径', inputHash: 'stale-video' },
      { id: 'agentnode003', type: 'agent', title: '编剧', body: '写剧本', status: 'done' },
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '第1场\n沈阙进门。', status: 'done' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10, verdict: 'pass' },
      { id: 'edge-image02', from: 'reviewnode01', to: 'imagenode001', role: 'target', priority: 1 },
      { id: 'edge-video01', from: 'agentnode002', to: 'videonode001', role: 'target', verdict: 'limit' },
      { id: 'edge-script1', from: 'agentnode003', to: 'scriptnode01', role: 'target', verdict: 'pass' },
    ],
  })
  const settle = (edgeId, verdict) => {
    const edge = project.edges.find((item) => item.id === edgeId)
    const writer = project.nodes.find((node) => node.id === edge.from)
    edge.verdict = verdict
    edge.sourceStamp = sourceStampOf(project, writer.id)
    edge.readHash = nodeInputHash(project, writer).hash
  }
  settle('edge-image01', 'pass')
  settle('edge-video01', 'limit')
  settle('edge-script1', 'pass')
  assert.equal(autoReadyIds(project).includes('imagenode001'), false)
  assert.equal(autoReadyIds(project).includes('videonode001'), true)
  assert.equal(autoReadyIds(project).includes('scriptnode01'), false)
  for (const verdict of ['pass', 'unchanged', 'limit']) {
    settle('edge-image02', verdict)
    assert.equal(autoReadyIds(project).includes('imagenode001'), true, verdict)
    assert.equal(autoReadyIds(project).includes('agentnode001'), false, verdict)
    assert.equal(autoReadyIds(project).includes('reviewnode01'), false, verdict)
  }
  project.edges.find((edge) => edge.id === 'edge-image02').verdict = ''
  assert.equal(autoReadyIds(project).includes('imagenode001'), false)
  settle('edge-image02', 'pass')
  project.nodes.find((node) => node.id === 'imagenode001').prompt = ''
  settle('edge-image01', 'pass')
  settle('edge-image02', 'pass')
  assert.equal(autoReadyIds(project).includes('imagenode001'), false)
})

test('a pass without a source stamp does not select the picture', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'done' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const edge = project.edges[0]
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  edge.readHash = nodeInputHash(project, writer).hash
  edge.sourceStamp = ''
  assert.equal(autoReadyIds(project).includes(image.id), false)
  edge.sourceStamp = sourceStampOf(project, writer.id)
  assert.equal(autoReadyIds(project).includes(image.id), true)
})

test('a failed writer does not block a settled picture, and stopped writers still leave it selected', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '高优先级', status: 'error', error: 'gateway' },
      { id: 'agentnode002', type: 'agent', title: '低优先级', status: 'done', body: '画角色' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
    ],
    edges: [
      { id: 'edge-high01', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10 },
      { id: 'edge-low001', from: 'agentnode002', to: 'imagenode001', role: 'target', priority: 1, verdict: 'pass' },
    ],
  })
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const low = project.nodes.find((node) => node.id === 'agentnode002')
  const lowEdge = project.edges.find((edge) => edge.id === 'edge-low001')
  lowEdge.sourceStamp = sourceStampOf(project, low.id)
  lowEdge.readHash = nodeInputHash(project, low).hash
  assert.equal(autoReadyIds(project).includes(image.id), true)
  low.status = 'error'
  assert.equal(autoReadyIds(project).includes(image.id), true)
  low.status = 'done'
  low.paused = true
  assert.equal(autoReadyIds(project).includes(image.id), true)
  low.paused = false
  low.frozen = true
  assert.equal(autoReadyIds(project).includes(image.id), true)
  lowEdge.sourceStamp = ''
  assert.equal(autoReadyIds(project).includes(image.id), false)
})

test('a paused generating writer blocks a settled picture, and a paused idle writer does not', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'generating', paused: true },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const edge = project.edges[0]
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const settle = () => {
    edge.sourceStamp = sourceStampOf(project, writer.id)
    edge.readHash = nodeInputHash(project, writer).hash
  }
  settle()
  assert.equal(autoReadyIds(project).includes(image.id), false)
  writer.status = 'idle'
  settle()
  assert.equal(autoReadyIds(project).includes(image.id), true)
  writer.status = 'generating'
  writer.paused = false
  writer.frozen = true
  settle()
  assert.equal(autoReadyIds(project).includes(image.id), false)
  writer.status = 'idle'
  settle()
  assert.equal(autoReadyIds(project).includes(image.id), true)
})

test('a paused generating higher-priority writer blocks a settled lower-priority picture', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '高优先级', body: '先画', status: 'generating', paused: true },
      { id: 'agentnode002', type: 'agent', title: '低优先级', body: '画角色', status: 'done' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
    ],
    edges: [
      { id: 'edge-high01', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10 },
      { id: 'edge-low001', from: 'agentnode002', to: 'imagenode001', role: 'target', priority: 1, verdict: 'pass' },
    ],
  })
  const high = project.nodes.find((node) => node.id === 'agentnode001')
  const low = project.nodes.find((node) => node.id === 'agentnode002')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const lowEdge = project.edges.find((edge) => edge.id === 'edge-low001')
  lowEdge.sourceStamp = sourceStampOf(project, low.id)
  lowEdge.readHash = nodeInputHash(project, low).hash
  assert.equal(autoReadyIds(project).includes(image.id), false)
  high.paused = false
  high.frozen = true
  assert.equal(autoReadyIds(project).includes(image.id), false)
  high.frozen = false
  high.paused = true
  high.status = 'idle'
  assert.equal(autoReadyIds(project).includes(image.id), true)
})

test('a fingerprint written while a higher-priority writer is generating does not refresh the picture', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '高优先级', body: '先画', status: 'generating' },
      { id: 'agentnode002', type: 'agent', title: '低优先级', body: '画角色', status: 'done' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生' },
    ],
    edges: [
      { id: 'edge-high01', from: 'agentnode001', to: 'imagenode001', role: 'target', priority: 10 },
      { id: 'edge-low001', from: 'agentnode002', to: 'imagenode001', role: 'target', priority: 1, verdict: 'pass' },
    ],
  })
  const high = project.nodes.find((node) => node.id === 'agentnode001')
  const low = project.nodes.find((node) => node.id === 'agentnode002')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const highEdge = project.edges.find((edge) => edge.id === 'edge-high01')
  const lowEdge = project.edges.find((edge) => edge.id === 'edge-low001')
  const settle = (edge, writer) => {
    edge.verdict = 'pass'
    edge.sourceStamp = sourceStampOf(project, writer.id)
    edge.readHash = nodeInputHash(project, writer).hash
  }
  settle(lowEdge, low)
  image.inputHash = nodeInputHash(project, image).hash
  assert.equal(image.inputHash, nodeInputHash(project, image).hash)
  assert.equal(autoReadyIds(project).includes(image.id), false)
  high.status = 'idle'
  settle(highEdge, high)
  settle(lowEdge, low)
  assert.equal(image.inputHash, nodeInputHash(project, image).hash)
  assert.equal(autoReadyIds(project).includes(image.id), true)
  image.inputHash = 'stale-before-picture'
  assert.equal(autoReadyIds(project).includes(image.id), true)
  image.status = 'done'
  image.media = { id: 'media-image-1', kind: 'image', mime: 'image/png', remoteUrl: '' }
  image.inputHash = nodeInputHash(project, image).hash
  assert.equal(autoReadyIds(project).includes(image.id), false)
})

test('the only failed writer still selects a settled picture', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'error', error: 'gateway' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const edge = project.edges[0]
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  edge.sourceStamp = sourceStampOf(project, writer.id)
  edge.readHash = nodeInputHash(project, writer).hash
  assert.equal(autoReadyIds(project).includes(image.id), true)
})

test('the only failed writer without a source stamp does not select the picture', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'error', error: 'gateway' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', inputHash: 'stale-image' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const edge = project.edges[0]
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  edge.readHash = nodeInputHash(project, writer).hash
  edge.sourceStamp = ''
  const ready = autoReadyIds(project)
  assert.equal(ready.includes(image.id), false)
  assert.equal(ready.includes(writer.id), false)
  assert.equal(writer.error, 'gateway')
  assert.equal(edge.sourceStamp, '')
})

test('a failed media node stays selectable after one failure and drops out after a second', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '摄像', body: '拍开场', status: 'idle' },
      { id: 'videonode001', type: MEDIA_TYPE, title: '开场', prompt: '石径', status: 'error', error: 'gateway', attempts: 1 },
    ],
    edges: [
      { id: 'edge-video01', from: 'agentnode001', to: 'videonode001', role: 'target', verdict: 'pass' },
    ],
  })
  const video = project.nodes.find((node) => node.id === 'videonode001')
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const edge = project.edges[0]
  edge.sourceStamp = sourceStampOf(project, writer.id)
  edge.readHash = nodeInputHash(project, writer).hash
  video.media = null
  video.inputHash = nodeInputHash(project, video).hash
  assert.equal(writer.status, 'idle')
  assert.equal(video.media, null)
  assert.equal(video.inputHash, nodeInputHash(project, video).hash)
  assert.equal(reviewRun(project, video.id).nodes.find((node) => node.id === video.id).action, 'stale')
  assert.equal(autoReadyIds(project, {}, 1).includes(video.id), true)
  assert.equal(autoReadyIds(project, {}, 0).includes(video.id), false)
  video.attempts = 2
  assert.equal(reviewRun(project, video.id).nodes.find((node) => node.id === video.id).action, 'stale')
  assert.equal(autoReadyIds(project, {}, 1).includes(video.id), false)
  video.attempts = 0
  assert.equal(reviewRun(project, video.id).nodes.find((node) => node.id === video.id).action, 'stale')
  assert.equal(autoReadyIds(project, {}, 1).includes(video.id), true)
})

test('a generating media node that times out records an attempt and is selected once while the budget is open', () => {
  const now = 1_700_000_000_000
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'idle' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', status: 'generating', lastRequest: { at: now - 4 * 60 * 1000 - 1 }, attempts: 0 },
      { id: 'imagenode002', type: MEDIA_TYPE, title: '未超时', prompt: '十七岁书生', status: 'generating', lastRequest: { at: now - 4 * 60 * 1000 + 1 }, attempts: 2 },
      { id: 'imagenode003', type: MEDIA_TYPE, title: '已试五次', prompt: '十七岁书生', status: 'generating', lastRequest: { at: now - 5 * 60 * 1000 }, attempts: 5 },
      { id: 'imagenode004', type: MEDIA_TYPE, title: '已到上限', prompt: '十七岁书生', status: 'generating', lastRequest: { at: now - 5 * 60 * 1000 }, attempts: 99 },
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '第一场', status: 'generating', lastRequest: { at: now - 4 * 60 * 1000 - 1 }, attempts: 5 },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const fresh = project.nodes.find((node) => node.id === 'imagenode002')
  const aged = project.nodes.find((node) => node.id === 'imagenode003')
  const capped = project.nodes.find((node) => node.id === 'imagenode004')
  const script = project.nodes.find((node) => node.id === 'scriptnode01')
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const edge = project.edges.find((item) => item.id === 'edge-image01')
  const freshBefore = {
    status: fresh.status,
    attempts: fresh.attempts,
    error: fresh.error,
    at: fresh.lastRequest.at,
  }
  assert.equal(recoverStaleGenerations({ projects: { [project.id]: project } }, now), true)
  assert.equal(image.status, 'error')
  assert.equal(image.attempts, 1)
  assert.equal(aged.status, 'error')
  assert.equal(aged.attempts, 6)
  assert.equal(capped.status, 'error')
  assert.equal(capped.attempts, 100)
  assert.equal(script.status, 'error')
  assert.equal(script.attempts, 6)
  assert.equal(fresh.status, freshBefore.status)
  assert.equal(fresh.attempts, freshBefore.attempts)
  assert.equal(fresh.error, freshBefore.error)
  assert.equal(fresh.lastRequest.at, freshBefore.at)
  edge.sourceStamp = sourceStampOf(project, writer.id)
  edge.readHash = nodeInputHash(project, writer).hash
  image.media = null
  image.images = []
  image.inputHash = nodeInputHash(project, image).hash
  assert.equal(image.media, null)
  assert.equal(image.images.length, 0)
  assert.equal(image.inputHash, nodeInputHash(project, image).hash)
  assert.equal(edge.verdict, 'pass')
  assert.equal(Boolean(edge.sourceStamp), true)
  assert.equal(edge.readHash, nodeInputHash(project, writer).hash)
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), true)
  image.attempts = 2
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), false)
  image.attempts = 1
  assert.equal(autoReadyIds(project, {}, 0).includes(image.id), false)
  image.attempts = 0
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), true)
})

test('a generating agent that times out records an attempt and becomes an error', () => {
  const now = 1_700_000_000_000
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '写手', body: '写这场', status: 'generating', lastRequest: { at: now - 20 * 60 * 1000 - 1 }, attempts: 0 },
      { id: 'agentnode002', type: 'agent', title: '未超时', body: '写这场', status: 'generating', lastRequest: { at: now - 20 * 60 * 1000 + 1 }, attempts: 3 },
      { id: 'agentnode003', type: 'agent', title: '已试五次', body: '写这场', status: 'generating', lastRequest: { at: now - 21 * 60 * 1000 }, attempts: 5 },
      { id: 'agentnode004', type: 'agent', title: '已到上限', body: '写这场', status: 'generating', lastRequest: { at: now - 21 * 60 * 1000 }, attempts: 99 },
    ],
    edges: [],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  const fresh = project.nodes.find((node) => node.id === 'agentnode002')
  const aged = project.nodes.find((node) => node.id === 'agentnode003')
  const capped = project.nodes.find((node) => node.id === 'agentnode004')
  const freshBefore = {
    status: fresh.status,
    attempts: fresh.attempts,
    error: fresh.error,
    at: fresh.lastRequest.at,
  }
  assert.equal(recoverStaleGenerations({ projects: { [project.id]: project } }, now), true)
  assert.equal(agent.status, 'error')
  assert.equal(agent.attempts, 1)
  assert.equal(aged.status, 'error')
  assert.equal(aged.attempts, 6)
  assert.equal(capped.status, 'error')
  assert.equal(capped.attempts, 100)
  assert.equal(fresh.status, freshBefore.status)
  assert.equal(fresh.attempts, freshBefore.attempts)
  assert.equal(fresh.error, freshBefore.error)
  assert.equal(fresh.lastRequest.at, freshBefore.at)
})

test('a failed image gateway failure is selected once while the budget is open', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'idle' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', status: 'error', error: 'gateway', attempts: 1 },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const edge = project.edges[0]
  edge.sourceStamp = sourceStampOf(project, writer.id)
  edge.readHash = nodeInputHash(project, writer).hash
  image.media = null
  image.images = []
  image.inputHash = nodeInputHash(project, image).hash
  assert.equal(writer.status, 'idle')
  assert.equal(image.status, 'error')
  assert.equal(image.attempts, 1)
  assert.equal(image.media, null)
  assert.equal(image.images.length, 0)
  assert.equal(image.inputHash, nodeInputHash(project, image).hash)
  assert.equal(edge.verdict, 'pass')
  assert.equal(Boolean(edge.sourceStamp), true)
  assert.equal(edge.readHash, nodeInputHash(project, writer).hash)
  assert.equal(reviewRun(project, image.id).nodes.find((node) => node.id === image.id).action, 'stale')
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), true)
  image.attempts = 2
  assert.equal(reviewRun(project, image.id).nodes.find((node) => node.id === image.id).action, 'stale')
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), false)
  image.attempts = 1
  assert.equal(autoReadyIds(project, {}, 0).includes(image.id), false)
  image.attempts = 0
  assert.equal(reviewRun(project, image.id).nodes.find((node) => node.id === image.id).action, 'stale')
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), true)
})

test('a failed picture with an empty fingerprint stays selectable after one failure', () => {
  for (const spec of [
    { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生' },
    { id: 'videonode001', type: MEDIA_TYPE, title: '开场', prompt: '石径' },
  ]) {
    const project = normalizeProject({
      id: 'project-0001',
      nodes: [
        { id: 'agentnode001', type: 'agent', title: '写手', body: '写这场', status: 'idle' },
        { ...spec, status: 'error', error: 'gateway', attempts: 1, inputHash: '' },
      ],
      edges: [
        { id: 'edge-media01', from: 'agentnode001', to: spec.id, role: 'target', verdict: 'pass' },
      ],
    })
    const media = project.nodes.find((node) => node.id === spec.id)
    const writer = project.nodes.find((node) => node.id === 'agentnode001')
    const edge = project.edges[0]
    edge.sourceStamp = sourceStampOf(project, writer.id)
    edge.readHash = nodeInputHash(project, writer).hash
    media.media = null
    if (media.type === 'image') media.images = []
    const action = () => reviewRun(project, media.id).nodes.find((node) => node.id === media.id).action
    assert.equal(media.inputHash, '', spec.type)
    assert.equal(media.attempts, 1, spec.type)
    assert.equal(action(), 'stale', spec.type)
    assert.equal(autoReadyIds(project, {}, 1).includes(media.id), true, spec.type)
    media.attempts = 2
    assert.equal(action(), 'stale', spec.type)
    assert.equal(autoReadyIds(project, {}, 1).includes(media.id), false, spec.type)
    media.attempts = 1
    assert.equal(autoReadyIds(project, {}, 0).includes(media.id), false, spec.type)
    media.attempts = 0
    assert.equal(action(), 'stale', spec.type)
    assert.equal(autoReadyIds(project, {}, 1).includes(media.id), true, spec.type)
    media.attempts = 1
    media.inputHash = 'stale-before-change'
    assert.notEqual(nodeInputHash(project, media).hash, media.inputHash, spec.type)
    assert.equal(action(), 'stale', spec.type)
    assert.equal(autoReadyIds(project, {}, 1).includes(media.id), true, spec.type)
    media.inputHash = nodeInputHash(project, media).hash
    assert.equal(action(), 'stale', spec.type)
    assert.equal(autoReadyIds(project, {}, 1).includes(media.id), true, spec.type)
  }
})

test('a failed plan does not select a node with broken context', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'imagenode001', type: MEDIA_TYPE, prompt: '定妆', inputHash: 'stale-image', context: { mode: 'explicit', nodeIds: ['missingnode1'] } },
    ],
    edges: [],
  })
  assert.equal(reviewRun(project, 'imagenode001').ok, false)
  assert.equal(autoReadyIds(project).includes('imagenode001'), false)
})

test('a writer whose context names a missing node is not auto-selected', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '坏写手', body: '写这场', context: { mode: 'explicit', nodeIds: ['missingnode1'] } },
      { id: 'scriptnode01', type: 'record', title: '第1集' },
      { id: 'agentnode002', type: 'agent', title: '正常写手', body: '写大纲' },
      { id: 'outlinenode1', type: 'record', title: '大纲' },
    ],
    edges: [
      { id: 'edge-target01', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
      { id: 'edge-target02', from: 'agentnode002', to: 'outlinenode1', role: 'target' },
    ],
  })
  const broken = project.nodes.find((node) => node.id === 'agentnode001')
  assert.equal(reviewRun(project, broken.id).ok, false)
  assert.equal(openTargetEdges(project, broken).length, 1)
  assert.equal(autoReadyIds(project).includes(broken.id), false)
  assert.equal(autoReadyIds(project).includes('agentnode002'), true)
})

test('restarting several finished images is visible before it runs', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'imagenode001', type: MEDIA_TYPE, title: '沈阙', status: 'done', prompt: '旧图', media: { id: 'media-shen', kind: 'image', mime: 'image/jpeg', remoteUrl: '' } },
      { id: 'imagenode002', type: MEDIA_TYPE, title: '周扒皮', status: 'done', prompt: '旧图', media: { id: 'media-zhou', kind: 'image', mime: 'image/jpeg', remoteUrl: '' } },
      { id: 'agentnode001', type: 'agent', title: '第1集身份图 · 沈阙' },
      { id: 'agentnode002', type: 'agent', title: '第1集身份图 · 周扒皮' },
      { id: 'videonode001', type: MEDIA_TYPE, title: '第1段', status: 'idle' },
      { id: 'agentnode003', type: 'agent', title: '第1段视频' },
    ],
    edges: [
      { id: 'edge-target01', from: 'agentnode001', to: 'imagenode001', role: 'target' },
      { id: 'edge-target02', from: 'agentnode002', to: 'imagenode002', role: 'target' },
      { id: 'edge-target03', from: 'agentnode003', to: 'videonode001', role: 'target' },
    ],
  })
  const titles = finishedRewrites(project, ['agentnode001', 'agentnode002', 'agentnode003']).map((node) => node.title)
  assert.deepEqual(titles, ['沈阙', '周扒皮'])
})

test('a placed outline does not keep its script agent from starting', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'outlinenode1', type: 'record', title: '核心大纲', body: '第一集正文', status: 'idle' },
      { id: 'agentnode001', type: 'agent', title: '第1集编剧', body: '只写第一集' },
      { id: 'scriptnode01', type: 'record', title: '第1集', body: '' },
    ],
    edges: [
      { id: 'edge-source01', from: 'outlinenode1', to: 'agentnode001', role: 'source' },
      { id: 'edge-target01', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
    ],
  })
  assert.deepEqual(autoReadyIds(project), ['agentnode001'])
})

test('an outline prompt starts its writer when nobody has to fill the body', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'outlinenode1', type: 'record', title: '本场', prompt: '一个人进门', body: '' },
      { id: 'agentnode001', type: 'agent', title: '编剧', body: '写这场' },
      { id: 'scriptnode01', type: 'record' },
    ],
    edges: [
      { id: 'edge-source01', from: 'outlinenode1', to: 'agentnode001', role: 'source' },
      { id: 'edge-target01', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
    ],
  })
  assert.deepEqual(autoReadyIds(project), ['agentnode001'])
})

test('an outline an agent still has to write keeps the next writer waiting', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'planner0001', type: 'agent', title: '策划', body: '写大纲' },
      { id: 'outlinenode1', type: 'record', title: '本场', prompt: '已有提示', body: '' },
      { id: 'agentnode001', type: 'agent', title: '编剧', body: '写这场' },
      { id: 'scriptnode01', type: 'record' },
    ],
    edges: [
      { id: 'edge-plan01', from: 'planner0001', to: 'outlinenode1', role: 'target' },
      { id: 'edge-source01', from: 'outlinenode1', to: 'agentnode001', role: 'source' },
      { id: 'edge-target01', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
    ],
  })
  const ready = autoReadyIds(project)
  assert.equal(ready.includes('agentnode001'), false)
  assert.equal(ready.includes('planner0001'), true)
})

test('a document lands in the outline body even when the same call clears body', () => {
  const placed = placeFileText({ id: 'ep1-outline', type: 'record', title: '第一集原文', body: '', file: '核心大纲.md' }, '第一集全文')
  assert.equal(placed.body, '第一集全文')
  assert.equal(placed.prompt, '')
})

test('one image agent can write many images or split into one worker each', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '第1场', status: 'done' },
      { id: 'agentnode001', type: 'agent', title: '生图', dispatch: 'split' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '甲' },
      { id: 'imagenode002', type: MEDIA_TYPE, title: '乙' },
    ],
    edges: [
      { id: 'edge-source1', from: 'scriptnode01', to: 'agentnode001', role: 'source' },
      { id: 'edge-target1', from: 'agentnode001', to: 'imagenode001', role: 'target' },
      { id: 'edge-target2', from: 'agentnode001', to: 'imagenode002', role: 'target' },
    ],
  })
  const script = project.nodes.find((node) => node.id === 'scriptnode01')
  script.inputHash = nodeInputHash(project, script).hash
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  assert.equal(openTargetEdges(project, agent).length, 2)
  const split = splitAgentNodes(project, 'agentnode001')
  assert.equal(split.created.length, 2)
  assert.equal(split.project.edges.some((edge) => edge.role === 'target' && edge.from === 'agentnode001'), false)
  const workers = split.project.nodes.filter((node) => node.templateId === 'agentnode001')
  assert.equal(workers.length, 2)
  for (const worker of workers) {
    assert.equal(worker.dispatch, 'shared')
    assert.equal(split.project.edges.filter((edge) => edge.role === 'target' && edge.from === worker.id).length, 1)
    assert.equal(split.project.edges.some((edge) => edge.role === 'source' && edge.from === 'scriptnode01' && edge.to === worker.id), true)
  }
})

test('agents on the same team node share its message channel', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'teamnode0001', type: 'team', title: '第1集', body: '甲是红衣', channel: [{ from: '生图', text: '甲是红衣', at: '2026-10-29T00:00:00.000Z' }] },
      { id: 'agentnode001', type: 'agent', title: '生图' },
      { id: 'reviewnode01', type: 'agent', title: '评审' },
    ],
    edges: [
      { id: 'edge-team001', from: 'teamnode0001', to: 'agentnode001', role: 'source' },
      { id: 'edge-team002', from: 'teamnode0001', to: 'reviewnode01', role: 'source' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  assert.equal(readersOf(project, 'teamnode0001').map((node) => node.id).sort().join(','), 'agentnode001,reviewnode01')
  assert.equal(teamsFor(project, agent.id)[0].id, 'teamnode0001')
  assert.equal(compilePacket(project, agent, []).split('甲是红衣').length - 1, 1)
})

test('an image request sends only its own prompt, not upstream skills or the series', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'skillnode001', type: 'skill', title: 'image', body: '技能全文不要出图' },
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '整集剧情' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '身份 · 沈阙', body: '只定沈阙', prompt: '十七岁书生，蓝布袍，设定图' },
    ],
    edges: [
      { id: 'edge-skill-1', from: 'skillnode001', to: 'imagenode001', role: 'skill' },
      { id: 'edge-script01', from: 'scriptnode01', to: 'imagenode001', role: 'source' },
    ],
  })
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const prompt = composePrompt(project, image)
  assert.equal(prompt, '十七岁书生，蓝布袍，设定图')
  assert.doesNotMatch(prompt, /技能全文/)
  assert.doesNotMatch(prompt, /整集剧情/)
})

test('agents of the same type share one skill node', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '身份图 · 甲' },
      { id: 'agentnode002', type: 'agent', title: '身份图 · 乙' },
      { id: 'agent-video', type: 'agent', title: '视频' },
      { id: 'skillnode001', type: 'skill', title: 'creative-core', folderId: 'foldernode01' },
      { id: 'skillnode002', type: 'skill', title: 'creative-core' },
      { id: 'skill-video01', type: 'skill', title: 'video' },
      { id: 'foldernode01', type: 'folder', title: '技能', collapsed: true },
    ],
    edges: [
      { id: 'edge-skill-1', from: 'skillnode001', to: 'agentnode001', role: 'skill' },
    ],
  })
  const catalog = [
    { name: 'creative-core', description: '共同基础' },
    { name: 'video', description: '视频' },
    { name: 'video-direction', description: '视频导演' },
  ]
  const first = project.nodes.find((node) => node.id === 'agentnode002')
  const video = project.nodes.find((node) => node.id === 'agent-video')
  shareSkillNodes(project, first, ['creative-core'], catalog)
  shareSkillNodes(project, video, ['video', 'video-direction', 'creative-core'], catalog)
  const cores = project.nodes.filter((node) => node.type === 'skill' && node.title === 'creative-core')
  assert.equal(cores.length, 1)
  assert.equal(cores[0].folderId, '')
  const linked = project.edges.filter((edge) => edge.role === 'skill' && edge.from === cores[0].id).map((edge) => edge.to).sort()
  assert.deepEqual(linked, ['agent-video', 'agentnode001', 'agentnode002'])
  const videoSkill = project.nodes.find((node) => node.type === 'skill' && node.title === 'video')
  assert.equal(project.edges.some((edge) => edge.from === videoSkill.id && edge.to === 'agent-video' && edge.role === 'skill'), true)
  assert.equal(project.nodes.filter((node) => node.type === 'skill' && node.title === 'video-direction').length, 1)
})

test('generating a content node resolves to the agent that writes it', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agent-direction', type: 'agent', title: '第1集导演' },
      { id: 'direction-ep1', type: 'record', title: '第1集导演方向' },
      { id: 'script-ep1', type: 'record', title: '第1集' },
    ],
    edges: [
      { id: 'edge-target01', from: 'agent-direction', to: 'direction-ep1', role: 'target' },
    ],
  })
  assert.equal(writerAgent(project, 'direction-ep1').id, 'agent-direction')
  assert.equal(writerAgent(project, 'agent-direction').id, 'agent-direction')
  assert.equal(writerAgent(project, 'script-ep1'), null)
})

test('a done media node with no media stays ready after a terminal write-back', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'done' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', status: 'done' },
      { id: 'agentnode002', type: 'agent', title: '摄像', body: '拍开场', status: 'done' },
      { id: 'videonode001', type: MEDIA_TYPE, title: '开场', prompt: '石径', status: 'done' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
      { id: 'edge-video01', from: 'agentnode002', to: 'videonode001', role: 'target', verdict: 'unchanged' },
    ],
  })
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const video = project.nodes.find((node) => node.id === 'videonode001')
  const imageWriter = project.nodes.find((node) => node.id === 'agentnode001')
  const videoWriter = project.nodes.find((node) => node.id === 'agentnode002')
  const imageEdge = project.edges.find((edge) => edge.id === 'edge-image01')
  const videoEdge = project.edges.find((edge) => edge.id === 'edge-video01')
  const stamp = (edge, writer) => {
    edge.sourceStamp = sourceStampOf(project, writer.id)
    edge.readHash = 'drifted-after-settlement'
  }
  stamp(imageEdge, imageWriter)
  stamp(videoEdge, videoWriter)
  image.inputHash = nodeInputHash(project, image).hash
  video.inputHash = nodeInputHash(project, video).hash
  assert.equal(reviewRun(project, image.id).nodes.find((node) => node.id === image.id).action, 'stale')
  assert.equal(reviewRun(project, video.id).nodes.find((node) => node.id === video.id).action, 'stale')
  assert.equal(autoReadyIds(project).includes(image.id), true)
  assert.equal(autoReadyIds(project).includes(video.id), true)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), false)
  assert.equal(autoReadyIds(project).includes(videoWriter.id), false)
  assert.equal(openTargetEdges(project, imageWriter).some((edge) => edge.id === imageEdge.id), false)
  assert.equal(openTargetEdges(project, videoWriter).some((edge) => edge.id === videoEdge.id), false)
  for (const verdict of ['unchanged', 'limit']) {
    imageEdge.verdict = verdict
    assert.equal(autoReadyIds(project).includes(image.id), true, verdict)
  }
  imageEdge.readHash = nodeInputHash(project, imageWriter).hash
  imageEdge.verdict = 'pass'
  assert.equal(autoReadyIds(project).includes(image.id), true)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), false)
  imageWriter.status = 'generating'
  assert.equal(autoReadyIds(project).includes(image.id), false)
  assert.equal(autoReadyIds(project).includes(video.id), true)
  imageWriter.status = 'done'
  imageEdge.verdict = ''
  assert.equal(autoReadyIds(project).includes(image.id), false)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), true)
  imageEdge.verdict = 'pass'
  imageEdge.sourceStamp = ''
  assert.equal(autoReadyIds(project).includes(image.id), false)
  imageEdge.sourceStamp = sourceStampOf(project, imageWriter.id)
  image.media = { id: 'media-image-000001', kind: 'image', mime: 'image/png', remoteUrl: '' }
  image.inputHash = nodeInputHash(project, image).hash
  assert.equal(autoReadyIds(project).includes(image.id), false)
  imageEdge.readHash = 'drifted-after-settlement'
  assert.equal(autoReadyIds(project).includes(image.id), false)
  assert.equal(openTargetEdges(project, imageWriter).some((edge) => edge.id === imageEdge.id), true)
  imageEdge.readHash = nodeInputHash(project, imageWriter).hash
  image.media = null
  image.inputHash = nodeInputHash(project, image).hash
  imageWriter.paused = true
  imageEdge.readHash = 'drifted-after-settlement'
  assert.equal(autoReadyIds(project).includes(image.id), false)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), false)
  imageWriter.paused = false
  imageWriter.frozen = true
  assert.equal(autoReadyIds(project).includes(image.id), false)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), false)
  imageWriter.frozen = false
  imageWriter.status = 'error'
  imageWriter.error = 'gateway'
  assert.equal(autoReadyIds(project).includes(image.id), false)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), false)
  imageWriter.status = 'done'
  imageWriter.error = ''
  imageEdge.readHash = nodeInputHash(project, imageWriter).hash
  imageWriter.paused = true
  assert.equal(autoReadyIds(project).includes(image.id), true)
  assert.equal(autoReadyIds(project).includes(imageWriter.id), false)
})

test('a retryable failed writer stays closed when the media hash drifts', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '生图', body: '画角色', status: 'error', error: 'gateway', attempts: 1 },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '角色', prompt: '十七岁书生', status: 'done' },
    ],
    edges: [
      { id: 'edge-image01', from: 'agentnode001', to: 'imagenode001', role: 'target', verdict: 'pass' },
    ],
  })
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const writer = project.nodes.find((node) => node.id === 'agentnode001')
  const edge = project.edges.find((item) => item.id === 'edge-image01')
  edge.sourceStamp = sourceStampOf(project, writer.id)
  edge.readHash = 'drifted-after-settlement'
  image.inputHash = nodeInputHash(project, image).hash
  assert.equal(writer.status, 'error')
  assert.equal(writer.attempts, 1)
  assert.equal(Boolean(String(image.prompt || '').trim()), true)
  assert.equal(image.media, null)
  assert.equal(edge.verdict, 'pass')
  assert.ok(edge.sourceStamp)
  assert.notEqual(edge.readHash, nodeInputHash(project, writer).hash)
  assert.equal(openTargetEdges(project, writer).some((item) => item.id === edge.id), false)
  assert.equal(autoReadyIds(project, {}, 1).includes(writer.id), false)
  assert.equal(autoReadyIds(project, {}, 1).includes(image.id), false)
})

test('a finished write stays done until its source text changes', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'scriptnode01', type: 'record', title: '剧本', body: '第1场', status: 'done' },
      { id: 'agentnode001', type: 'agent', title: '第1镜', status: 'done' },
      { id: 'videonode001', type: MEDIA_TYPE, title: '第1镜', status: 'done', prompt: '开场', media: { id: 'media-1', kind: 'video', mime: 'video/mp4', remoteUrl: 'http://127.0.0.1/a.mp4' } },
    ],
    edges: [
      { id: 'edge-source01', from: 'scriptnode01', to: 'agentnode001', role: 'source' },
      { id: 'edge-target01', from: 'agentnode001', to: 'videonode001', role: 'target', verdict: 'limit', readHash: 'old', loopCount: 1 },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  assert.equal(openTargetEdges(project, agent).length, 0)
  const edge = project.edges.find((item) => item.id === 'edge-target01')
  edge.sourceStamp = sourceStampOf(project, agent.id)
  edge.readHash = nodeInputHash(project, agent).hash
  assert.equal(openTargetEdges(project, agent).length, 0)
  project.nodes.find((node) => node.id === 'scriptnode01').body = '第1场，她抬起头'
  assert.equal(openTargetEdges(project, agent).length, 1)
})

test('a finished upstream node does not keep the next agent waiting', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'videonode001', type: MEDIA_TYPE, title: '第1镜', status: 'done', prompt: '开场', media: { id: 'media-1', kind: 'video', mime: 'video/mp4', remoteUrl: 'http://127.0.0.1/a.mp4' }, inputHash: 'old' },
      { id: 'agentnode002', type: 'agent', title: '第2镜', status: 'idle' },
      { id: 'videonode002', type: MEDIA_TYPE, title: '第2镜', status: 'idle' },
    ],
    edges: [
      { id: 'edge-prev0001', from: 'videonode001', to: 'agentnode002', role: 'source' },
      { id: 'edge-target01', from: 'agentnode002', to: 'videonode002', role: 'target' },
    ],
  })
  assert.equal(autoReadyIds(project).includes('agentnode002'), false)
  const previous = project.nodes.find((node) => node.id === 'videonode001')
  previous.inputHash = nodeInputHash(project, previous).hash
  assert.ok(autoReadyIds(project).includes('agentnode002'))
  const edges = [{ role: 'target', from: 'agentnode002', to: 'videonode002', readHash: 'before', verdict: 'limit' }]
  adoptRunHash(edges, 'agentnode002', 'before', 'after')
  assert.equal(edges[0].readHash, 'after')
  adoptRunHash(edges, 'agentnode002', 'before', 'later')
  assert.equal(edges[0].readHash, 'after')
})

test('the writer receives the script on its own left, not nodes further upstream', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'outlinenode1', type: 'record', title: '大纲', body: '更上游的大纲不要带上' },
      { id: 'scriptnode01', type: 'record', title: '第1集 回家相拥', body: '母亲在门口等年轻人' },
      { id: 'agentnode001', type: 'agent', title: '导演', body: '根据左侧剧本写导演方向' },
      { id: 'directnode1', type: 'record', title: '导演方向' },
    ],
    edges: [
      { id: 'edge-outline', from: 'outlinenode1', to: 'scriptnode01', role: 'source' },
      { id: 'edge-script', from: 'scriptnode01', to: 'agentnode001', role: 'source' },
      { id: 'edge-target', from: 'agentnode001', to: 'directnode1', role: 'target' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  const direction = project.nodes.find((node) => node.id === 'directnode1')
  const packet = compilePacket(project, agent, [], direction)
  assert.equal(packet.split('母亲在门口等年轻人').length - 1, 1)
  assert.equal(packet.includes('更上游的大纲不要带上'), false)
})

test('one shared direction is copied once, not once per other shot', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'directnode1', type: 'record', title: '呈现方向', body: '只此一份的门口冷暖光' },
      { id: 'agentnode001', type: 'agent', title: '身份图 · 陈妈妈', body: '只写陈妈妈' },
      { id: 'imagenode001', type: MEDIA_TYPE, title: '陈妈妈' },
      { id: 'imagenode002', type: MEDIA_TYPE, title: '陈可' },
      { id: 'imagenode003', type: MEDIA_TYPE, title: '门口' },
    ],
    edges: [
      { id: 'edge-style01', from: 'directnode1', to: 'agentnode001', role: 'source' },
      { id: 'edge-style02', from: 'directnode1', to: 'imagenode001', role: 'source' },
      { id: 'edge-style03', from: 'directnode1', to: 'imagenode002', role: 'source' },
      { id: 'edge-style04', from: 'directnode1', to: 'imagenode003', role: 'source' },
      { id: 'edge-target01', from: 'agentnode001', to: 'imagenode001', role: 'target' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  const image = project.nodes.find((node) => node.id === 'imagenode001')
  const packet = compilePacket(project, agent, [], image)
  assert.equal(packet.split('只此一份的门口冷暖光').length - 1, 1)
  assert.equal(packet.includes('陈可'), false)
})

test('the packet keeps the writer task and does not cut a short input', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '编剧', body: '只写官印落下', prompt: '用短句' },
      { id: 'scriptnode01', type: 'record', title: '官印', prompt: '写盖印这一下', body: '旧草稿' },
      { id: 'specnode01', type: 'record', title: '画面规格', body: '实拍仙侠' },
    ],
    edges: [
      { id: 'edge-spec01', from: 'specnode01', to: 'scriptnode01', role: 'source' },
      { id: 'edge-target01', from: 'agentnode001', to: 'scriptnode01', role: 'target' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  const script = project.nodes.find((node) => node.id === 'scriptnode01')
  const packet = compilePacket(project, agent, [{ name: 'first-film-script', body: '短技能正文' }], script)
  assert.equal(packet.split('只写官印落下').length - 1, 1)
  assert.equal(packet.split('实拍仙侠').length - 1, 1)
  assert.equal(packet.split('短技能正文').length - 1, 1)
  assert.equal(packet.includes('旧草稿'), false)
  assert.equal(packet.split('写盖印这一下').length - 1, 1)
  const alone = compilePacket(project, script, [])
  assert.equal(alone.split('只写官印落下').length - 1, 1)
  const long = '尾字'.repeat(13000)
  const longPacket = compilePacket(project, script, [], { ...script, id: 'scriptnode02' })
  const fed = compilePacket({
    nodes: [...project.nodes, { id: 'sourcenode01', type: 'record', body: long }],
    edges: [{ from: 'sourcenode01', to: 'scriptnode01' }],
  }, script, [])
  assert.ok(fed.length > 24000)
  assert.ok(fed.includes(long))
  assert.equal(longPacket.includes(long), false)
  const before = nodeInputHash(project, agent).hash
  agent.x = 40
  agent.y = 80
  assert.equal(nodeInputHash(project, agent).hash, before)
  agent.body = '改成写神使核账'
  assert.notEqual(nodeInputHash(project, agent).hash, before)
})

test('stage reports do not invent an automatic workflow or forbid lead tools', () => {
  const done = leadSettleText(['「雨夜公交站」已完成'], false, false)
  assert.match(done, /这一阶段的节点已经写完/)
  assert.doesNotMatch(done, /下一轮|workflow_status|不要.*工具|短剧才/)
  assert.equal(leadSettleText(['「雨夜公交站」已完成'], false, false, { enabled: false, status: 'running' }), done)
  const busy = leadSettleText(['「雨夜公交站」已完成'], true, false)
  assert.match(busy, /还有节点在写/)
  assert.doesNotMatch(busy, /请继续创建/)
  const failed = leadSettleText(['「雨夜公交站」失败：empty-output'], false, true)
  assert.match(failed, /可以重试/)
  assert.match(failed, /empty-output/)
  assert.doesNotMatch(failed, /下一轮|自动开始|不要.*工具/)
})

test('enabled workflow reports describe the actual gate and keep status tools available', () => {
  const expected = {
    idle: /尚未运行/,
    running: /后续调度以工作流状态和全局运行控制为准/,
    revising: /当前轮次、会话和诊断/,
    'awaiting-acceptance': /等待验收，尚未完成/,
    complete: /状态为 complete/,
    exhausted: /停止自动迭代.*等待用户决策/,
    paused: /工作流已暂停/,
  }
  for (const [status, pattern] of Object.entries(expected)) {
    const text = leadSettleText(['「规格」已完成'], false, false, { enabled: true, status })
    assert.match(text, pattern)
    assert.match(text, /workflow_status/)
    assert.doesNotMatch(text, /下一轮由画布自动开始|不要.*工具|短剧才/)
  }
  const busy = leadSettleText(['「规格」已完成'], true, false, { enabled: true, status: 'running' })
  assert.match(busy, /还有节点在写/)
  assert.match(busy, /workflow_status/)
  const failed = leadSettleText(['「测试」失败：exit 1'], false, true, { enabled: true, status: 'exhausted' })
  assert.match(failed, /exit 1/)
  assert.match(failed, /停止自动迭代/)
  assert.match(failed, /等待用户决策/)
})

test('a failed node can be retried without reporting every quiet success', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'agentnode001', type: 'agent', title: '实现', status: 'error', error: 'tool', attempts: 1, inputHash: 'old' },
      { id: 'outlinenode1', type: 'record', title: '实现结果', status: 'error', error: 'tool', attempts: 1 },
    ],
    edges: [{ id: 'edge-target01', from: 'agentnode001', to: 'outlinenode1', role: 'target', verdict: 'revise', readHash: 'old' }],
  })
  assert.equal(autoReadyIds(project, {}, 0).includes('agentnode001'), false)
  assert.equal(autoReadyIds(project, {}, 1).includes('agentnode001'), true)
  const retryAgent = project.nodes.find((node) => node.id === 'agentnode001')
  retryAgent.attempts = 9
  assert.equal(autoReadyIds(project, {}, 9).includes('agentnode001'), true)
  retryAgent.attempts = 10
  assert.equal(autoReadyIds(project, {}, 9).includes('agentnode001'), false)
  retryAgent.attempts = 98
  assert.equal(autoReadyIds(project, {}, 99).includes('agentnode001'), true)
  retryAgent.attempts = 99
  assert.equal(autoReadyIds(project, {}, 99).includes('agentnode001'), true)
  retryAgent.attempts = 10
  assert.equal(prepareRetry(project, 'outlinenode1'), 'agentnode001')
  const agent = project.nodes.find((node) => node.id === 'agentnode001')
  assert.equal(agent.status, 'idle')
  assert.equal(agent.inputHash, '')
  assert.equal(project.edges[0].verdict, '')
  const outline = project.nodes.find((node) => node.id === 'outlinenode1')
  assert.equal(shouldReport(outline, { report: 'auto' }, true, 1), false)
  outline.attempts = 2
  outline.status = 'error'
  assert.equal(shouldReport(outline, { report: 'auto' }, false, 1), true)
  assert.equal(shouldReport({ ...outline, attempts: 99 }, { report: 'auto' }, false, 99), false)
  assert.equal(shouldReport({ ...outline, attempts: 98 }, { report: 'auto' }, false, 99), false)
  assert.equal(shouldReport({ ...outline, status: 'done', review: '' }, { report: 'never' }, false, 1), false)
  assert.equal(shouldReport({ status: 'done', review: '' }, { report: 'auto' }, true, 1), false)
  assert.equal(clampRetry(undefined), null)
  assert.equal(clampRetry(null), null)
  assert.equal(clampRetry(''), null)
  assert.equal(clampRetry(Number.NaN), null)
  assert.equal(clampRetry(0), 0)
  assert.equal(clampRetry(-1), 0)
  assert.equal(clampRetry(3), 3)
  assert.equal(clampRetry(9), 9)
  assert.equal(clampRetry(100), 100)
})

test('teammates respect source dependencies while still receiving team messages', () => {
  const project = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'teamnode0001', type: 'team', title: '开发团队' },
      { id: 'agentspec001', type: 'agent', title: '规格', role: 'writer', status: 'idle' },
      { id: 'agentimpl001', type: 'agent', title: '实现', role: 'developer', status: 'idle', checks: ['node --test'] },
      { id: 'outlinespec01', type: 'record', title: '规格大纲', status: 'idle' },
      { id: 'outlineimpl01', type: 'record', title: '实现结果', status: 'idle' },
    ],
    edges: [
      { id: 'edge-team-spec', from: 'teamnode0001', to: 'agentspec001', role: 'source' },
      { id: 'edge-team-impl', from: 'teamnode0001', to: 'agentimpl001', role: 'source' },
      { id: 'edge-spec-out', from: 'agentspec001', to: 'outlinespec01', role: 'target' },
      { id: 'edge-impl-out', from: 'agentimpl001', to: 'outlineimpl01', role: 'target' },
      { id: 'edge-chain', from: 'outlinespec01', to: 'agentimpl001', role: 'source' },
    ],
  })
  const ready = autoReadyIds(project, {}, 0)
  assert.equal(ready.includes('agentspec001'), true)
  assert.equal(ready.includes('agentimpl001'), false)
  const packet = compilePacket(project, project.nodes.find((node) => node.id === 'agentimpl001'))
  project.nodes.find((node) => node.id === 'teamnode0001').channel = [{ from: '规格', text: '规格已定' }]
  const withNotes = compilePacket(project, project.nodes.find((node) => node.id === 'agentimpl001'))
  assert.match(withNotes, /规格已定/)
  assert.equal(packet.includes('规格已定'), false)
  assert.equal(autoReadyIds(project, {}, 0).includes('agentimpl001'), false)
  const source = project.nodes.find((node) => node.id === 'outlinespec01')
  source.status = 'generating'
  source.body = 'Partial specification'
  assert.equal(autoReadyIds(project, {}, 0).includes('agentimpl001'), false)
  source.status = 'done'
  assert.equal(autoReadyIds(project, {}, 0).includes('agentimpl001'), false)
  const writer = project.nodes.find((node) => node.id === 'agentspec001')
  writer.status = 'done'
  writer.inputHash = nodeInputHash(project, writer).hash
  assert.equal(autoReadyIds(project, {}, 0).includes('agentimpl001'), true)
})

test('a generating teammate is still a real source dependency', () => {
  const project = normalizeProject({ nodes: [
    { id: 'team', type: 'team' },
    { id: 'source', type: 'agent', status: 'generating' },
    { id: 'writer', type: 'agent' },
    { id: 'source-output', type: 'record' },
    { id: 'result', type: 'record' },
  ], edges: [
    { from: 'team', to: 'source', role: 'source' },
    { from: 'team', to: 'writer', role: 'source' },
    { from: 'source', to: 'source-output', role: 'target' },
    { from: 'source', to: 'writer', role: 'source' },
    { from: 'writer', to: 'result', role: 'target' },
  ] })
  const source = project.nodes.find((node) => node.id === 'source')
  source.inputHash = nodeInputHash(project, source).hash
  assert.equal(reviewRun(project, 'writer').nodes.find((node) => node.id === source.id).action, 'ready')
  assert.equal(autoReadyIds(project, {}, 0).includes('writer'), false)
  source.status = 'done'
  assert.equal(autoReadyIds(project, {}, 0).includes('writer'), false)
  Object.assign(project.nodes.find((node) => node.id === 'source-output'), { status: 'done', body: 'Completed output' })
  assert.equal(autoReadyIds(project, {}, 0).includes('writer'), true)
})

test('team messages change audited context without reopening completed tasks', () => {
  for (const mode of ['linked', 'explicit']) {
    const project = normalizeProject({ nodes: [
      { id: 'team', type: 'team', channel: [{ from: 'peer', text: 'Starting work' }] },
      { id: 'input', type: 'record', body: 'First input', status: 'done', data: { version: 1 } },
      { id: 'writer', type: 'agent', body: 'Write the result', status: 'done', context: { mode, nodeIds: ['input', 'team'] } },
      { id: 'result', type: 'record', body: 'Completed result', status: 'done' },
    ], edges: [
      { from: 'team', to: 'writer', role: 'source' },
      { from: 'input', to: 'writer', role: 'source' },
      { from: 'writer', to: 'result', role: 'target' },
    ] })
    const writer = project.nodes.find((node) => node.id === 'writer')
    const output = project.nodes.find((node) => node.id === 'result')
    const input = project.nodes.find((node) => node.id === 'input')
    const team = project.nodes.find((node) => node.id === 'team')
    const edge = project.edges.find((item) => item.role === 'target')
    edge.selfStamp = contentStamp(output)
    edge.sourceStamp = sourceStampOf(project, writer.id)
    edge.verdict = 'limit'
    edge.readHash = writer.inputHash = nodeInputHash(project, writer).hash
    const context = compileAgentContext(project, writer, [], output)
    assert.deepEqual(openTargetEdges(project, writer), [])
    assert.equal(autoReadyIds(project, {}, 0).includes(writer.id), false)

    team.channel.push({ from: 'peer', text: 'Implementation and checks are complete' })
    const updatedContext = compileAgentContext(project, writer, [], output)
    assert.match(updatedContext.packet, /Implementation and checks are complete/)
    assert.notEqual(updatedContext.manifest.hash, context.manifest.hash)
    assert.equal(nodeInputHash(project, writer).hash, writer.inputHash)
    assert.deepEqual(openTargetEdges(project, writer), [])
    assert.equal(autoReadyIds(project, {}, 0).includes(writer.id), false)

    for (const mutate of [() => { writer.body += ' with a new requirement' }, () => { input.body += ' updated' },
      () => { input.data.version += 1 }, () => { output.data = { format: 'json' } }]) {
      edge.readHash = writer.inputHash = nodeInputHash(project, writer).hash
      mutate()
      assert.notEqual(nodeInputHash(project, writer).hash, writer.inputHash)
      assert.equal(openTargetEdges(project, writer).length, 1)
      assert.equal(autoReadyIds(project, {}, 0).includes(writer.id), true)
    }
  }
})

test('direct executable nodes also keep team messages out of execution invalidation', () => {
  const project = normalizeProject({ nodes: [
    { id: 'team', type: 'team' },
    { id: 'result', type: MEDIA_TYPE, prompt: 'Create a picture', status: 'done', media: { id: 'completed-image-01', kind: 'image' } },
  ], edges: [{ from: 'team', to: 'result', role: 'source' }] })
  const output = project.nodes.find((node) => node.id === 'result')
  output.inputHash = nodeInputHash(project, output).hash
  assert.deepEqual(autoReadyIds(project), [])
  project.nodes.find((node) => node.id === 'team').channel.push({ from: 'peer', text: 'New progress message' })
  assert.match(compilePacket(project, output), /New progress message/)
  assert.equal(nodeInputHash(project, output).hash, output.inputHash)
  assert.deepEqual(autoReadyIds(project), [])
  output.prompt = 'Create an updated picture'
  assert.deepEqual(autoReadyIds(project), [output.id])
})

test('a registered text type stays valid after it is retired, and agent roles clean checks', () => {
  const id = 'narration'
  try {
    registerNodeType({ id, group: 'text', labelKey: 'typeOutline' })
    const node = normalizeNode({ id: 'narration01', type: id, body: '旁白' })
    assert.equal(node.type, id)
    assert.equal(TEXT_TYPES.includes(id), true)
    assert.equal(listNodeTypes().some((item) => item.id === id && item.addable === true), true)
    retireNodeType(id)
    assert.equal(getNodeType(id).addable, false)
    assert.equal(normalizeNode({ id: 'narration02', type: id, body: '旁白' }).type, id)
    assert.equal(normalizeNode({ id: 'agentnode0a', type: 'agent' }).role, 'writer')
    assert.equal(normalizeNode({ id: 'agentnode0b', type: 'agent', role: 'reviewer' }).role, 'reviewer')
    assert.deepEqual(normalizeNode({ id: 'agentnode0c', type: 'agent', role: 'runner', checks: ['node --test', 'rm -rf /'] }).checks, ['node --test'])
    assert.equal(normalizeNode({ id: 'agentnode0d', type: 'agent', role: 'developer', checks: ['node --test'] }).role, 'developer')
    assert.deepEqual(normalizeNode({ id: 'agentnode0d', type: 'agent', role: 'developer', checks: ['node --test'] }).checks, ['node --test'])
    assert.equal(normalizeNode({ id: 'recordnode01', type: 'record', body: '日志' }).type, 'record')
    assert.equal(TEXT_TYPES.includes('record'), true)
    assert.equal(workPath('/tmp/repo', 'src/a.js'), '/tmp/repo/src/a.js')
    assert.equal(workPath('/tmp/repo', '../secret'), '')
    assert.equal(workPath('/tmp/repo', '.ai-theater/canvas.json'), '')
  } finally {
    retireNodeType(id)
  }
})

test('team membership alone permits independent agents to start together', () => {
  const project = normalizeProject({
    id: 'project-dev-team',
    nodes: [
      { id: 'teamdev00001', type: 'team', title: '开发团队' },
      { id: 'agentdev0001', type: 'agent', title: '规格', role: 'writer', status: 'idle' },
      { id: 'agentdev0002', type: 'agent', title: '实现', role: 'developer', status: 'idle', checks: ['node --test'] },
      { id: 'agentdev0003', type: 'agent', title: '测试', role: 'runner', status: 'idle', checks: ['node --test'] },
      { id: 'agentdev0004', type: 'agent', title: '提交', role: 'runner', status: 'idle', checks: ['git status', 'git diff --stat', 'git add -A', 'git commit -m canvas-dev-loop'] },
      { id: 'outlinedev01', type: 'record', title: '规格', status: 'idle' },
      { id: 'outlinedev02', type: 'record', title: '实现结果', status: 'idle' },
      { id: 'outlinedev03', type: 'record', title: '测试结果', status: 'idle' },
      { id: 'outlinedev04', type: 'record', title: '提交结果', status: 'idle' },
    ],
    edges: [
      { id: 'edge-team-01', from: 'teamdev00001', to: 'agentdev0001', role: 'source' },
      { id: 'edge-team-02', from: 'teamdev00001', to: 'agentdev0002', role: 'source' },
      { id: 'edge-team-03', from: 'teamdev00001', to: 'agentdev0003', role: 'source' },
      { id: 'edge-team-04', from: 'teamdev00001', to: 'agentdev0004', role: 'source' },
      { id: 'edge-out-01', from: 'agentdev0001', to: 'outlinedev01', role: 'target' },
      { id: 'edge-out-02', from: 'agentdev0002', to: 'outlinedev02', role: 'target' },
      { id: 'edge-out-03', from: 'agentdev0003', to: 'outlinedev03', role: 'target' },
      { id: 'edge-out-04', from: 'agentdev0004', to: 'outlinedev04', role: 'target' },
    ],
  })
  assert.deepEqual(autoReadyIds(project, {}, 0), ['agentdev0001', 'agentdev0002', 'agentdev0003', 'agentdev0004'])
  const outlines = new Set(['outlinedev01', 'outlinedev02', 'outlinedev03', 'outlinedev04'])
  const agents = new Set(['agentdev0001', 'agentdev0002', 'agentdev0003', 'agentdev0004'])
  assert.equal(project.edges.some((edge) => edge.role === 'source' && outlines.has(edge.from) && agents.has(edge.to)), false)
})

test('empty static outlines and unfinished writer outputs both hold their consumers', () => {
  const open = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'outlineempty', type: 'record', title: '空大纲', body: '', prompt: '', status: 'idle' },
      { id: 'agentdown001', type: 'agent', title: '下游', body: '接着写', status: 'idle' },
      { id: 'scripttarget', type: 'record', title: '下游稿' },
    ],
    edges: [
      { id: 'edge-open-src', from: 'outlineempty', to: 'agentdown001', role: 'source' },
      { id: 'edge-open-out', from: 'agentdown001', to: 'scripttarget', role: 'target' },
    ],
  })
  assert.equal(autoReadyIds(open).includes('agentdown001'), false)
  open.nodes.find((node) => node.id === 'outlineempty').prompt = 'Authored planning input'
  assert.equal(autoReadyIds(open).includes('agentdown001'), true)

  const owed = normalizeProject({
    id: 'project-0001',
    nodes: [
      { id: 'writeragent1', type: 'agent', title: '编剧', body: '写剧本', status: 'idle' },
      { id: 'scriptempty1', type: 'record', title: '空剧本', body: '', status: 'idle' },
      { id: 'agentdown001', type: 'agent', title: '下游', body: '接着写', status: 'idle' },
      { id: 'outlineout001', type: 'record', title: '下游稿' },
    ],
    edges: [
      { id: 'edge-owed-out', from: 'writeragent1', to: 'scriptempty1', role: 'target' },
      { id: 'edge-owed-src', from: 'scriptempty1', to: 'agentdown001', role: 'source' },
      { id: 'edge-owed-next', from: 'agentdown001', to: 'outlineout001', role: 'target' },
    ],
  })
  const ready = autoReadyIds(owed)
  assert.equal(ready.includes('writeragent1'), true)
  assert.equal(ready.includes('agentdown001'), false)
})

test('a new node fills empty title, prompt, body, and data from type defaults without overwriting provided values', () => {
  const id = 'shot-note'
  try {
    registerNodeType({
      id,
      group: 'text',
      labelKey: 'typeOutline',
      defaults: {
        title: '默认标题',
        prompt: '默认提示',
        body: '默认正文',
        data: { takes: 2 },
        status: 'error',
        error: 'nope',
        media: { id: 'leaked' },
        attempts: 4,
      },
    })
    const omitted = { nodes: [{ id: 'notenode001', type: id }] }
    keepServerGeneration({ nodes: [] }, omitted)
    assert.equal(omitted.nodes[0].title, '默认标题')
    assert.equal(omitted.nodes[0].prompt, '默认提示')
    assert.equal(omitted.nodes[0].body, '默认正文')
    assert.deepEqual(omitted.nodes[0].data, { takes: 2 })
    assert.equal(omitted.nodes[0].status, 'idle')
    assert.equal(omitted.nodes[0].error, '')
    assert.equal(omitted.nodes[0].media, null)
    assert.equal(omitted.nodes[0].attempts, 0)

    const provided = { nodes: [{ id: 'notenode002', type: id, title: '用户', data: { takes: 9 } }] }
    keepServerGeneration({ nodes: [] }, provided)
    assert.equal(provided.nodes[0].title, '用户')
    assert.deepEqual(provided.nodes[0].data, { takes: 9 })
    assert.equal(Object.keys(provided.nodes[0].data).join(','), 'takes')
    assert.equal(provided.nodes[0].prompt, '默认提示')
    assert.equal(provided.nodes[0].body, '默认正文')

    const stored = { nodes: [{ id: 'notenode003', type: id, title: '旧标题', status: 'done', error: 'kept', media: { id: 'media-1' }, attempts: 2, body: '已有正文' }] }
    const again = { nodes: [{ id: 'notenode003', type: id, title: '', prompt: '', body: '', status: 'generating', attempts: 0 }] }
    keepServerGeneration(stored, again)
    assert.equal(again.nodes[0].title, '')
    assert.equal(again.nodes[0].prompt, '')
    assert.equal(again.nodes[0].body, '已有正文')
    assert.equal(again.nodes[0].status, 'done')
    assert.equal(again.nodes[0].error, 'kept')
    assert.deepEqual(again.nodes[0].media, { id: 'media-1' })
    assert.equal(again.nodes[0].attempts, 2)
  } finally {
    retireNodeType(id)
  }
})

test('normalizeNode drops generation defaults from a new batch node and keeps caller title and data', () => {
  const id = 'batch-note'
  try {
    registerNodeType({
      id,
      group: 'text',
      labelKey: 'typeOutline',
      defaults: {
        title: '默认标题',
        status: 'error',
        error: 'blocked',
        attempts: 99,
        media: { id: '0123456789abcdef', kind: 'image' },
        poster: { id: 'fedcba9876543210', kind: 'image' },
        lastRequest: { at: 1, kind: 'text' },
        inputHash: 'deadbeef',
        runs: [{ sessionId: 'session-fabricated', status: 'done', error: 'fake', messages: [{ role: 'assistant', text: 'fabricated run' }] }],
        review: 'needs-review',
        channel: [{ from: 'ghost', text: 'fabricated channel', at: '2020-01-01' }],
        liveSessionId: 'session-fabricated',
        images: [{ id: '0123456789abcdef', kind: 'image', remoteUrl: 'https://example.com/default.png' }],
        slots: [{ id: 'scene-1', text: 'fabricated slot' }],
        paused: true,
        frozen: true,
        data: { takes: 2, extra: true },
      },
    })
    const created = normalizeNode({ id: 'batchnode01', type: id })
    assert.equal(created.status, 'idle')
    assert.equal(created.error, '')
    assert.equal(created.attempts, 0)
    assert.equal(created.media, null)
    assert.equal(created.poster, null)
    assert.equal(created.lastRequest, null)
    assert.equal(created.inputHash, '')
    assert.deepEqual(created.runs, [])
    assert.equal(created.review, '')
    assert.deepEqual(created.channel, [])
    assert.equal(created.liveSessionId, '')
    assert.deepEqual(created.images, [])
    assert.deepEqual(created.slots, [])
    assert.equal(created.paused, false)
    assert.equal(created.frozen, false)
    assert.equal(created.title, '默认标题')
    assert.deepEqual(created.data, { takes: 2, extra: true })

    const supplied = normalizeNode({ id: 'batchnode02', type: id, title: '用户', data: { takes: 9 } })
    assert.equal(supplied.title, '用户')
    assert.deepEqual(supplied.data, { takes: 9 })
    assert.equal(supplied.paused, false)
    assert.equal(supplied.frozen, false)
    const kept = normalizeNode({ id: 'keptnode01', type: id, paused: true, frozen: true })
    assert.equal(kept.paused, true)
    assert.equal(kept.frozen, true)
    assert.deepEqual(kept.images, [])
    assert.deepEqual(kept.slots, [])
    assert.equal(supplied.status, 'idle')
    assert.equal(supplied.attempts, 0)
    assert.equal(supplied.error, '')
    assert.equal(supplied.media, null)
  } finally {
    retireNodeType(id)
  }
})

test('normalizeNode fills absent default data keys and keeps a caller false', () => {
  const id = 'data-merge-note'
  try {
    registerNodeType({
      id,
      group: 'text',
      labelKey: 'typeOutline',
      defaults: {
        data: { takes: 2, extra: true },
        status: 'error',
        media: { id: '0123456789abcdef', kind: 'image' },
        images: [{ id: '0123456789abcdef', kind: 'image', remoteUrl: 'https://example.com/default.png' }],
        slots: [{ id: 'scene-1', text: 'fabricated slot' }],
        paused: true,
        frozen: true,
      },
    })
    const omitted = normalizeNode({ id: 'datanode001', type: id })
    assert.deepEqual(omitted.data, { takes: 2, extra: true })
    assert.equal(omitted.status, 'idle')
    assert.equal(omitted.media, null)
    assert.deepEqual(omitted.images, [])
    assert.deepEqual(omitted.slots, [])
    assert.equal(omitted.paused, false)
    assert.equal(omitted.frozen, false)

    const caller = normalizeNode({ id: 'datanode002', type: id, data: { takes: 9 } })
    assert.deepEqual(caller.data, { takes: 9 })

    const falsy = normalizeNode({ id: 'datanode003', type: id, data: { takes: 0, extra: false, note: '' } })
    assert.equal(falsy.data.takes, 0)
    assert.equal(falsy.data.extra, false)
    assert.equal(falsy.data.note, '')
    assert.deepEqual(falsy.data, { takes: 0, extra: false, note: '' })

    const saved = { nodes: [{ id: 'datanode004', type: id, data: { takes: 9 } }] }
    keepServerGeneration({ nodes: [] }, saved)
    assert.deepEqual(saved.nodes[0].data, { takes: 9, extra: true })
    const emptySaved = { nodes: [{ id: 'datanode005', type: id, data: {} }] }
    keepServerGeneration({ nodes: [] }, emptySaved)
    assert.deepEqual(emptySaved.nodes[0].data, { takes: 2, extra: true })
    const falseSaved = { nodes: [{ id: 'datanode006', type: id, data: { takes: 0, extra: false, note: '' } }] }
    keepServerGeneration({ nodes: [] }, falseSaved)
    assert.deepEqual(falseSaved.nodes[0].data, { takes: 0, extra: false, note: '' })
  } finally {
    retireNodeType(id)
  }
})

test('a stored node does not gain default data keys, and a new upsert still fills them', async () => {
  const id = 'data-stable-note'
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-data-stable-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const sessions = new Map()
  const agents = new Map()
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const session = { id: 'session-lead', header: { id: 'session-lead', cwd } }
  sessions.set(session.id, session)
  agents.set(session.id, { id: session.id, session })
  const services = {
    agents: { get: (key) => agents.get(key) },
    sessions: { get: (key) => sessions.get(key) },
    workingDirectory: { get: (value) => value.header.cwd },
  }
  const theater = createTheater({ get: (name) => services[name] }, createStore(), createExtensions())
  try {
    registerNodeType({
      id,
      group: 'text',
      labelKey: 'typeOutline',
      defaults: { data: { takes: 2, extra: true } },
    })
    const once = normalizeProject({
      id: 'projectdata01',
      nodes: [{ id: 'storednode1', type: id, data: { takes: 9 }, status: 'done' }],
      edges: [],
    })
    const storedNode = once.nodes.find((node) => node.id === 'storednode1')
    assert.deepEqual(storedNode.data, { takes: 9 })
    assert.equal(Object.hasOwn(storedNode.data, 'extra'), false)
    const hash = nodeInputHash(once, storedNode).hash
    storedNode.inputHash = hash
    const again = normalizeProject(once)
    const kept = again.nodes.find((node) => node.id === 'storednode1')
    assert.deepEqual(kept.data, { takes: 9 })
    assert.equal(Object.hasOwn(kept.data, 'extra'), false)
    assert.equal(nodeInputHash(again, kept).hash, hash)

    const created = await theater.createProject('Data defaults', session.id)
    const projectId = created.activeProjectId
    const fresh = await theater.upsertNodes(projectId, [{ id: 'freshdata01', type: id, data: { takes: 9 } }], session.id)
    assert.equal(fresh.ok, true)
    const freshNode = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'freshdata01')
    assert.deepEqual(freshNode.data, { takes: 9, extra: true })

    const single = await theater.upsertNode(projectId, { id: 'singledata1', type: id, data: { takes: 0, extra: false, note: '' } }, session.id)
    assert.equal(single.ok, true)
    const singleNode = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'singledata1')
    assert.deepEqual(singleNode.data, { takes: 0, extra: false, note: '' })

    const replaced = await theater.upsertNode(projectId, { id: 'freshdata01', type: id, data: { takes: 9 } }, session.id)
    assert.equal(replaced.ok, true)
    const replacedNode = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'freshdata01')
    assert.deepEqual(replacedNode.data, { takes: 9 })
    assert.equal(Object.hasOwn(replacedNode.data, 'extra'), false)

    const nestedId = 'nested-stable'
    registerNodeType({
      id: nestedId,
      group: 'text',
      labelKey: 'typeOutline',
      defaults: { data: { nested: { a: 1, b: 2 }, extra: true, tags: ['default'] } },
    })
    const nestedOnce = normalizeProject({
      id: 'projectnest01',
      nodes: [{ id: 'storednest01', type: nestedId, data: { nested: { a: 0 } }, status: 'done' }],
      edges: [],
    })
    const nestedStored = nestedOnce.nodes.find((node) => node.id === 'storednest01')
    assert.deepEqual(nestedStored.data, { nested: { a: 0 } })
    const nestedHash = nodeInputHash(nestedOnce, nestedStored).hash
    nestedStored.inputHash = nestedHash
    const nestedAgain = normalizeProject(nestedOnce)
    const nestedKept = nestedAgain.nodes.find((node) => node.id === 'storednest01')
    assert.deepEqual(nestedKept.data, { nested: { a: 0 } })
    assert.equal(nodeInputHash(nestedAgain, nestedKept).hash, nestedHash)

    const nestedFresh = await theater.upsertNodes(projectId, [{
      id: 'freshnest01',
      type: nestedId,
      data: { nested: { a: 0, flag: false, note: '' }, tags: ['caller'] },
    }], session.id)
    assert.equal(nestedFresh.ok, true)
    const nestedNode = (await theater.state(session.id)).project.nodes.find((node) => node.id === 'freshnest01')
    assert.deepEqual(nestedNode.data, { nested: { a: 0, b: 2, flag: false, note: '' }, extra: true, tags: ['caller'] })
  } finally {
    retireNodeType(id)
    retireNodeType('nested-stable')
    await theater.dispose()
    if (previous == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})
