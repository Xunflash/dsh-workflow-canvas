import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as logic from '../src/logic.js'
import { nodeInputHash as nodeInputHashDirect } from '../src/logic/hashing.js'
import { normalizeProject as normalizeProjectDirect } from '../src/logic/normalize.js'
import { autoReadyIds as autoReadyIdsDirect } from '../src/logic/scheduler.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const expected = {
  "kinds": {
    "CANVAS_TEAM_TOOLS": "array",
    "CANVAS_WORKER_TOOLS": "array",
    "CONFIG_TYPES": "array",
    "EDGE_ROLES": "array",
    "NODE_HEIGHT": "number",
    "NODE_TYPES": "array",
    "NODE_WIDTH": "number",
    "REWRITE_CONFIRM_AT": "number",
    "TEXT_TYPES": "array",
    "THEATER_TOOL_ALLOW": "array",
    "THINKING": "array",
    "adoptRunHash": "function",
    "advanceDevRound": "function",
    "agentRole": "function",
    "agentTimeoutMs": "function",
    "attemptsStillOpen": "function",
    "autoReadyIds": "function",
    "blankNode": "function",
    "blankProject": "function",
    "canvasOccupants": "function",
    "clampRetry": "function",
    "cleanBlockingAlert": "function",
    "cleanMedia": "function",
    "cleanSkillAssignments": "function",
    "cleanSkillFiles": "function",
    "collectUpstream": "function",
    "compilePacket": "function",
    "composePrompt": "function",
    "connectNodes": "function",
    "contentStamp": "function",
    "dependenciesReady": "function",
    "devTeamMembers": "function",
    "ensureLeadSkills": "function",
    "evaluateConditionalSkips": "function",
    "executionPlan": "function",
    "finishedOutput": "function",
    "finishedRewrites": "function",
    "getAgentRole": "function",
    "getNodeType": "function",
    "ifUndeliveredScheduleNodeIds": "function",
    "isExecutableType": "function",
    "keepServerGeneration": "function",
    "layoutNodes": "function",
    "leadProductionWrite": "function",
    "leadSettleText": "function",
    "listAgentRoles": "function",
    "listNodeTypes": "function",
    "mainAgentNode": "function",
    "mediaRecord": "function",
    "mergeClientSave": "function",
    "mergeNodeData": "function",
    "nodeInputHash": "function",
    "normalizeEdge": "function",
    "normalizeNode": "function",
    "normalizeProject": "function",
    "openTargetEdges": "function",
    "parseExitCard": "function",
    "parseNodeDraft": "function",
    "pendingTargetEdges": "function",
    "placeAt": "function",
    "placeFileText": "function",
    "placeGeneratedNode": "function",
    "placeLayerNode": "function",
    "planGeneration": "function",
    "prepareRetry": "function",
    "readersOf": "function",
    "recordSkillTrace": "function",
    "recoverStaleGenerations": "function",
    "registerAgentRole": "function",
    "registerNodeType": "function",
    "renderProjectContext": "function",
    "retireAgentRole": "function",
    "retireNodeType": "function",
    "reviewRun": "function",
    "rewritesOf": "function",
    "runFailureClosed": "function",
    "scriptSlots": "function",
    "settleWriteBack": "function",
    "settledMediaWrite": "function",
    "shareSkillNodes": "function",
    "shouldReport": "function",
    "siblingTargetGenerating": "function",
    "skillNamesOn": "function",
    "sourceStampOf": "function",
    "splitAgentNodes": "function",
    "structuralColumn": "function",
    "summarizeNode": "function",
    "summarizeProject": "function",
    "targetInputHash": "function",
    "targetWriteReady": "function",
    "teamDeliveryPlan": "function",
    "teamMemberName": "function",
    "teamPostDecision": "function",
    "teamsFor": "function",
    "terminalLiveMediaWrite": "function",
    "theaterToolDenial": "function",
    "untilSatisfied": "function",
    "upstreamMedia": "function",
    "withMainAgent": "function",
    "workPath": "function",
    "writerAgent": "function"
  },
  "arities": {
    "adoptRunHash": 4,
    "advanceDevRound": 1,
    "agentRole": 1,
    "agentTimeoutMs": 1,
    "attemptsStillOpen": 2,
    "autoReadyIds": 1,
    "blankNode": 1,
    "blankProject": 0,
    "canvasOccupants": 1,
    "clampRetry": 1,
    "cleanBlockingAlert": 1,
    "cleanMedia": 1,
    "cleanSkillAssignments": 1,
    "cleanSkillFiles": 1,
    "collectUpstream": 2,
    "compilePacket": 2,
    "composePrompt": 2,
    "connectNodes": 4,
    "contentStamp": 1,
    "dependenciesReady": 4,
    "devTeamMembers": 1,
    "ensureLeadSkills": 1,
    "evaluateConditionalSkips": 1,
    "executionPlan": 2,
    "finishedOutput": 2,
    "finishedRewrites": 2,
    "getAgentRole": 2,
    "getNodeType": 1,
    "ifUndeliveredScheduleNodeIds": 3,
    "isExecutableType": 1,
    "keepServerGeneration": 2,
    "layoutNodes": 1,
    "leadProductionWrite": 2,
    "leadSettleText": 3,
    "listAgentRoles": 1,
    "listNodeTypes": 1,
    "mainAgentNode": 0,
    "mediaRecord": 1,
    "mergeClientSave": 3,
    "mergeNodeData": 2,
    "nodeInputHash": 2,
    "normalizeEdge": 2,
    "normalizeNode": 1,
    "normalizeProject": 2,
    "openTargetEdges": 2,
    "parseExitCard": 1,
    "parseNodeDraft": 3,
    "pendingTargetEdges": 2,
    "placeAt": 3,
    "placeFileText": 2,
    "placeGeneratedNode": 3,
    "placeLayerNode": 2,
    "planGeneration": 2,
    "prepareRetry": 2,
    "readersOf": 2,
    "recordSkillTrace": 3,
    "recoverStaleGenerations": 1,
    "registerAgentRole": 1,
    "registerNodeType": 1,
    "renderProjectContext": 1,
    "retireAgentRole": 1,
    "retireNodeType": 1,
    "reviewRun": 2,
    "rewritesOf": 2,
    "runFailureClosed": 2,
    "scriptSlots": 1,
    "settleWriteBack": 6,
    "settledMediaWrite": 2,
    "shareSkillNodes": 3,
    "shouldReport": 3,
    "siblingTargetGenerating": 2,
    "skillNamesOn": 2,
    "sourceStampOf": 2,
    "splitAgentNodes": 2,
    "structuralColumn": 2,
    "summarizeNode": 1,
    "summarizeProject": 1,
    "targetInputHash": 3,
    "targetWriteReady": 3,
    "teamDeliveryPlan": 4,
    "teamMemberName": 2,
    "teamPostDecision": 4,
    "teamsFor": 2,
    "terminalLiveMediaWrite": 2,
    "theaterToolDenial": 4,
    "untilSatisfied": 2,
    "upstreamMedia": 3,
    "withMainAgent": 1,
    "workPath": 2,
    "writerAgent": 2
  },
  "constants": {
    "NODE_WIDTH": 280,
    "NODE_HEIGHT": 240,
    "REWRITE_CONFIRM_AT": 2,
    "THINKING": [
      "",
      "low",
      "medium",
      "high",
      "xhigh",
      "max"
    ],
    "EDGE_ROLES": [
      "source",
      "feedback",
      "skill",
      "target"
    ],
    "THEATER_TOOL_ALLOW": [
      "theater_canvas",
      "read",
      "read_image",
      "glob"
    ],
    "CANVAS_WORKER_TOOLS": [
      "edit_node",
      "team_post",
      "read_file",
      "write_file",
      "run_check",
      "run_skill_script",
      "git_read"
    ],
    "CANVAS_TEAM_TOOLS": [
      "send_message",
      "list_agents",
      "spawn_teammate",
      "interrupt_agent",
      "team_task_create",
      "team_task_get",
      "team_task_list",
      "team_task_update",
      "team_post"
    ]
  },
  "sample": {
    "title": "Parity",
    "nodeIds": [
      "record01",
      "agent001"
    ],
    "statuses": [
      [
        "record01",
        "record",
        "done",
        "Note"
      ],
      [
        "agent001",
        "agent",
        "idle",
        "Worker"
      ]
    ],
    "edges": [
      [
        "edge0001",
        "record01",
        "agent001",
        "source",
        1,
        0,
        ""
      ]
    ],
    "hash": "3e68d2fbfc4544fed028ad834a22a6bbaf496ffa00cb45fc3c83ec5d3d29b50d",
    "unspecified": true,
    "ready": [],
    "cycleOk": false,
    "cycleError": "cycle",
    "settled": {
      "readHash": "abc",
      "selfStamp": "after",
      "loopCount": 1,
      "verdict": "revise",
      "review": ""
    }
  }
}

function buildSample(api) {
  const project = api.normalizeProject({
    id: 'parity-01',
    title: 'Parity',
    updatedAt: 1,
    nodes: [
      { id: 'record01', type: 'record', title: 'Note', body: 'hello', x: 10, y: 20, status: 'done' },
      { id: 'agent001', type: 'agent', title: 'Worker', prompt: 'write', x: 400, y: 20, status: 'idle' },
    ],
    edges: [
      { id: 'edge0001', from: 'record01', to: 'agent001', role: 'source' },
    ],
  })
  const agent = project.nodes.find((node) => node.id === 'agent001')
  const edges = project.edges.map((edge) => [edge.id, edge.from, edge.to, edge.role, edge.loopLimit, edge.priority, edge.readHash])
  const statuses = project.nodes.map((node) => [node.id, node.type, node.status, node.title])
  const hashed = api.nodeInputHash(project, agent)
  const ready = api.autoReadyIds(project, {}, null, 0)
  const cycle = api.connectNodes(project, 'agent001', 'record01', 'source')
  const settled = api.settleWriteBack({ role: 'target', loopLimit: 2, loopCount: 0, readHash: '' }, 'abc', 'before', 'after', 'revise')
  return {
    title: project.title,
    nodeIds: project.nodes.map((node) => node.id),
    statuses,
    edges,
    hash: hashed.hash,
    unspecified: hashed.unspecified,
    ready,
    cycleOk: cycle.ok,
    cycleError: cycle.error || '',
    settled,
  }
}

test('logic.js re-exports the original surface', () => {
  const facadeFile = resolve(root, 'src/logic.js')
  const facade = readFileSync(facadeFile, 'utf8')
  const facadeLines = facade.endsWith('\n') ? facade.split('\n').length - 1 : facade.split('\n').length
  assert.ok(facadeLines <= 150, String(facadeLines))
  assert.equal(/(^|\n)const /.test(facade), false)
  assert.equal(/(^|\n)function /.test(facade), false)
  assert.equal(/(^|\n)export function /.test(facade), false)
  assert.equal(/(^|\n)export const /.test(facade), false)
  const kinds = {}
  const arities = {}
  for (const key of Object.keys(logic).sort()) {
    const value = logic[key]
    kinds[key] = typeof value === 'function' ? 'function' : Array.isArray(value) ? 'array' : typeof value
    if (typeof value === 'function') arities[key] = value.length
  }
  assert.deepEqual(kinds, expected.kinds)
  assert.deepEqual(arities, expected.arities)
  assert.deepEqual({
    NODE_WIDTH: logic.NODE_WIDTH,
    NODE_HEIGHT: logic.NODE_HEIGHT,
    REWRITE_CONFIRM_AT: logic.REWRITE_CONFIRM_AT,
    THINKING: [...logic.THINKING],
    EDGE_ROLES: [...logic.EDGE_ROLES],
    THEATER_TOOL_ALLOW: [...logic.THEATER_TOOL_ALLOW],
    CANVAS_WORKER_TOOLS: [...logic.CANVAS_WORKER_TOOLS],
    CANVAS_TEAM_TOOLS: [...logic.CANVAS_TEAM_TOOLS],
  }, expected.constants)
  for (const name of ['record', 'agent', 'lead', 'team', 'skill', 'folder']) assert.ok(logic.NODE_TYPES.includes(name), name)
  for (const specifier of facade.match(/from '\.[^']+'/g)) {
    assert.equal(existsSync(resolve(dirname(facadeFile), specifier.slice(6, -1))), true, specifier)
  }
})

test('src/logic modules stay acyclic and do not import the facade', () => {
  const directory = resolve(root, 'src/logic')
  const files = readdirSync(directory).filter((name) => name.endsWith('.js')).sort()
  assert.deepEqual(files, ['graph-ops.js', 'hashing.js', 'normalize.js', 'persistence.js', 'query.js', 'scheduler.js', 'shared.js'])
  const edges = new Map()
  for (const name of files) {
    const file = resolve(directory, name)
    const source = readFileSync(file, 'utf8')
    assert.equal(source.includes('logic.js'), false, name)
    const deps = []
    for (const match of source.matchAll(/from '(\.[^']+)'/g)) {
      const target = resolve(dirname(file), match[1])
      if (target.startsWith(directory + '/')) deps.push(target)
    }
    edges.set(file, deps)
  }
  const color = new Map()
  function walk(file, stack) {
    const state = color.get(file) || 0
    if (state === 1) assert.fail('cycle at ' + [...stack, file].join(' -> '))
    if (state === 2) return
    color.set(file, 1)
    for (const dep of edges.get(file) || []) walk(dep, [...stack, file])
    color.set(file, 2)
  }
  for (const file of edges.keys()) walk(file, [])
})

test('normalizeProject, nodeInputHash and autoReadyIds keep parity', () => {
  assert.deepEqual(buildSample(logic), expected.sample)
  assert.deepEqual(buildSample({
    normalizeProject: normalizeProjectDirect,
    nodeInputHash: nodeInputHashDirect,
    autoReadyIds: autoReadyIdsDirect,
    connectNodes: logic.connectNodes,
    settleWriteBack: logic.settleWriteBack,
  }), expected.sample)
  assert.equal(logic.workPath('/tmp/canvas-root', 'notes/a.txt'), '/tmp/canvas-root/notes/a.txt')
  assert.equal(logic.workPath('/tmp/canvas-root', '../secrets'), '')
  assert.equal(logic.agentTimeoutMs(1000), 60000)
  assert.equal(logic.agentTimeoutMs(120000), 120000)
  assert.equal(logic.teamMemberName('editor', 'abc'), 'editor')
  assert.equal(logic.teamMemberName('Lead', 'Ab12'), 'canvas-ab12')
})
