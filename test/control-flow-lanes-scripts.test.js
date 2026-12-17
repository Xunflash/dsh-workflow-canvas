import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  autoReadyIds,
  evaluateConditionalSkips,
  finishedOutput,
  normalizeNode,
  readersOf,
  theaterToolDenial,
  untilSatisfied,
} from '../logic.js'
import { validateCondition, evaluateCondition } from '../src/workflow/condition.js'
import { validateGraphTopology } from '../src/workflow/graph-admission.js'
import { validateGraphTypes } from '../src/canvas/graph-types.js'
import { getAgentRole } from '../node-types.js'
import { checkCommandSpec, validateChecks } from '../src/runtime/check-commands.js'
import { runCheckTool, runSkillScriptTool, workerEnvironment } from '../src/runtime/worker-tools.js'
import { readSkillBody, readSkills, resolveSkillScript } from '../workspace.js'
import { compileAgentContext, compileSharedPrefix } from '../src/runtime/context.js'
import { compileGraphdownToOrchestration, decompileOrchestrationToGraphdown } from '../src/canvas/graphdown.js'
import { compilePythonToOrchestration, decompileOrchestrationToPython } from '../src/canvas/python-dsl.js'
import { layoutGraph } from '../src/canvas/layout.js'

test('BE-R4-1: theaterToolDenial enforces workspace jail and .ai-theater ban on theater lead read/glob/grep', () => {
  const cwd = '/tmp/theater-lead-jail'
  assert.equal(theaterToolDenial('theater', 'read', { file_path: `${cwd}/notes.md` }, cwd, true), undefined)
  assert.equal(theaterToolDenial('theater', 'grep', { path: `${cwd}/src` }, cwd, true), undefined)
  assert.match(theaterToolDenial('theater', 'grep', { path: '/opt/host/dsh' }, cwd, true), /当前工作区/)
  assert.match(theaterToolDenial('theater', 'read', { file_path: '/etc/passwd' }, cwd, true), /当前工作区/)
  assert.match(theaterToolDenial('theater', 'read', { file_path: `${cwd}/.ai-theater/canvas.json` }, cwd, true), /不要读取画布存储文件/)
  assert.match(theaterToolDenial('theater', 'glob', { path: `${cwd}/.ai-theater` }, cwd, true), /不要读取画布存储文件/)
  assert.match(theaterToolDenial('theater', 'grep', { path: `${cwd}/.ai-theater` }, cwd, true), /不要读取画布存储文件/)
})

test('BE-R4-2: workerEnvironment omits checks metadata when includeChecks is false', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ait-env-'))
  try {
    const withoutChecks = await workerEnvironment(dir, { includeChecks: false })
    assert.equal(Object.hasOwn(withoutChecks, 'checks'), false)
    assert.ok(withoutChecks.executables.node)
    const withChecks = await workerEnvironment(dir, { includeChecks: true })
    assert.equal(withChecks.checks.optional, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('BE-R4-3: custom text-group nodes with configFields treat structured data as finished output once done', () => {
  const project = {
    nodeTypes: [{
      id: 'report-card',
      group: 'text',
      title: 'Report',
      configFields: [{ key: 'verdict', label: 'Verdict', kind: 'enum', values: ['pending', 'PASS'] }],
    }],
    nodes: [{ id: 'rep', type: 'report-card', title: 'Report', status: 'done', body: '', data: { verdict: 'PASS' } }],
    edges: [],
  }
  assert.equal(finishedOutput(project.nodes[0], project), true)
  project.nodes[0].status = 'idle'
  assert.equal(finishedOutput(project.nodes[0], project), false)
})

test('P1: run_check supports capability wildcards auto:node-test, auto:node-check, auto:git-read without shell', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ait-checks-'))
  try {
    assert.equal(validateChecks(['auto:node-test', 'auto:node-check', 'auto:git-read']).ok, true)
    assert.equal(checkCommandSpec('node --check app.js')?.kind, 'syntax')
    await writeFile(path.join(dir, 'ok.js'), 'export const value = 42\n')
    await writeFile(path.join(dir, 'bad.js'), 'export const broken = (\n')
    await writeFile(path.join(dir, 'sample.test.js'), 'import test from "node:test"; import assert from "node:assert/strict"; test("ok", () => assert.equal(1, 1))\n')

    const checker = runCheckTool(dir, ['auto:node-check', 'auto:node-test'])
    const okSyntax = await checker.execute({ command: 'node --check ok.js' })
    assert.equal(okSyntax.ok, true)
    assert.equal(okSyntax.satisfied, 'auto:node-check')

    const badSyntax = await checker.execute({ command: 'node --check bad.js' })
    assert.equal(badSyntax.ok, false)

    const okTest = await checker.execute({ command: 'node --test sample.test.js' })
    assert.equal(okTest.ok, true)
    assert.equal(okTest.satisfied, 'auto:node-test')

    const blocked = await checker.execute({ command: 'node -e 1' })
    assert.equal(blocked.ok, false)
    assert.equal(blocked.error, 'not-allowed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1: run_skill_script discovers and safely executes scripts bundled in attached workspace skills', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ait-skill-script-'))
  try {
    const skillDir = path.join(dir, '.agents', 'skills', 'demo-helper')
    await mkdir(path.join(skillDir, 'scripts'), { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: demo-helper\ndescription: Demo helper skill\n---\nRun echo.mjs.\n')
    await writeFile(path.join(skillDir, 'scripts', 'echo.mjs'), 'console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }))\n')

    const skill = await readSkillBody(dir, 'demo-helper')
    assert.deepEqual(skill?.scripts, ['echo.mjs'])
    assert.ok(resolveSkillScript(dir, 'demo-helper', 'echo.mjs')?.file.endsWith('echo.mjs'))

    const runner = runSkillScriptTool(dir, [{ skill: 'demo-helper', script: 'echo.mjs' }], resolveSkillScript)
    const ran = await runner.execute({ skill: 'demo-helper', script: 'echo.mjs', args: ['--target', 'index.html'] })
    assert.equal(ran.ok, true)
    const parsed = JSON.parse(ran.output.trim())
    assert.deepEqual(parsed.args, ['--target', 'index.html'])

    const rejectedTraversal = await runner.execute({ skill: 'demo-helper', script: 'echo.mjs', args: ['../secret.txt'] })
    assert.equal(rejectedTraversal.ok, false)
    assert.equal(rejectedTraversal.error, 'bad-args')

    const rejectedStore = await runner.execute({ skill: 'demo-helper', script: 'echo.mjs', args: ['.ai-theater/canvas.json'] })
    assert.equal(rejectedStore.ok, false)
    assert.equal(rejectedStore.error, 'bad-args')

    const rejectedSkill = await runner.execute({ skill: 'other-skill', script: 'echo.mjs' })
    assert.equal(rejectedSkill.ok, false)
    assert.equal(rejectedSkill.error, 'not-allowed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('P1: custom agentRoles accept safe mcpTools and reject forbidden shell/orchestration tools', () => {
  const valid = validateGraphTypes({
    agentRoles: [{ id: 'web-auditor', label: 'Web Auditor', base: 'reviewer', instructions: 'Check pages.', mcpTools: ['mcp_browser_snapshot'] }],
  }, getAgentRole)
  assert.equal(valid.ok, true)

  const forbidden = validateGraphTypes({
    agentRoles: [{ id: 'bad-role', label: 'Bad', base: 'reviewer', instructions: 'No.', mcpTools: ['bash'] }],
  }, getAgentRole)
  assert.equal(forbidden.ok, false)
  assert.equal(forbidden.error, 'bad-agentRoles')
})

test('P2: declarative condition evaluator, cycle validation, 0-token conditional skips, invalidation, and until exit', () => {
  const known = new Set(['route', 'branch_a', 'qa'])
  assert.equal(validateCondition("route.data.mode == 'fast' && route.data.score >= 80", known, 'branch_a').ok, true)
  assert.equal(validateCondition('route.__proto__.polluted == true', known, 'branch_a').ok, false)
  assert.equal(validateCondition("branch_a.status == 'done'", known, 'branch_a').error, 'condition-self-reference')
  assert.equal(validateCondition("missing.status == 'done'", known, 'branch_a').error, 'condition-missing-node')

  const cycleCheck = validateGraphTopology({
    nodes: [
      { id: 'a', type: 'record', when: "b.status == 'done'" },
      { id: 'b', type: 'record', when: "a.status == 'done'" },
    ],
    edges: [],
  })
  assert.equal(cycleCheck.ok, false)
  assert.equal(cycleCheck.error, 'cycle')

  const project = {
    nodes: [
      normalizeNode({ id: 'route', type: 'record', status: 'done', body: 'routed', data: { swarm: 'no' } }),
      normalizeNode({ id: 'worker', type: 'agent', role: 'writer', when: "route.data.swarm == 'yes'" }),
      normalizeNode({ id: 'slice', type: 'record' }),
      normalizeNode({ id: 'joiner', type: 'agent', role: 'writer', until: "summary.data.verdict == 'PASS'" }),
      normalizeNode({ id: 'summary', type: 'record', data: { verdict: 'pending' } }),
    ],
    edges: [
      { id: 'e1', from: 'route', to: 'worker', role: 'source' },
      { id: 'e2', from: 'worker', to: 'slice', role: 'target' },
      { id: 'e3', from: 'slice', to: 'joiner', role: 'source' },
      { id: 'e4', from: 'joiner', to: 'summary', role: 'target' },
    ],
  }
  const skipped = evaluateConditionalSkips(project)
  assert.equal(skipped.changed, true)
  assert.equal(project.nodes.find((n) => n.id === 'worker').status, 'skipped')
  assert.equal(project.nodes.find((n) => n.id === 'slice').status, 'skipped')
  assert.equal(finishedOutput(project.nodes.find((n) => n.id === 'slice'), project), true)
  assert.deepEqual(autoReadyIds(project), ['joiner'])

  assert.equal(readersOf(project, 'route').some((n) => n.id === 'worker'), true)
  project.nodes.find((n) => n.id === 'route').data.swarm = 'yes'
  evaluateConditionalSkips(project)
  assert.equal(project.nodes.find((n) => n.id === 'worker').status, 'idle')
  assert.equal(project.nodes.find((n) => n.id === 'slice').status, 'idle')

  project.nodes.find((n) => n.id === 'summary').status = 'done'
  project.nodes.find((n) => n.id === 'summary').body = 'all passed'
  project.nodes.find((n) => n.id === 'summary').data.verdict = 'PASS'
  assert.equal(evaluateCondition("summary.data.verdict == 'PASS'", project).matched, true)
  assert.equal(untilSatisfied(project, project.nodes.find((n) => n.id === 'joiner')), true)
})

test('P2 + P3: Graphdown and Python DSL compile and round-trip when, until, lane, light_thinking, folder inheritance, and mcpTools', async () => {
  const source = `---
canvas: Adaptive Workflow
thinking: xhigh
light_thinking: low
loop: 3
auto_run: false
---

## types
- gate-card [text, #336699, GATE] "Gate":
    mode: enum(pending, full, fast) -> badge "Mode"
    body -> markdown "Summary"

## roles
- checker < reviewer [edit_node, read_file, read_image, run_skill_script] (mcp=[mcp_ext_inspect]) "Checker":
    Verify real artifacts.

## graph
brief:record "Task Input"

@folder intake "Intake" (lane="intake", light) {
  brief -> router:planner "Router" => gate:gate-card "Gate"
}

@folder optional_branch "Optional Branch" (when="gate.data.mode == 'full'", lane="deep") {
  gate -> deep:developer "Deep Worker" (checks=["auto:node-test"]) => deep_out:record "Deep Output"
}

[gate, deep_out] -> qa:checker "Verifier" (until="qa_out.body != ''") => qa_out:record "QA Result"
qa_out -.feedback.-> deep

## @router
Decide full or fast mode.

## @deep
Implement deep branch.

## @qa
Verify output.
`
  const compiled = compileGraphdownToOrchestration(source)
  assert.equal(compiled.ok, true, compiled.detail)
  const orch = compiled.orchestration
  const router = orch.nodes.find((n) => n.id === 'router')
  const deep = orch.nodes.find((n) => n.id === 'deep')
  const qa = orch.nodes.find((n) => n.id === 'qa')
  assert.equal(router.thinking, 'low')
  assert.equal(router.context?.lane, 'intake')
  assert.equal(deep.thinking, 'xhigh')
  assert.equal(deep.when, "gate.data.mode == 'full'")
  assert.equal(deep.context?.lane, 'deep')
  assert.deepEqual(deep.checks, ['auto:node-test'])
  assert.equal(qa.until, "qa_out.body != ''")
  assert.deepEqual(orch.agentRoles[0].mcpTools, ['mcp_ext_inspect'])

  const gd = decompileOrchestrationToGraphdown(orch)
  const gdRound = compileGraphdownToOrchestration(gd)
  assert.equal(gdRound.ok, true, gdRound.detail)
  assert.equal(gdRound.orchestration.nodes.find((n) => n.id === 'deep').when, "gate.data.mode == 'full'")
  assert.equal(gdRound.orchestration.nodes.find((n) => n.id === 'deep').context?.lane, 'deep')
  assert.equal(gdRound.orchestration.nodes.find((n) => n.id === 'qa').until, "qa_out.body != ''")
  assert.deepEqual(gdRound.orchestration.agentRoles[0].mcpTools, ['mcp_ext_inspect'])

  const py = decompileOrchestrationToPython(orch)
  const pyRound = await compilePythonToOrchestration(py)
  assert.equal(pyRound.ok, true, pyRound.detail)
  assert.equal(pyRound.orchestration.nodes.find((n) => n.id === 'deep').when, "gate.data.mode == 'full'")
  assert.equal(pyRound.orchestration.nodes.find((n) => n.id === 'deep').context?.lane, 'deep')
  assert.equal(pyRound.orchestration.nodes.find((n) => n.id === 'qa').until, "qa_out.body != ''")
  assert.deepEqual(pyRound.orchestration.agentRoles[0].mcpTools, ['mcp_ext_inspect'])
})

test('P3: compileSharedPrefix builds byte-identical shared prefix and deduplicates shared skills and roots without leaks', () => {
  const project = {
    nodes: [
      { id: 'brief', type: 'record', title: 'Task', body: 'SHARED ROOT TASK BODY' },
      { id: 'a1', type: 'agent', title: 'Branch 1', body: 'Analyze part 1' },
      { id: 'a2', type: 'agent', title: 'Branch 2', body: 'Analyze part 2' },
      { id: 'o1', type: 'record', title: 'Out 1' },
      { id: 'o2', type: 'record', title: 'Out 2' },
    ],
    edges: [
      { from: 'brief', to: 'a1', role: 'source' },
      { from: 'brief', to: 'a2', role: 'source' },
      { from: 'a1', to: 'o1', role: 'target' },
      { from: 'a2', to: 'o2', role: 'target' },
    ],
  }
  const sharedSkills = [{ name: 'clear-expression', checksum: 'c1', body: 'USE PLAIN HUMAN LANGUAGE' }]
  const prefix1 = compileSharedPrefix(project, sharedSkills, ['brief'])
  const prefix2 = compileSharedPrefix(project, sharedSkills, ['brief'])
  assert.equal(prefix1.text, prefix2.text)
  assert.match(prefix1.text, /SHARED ROOT TASK BODY/)
  assert.match(prefix1.text, /USE PLAIN HUMAN LANGUAGE/)

  const ctx1 = compileAgentContext(project, project.nodes[1], sharedSkills, project.nodes[3], {
    sharedSkillNames: prefix1.skillNames,
    sharedSourceIds: prefix1.sourceIds,
  })
  assert.match(ctx1.packet, /\$sharedPrefix/)
  assert.doesNotMatch(ctx1.packet, /SHARED ROOT TASK BODY/)
  assert.doesNotMatch(ctx1.packet, /USE PLAIN HUMAN LANGUAGE/)
  assert.match(ctx1.packet, /Analyze part 1/)
})

test('R5 fixes: readSkills exposes scripts, forward-ref folder reclaims declaring folder, and layoutGraph wraps wide folder rows', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ait-r5-skills-'))
  try {
    const skillDir = path.join(dir, '.agents', 'skills', 'probe-helper')
    await mkdir(path.join(skillDir, 'scripts'), { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: probe-helper\ndescription: Probe helper\n---\nRun check.mjs.\n')
    await writeFile(path.join(skillDir, 'scripts', 'check.mjs'), 'console.log("ok")\n')
    const catalog = await readSkills(dir)
    const item = catalog.find((entry) => entry.name === 'probe-helper')
    assert.deepEqual(item?.scripts, ['check.mjs'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }

  const gd = `---
canvas: Forward Ref Home
---
## graph
task:record "Task"
@folder f1 "First" {
  [task, shared_out] -> a1:writer "A1" => out1:record "Out 1"
}
@folder f2 "Second" {
  task -> a2:writer "A2" => shared_out:record "Shared Out"
}
`
  const compiled = compileGraphdownToOrchestration(gd)
  assert.equal(compiled.ok, true, compiled.detail)
  assert.equal(compiled.orchestration.nodes.find((n) => n.id === 'shared_out')?.folderId, 'f2')

  const manyFolders = Array.from({ length: 14 }, (_, i) => ({ id: `fld_${i}`, type: 'folder', title: `F${i}`, collapsed: true }))
  const laid = layoutGraph([...manyFolders, { id: 'root', type: 'record', title: 'Root' }], [])
  const ys = new Set(laid.filter((n) => n.type === 'folder').map((n) => n.y))
  assert.equal(ys.size, 3)
  assert.ok(laid.find((n) => n.id === 'root').y > Math.max(...ys))
})
