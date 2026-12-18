import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createExtensions } from '../src/extensions.js'
import { normalizeProject } from '../src/logic.js'
import { getNodeType, getNodeTypeReference, listNodeTypes, resolveNodeType } from '../src/node-types.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'
import { exportOrchestration } from '../src/workflow/orchestration.js'
import { saveCanvas } from '../src/workspace.js'

const file = fileURLToPath(import.meta.url)
const repo = path.resolve(path.dirname(file), '..')
const typeId = 'portable-note'
const release = 'Release notes\nAdded portable text nodes.\nFixed source ordering.'
const publication = 'Publication\n' + release
const fixture = async () => JSON.parse(await readFile(new URL('../templates/portable-text.orchestration.json', import.meta.url), 'utf8'))

async function complete(theater, sessionId, projectId) {
  const deadline = Date.now() + 15000
  let state
  while (Date.now() < deadline) {
    state = await theater.state(sessionId)
    assert.equal(state.project.id, projectId)
    const nodes = state.project.nodes.filter((node) => node.type === typeId)
    assert.equal(nodes.length, 2)
    const failed = nodes.filter((node) => node.status === 'error')
    assert.deepEqual(failed.map((node) => ({ id: node.id, error: node.error })), [])
    if (nodes.every((node) => node.status === 'done')) return state
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail('Portable execution did not settle: ' + JSON.stringify({ scheduler: state?.scheduler, nodes: state?.project?.nodes.map(({ id, status, error, body }) => ({ id, status, error, body })) }))
}

async function withTheater(root, action) {
  const previous = process.env.DSH_PROFILE_DIR
  const previousFetch = globalThis.fetch
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  const forbidden = []
  globalThis.fetch = async () => { forbidden.push('network'); throw new Error('No network in portable text acceptance') }
  const sessions = new Map(['lead-a', 'lead-b'].map((id) => [id, { id, header: { cwd: root, agentPreset: 'theater' } }]))
  const ctx = { get(name) {
    if (name === 'sessions') return sessions
    if (name === 'llm') return { async *stream() { forbidden.push('llm'); throw new Error('No model in portable text acceptance') } }
    if (name === 'agents') return { create() { forbidden.push('agent'); throw new Error('No host agents in portable text acceptance') } }
    return undefined
  } }
  const extensions = createExtensions()
  const trace = []
  const lookup = extensions.nodeExecutor.bind(extensions)
  extensions.nodeExecutor = (type, project) => {
    const execute = lookup(type, project)
    if (!execute || type !== typeId) return execute
    return async (input) => {
      const incoming = input.project.edges.filter((edge) => edge.to === input.node.id && edge.role === 'source')
      const sources = incoming.map((edge) => input.project.nodes.find((node) => node.id === edge.from))
      trace.push({ projectId: input.project.id, nodeId: input.node.id, sources: sources.map((node) => ({ id: node.id, status: node.status, body: node.body })) })
      if (input.node.id === 'publication') assert.equal(sources[0].status, 'done', 'Dependent executed before its producer completed')
      return execute(input)
    }
  }
  assert.deepEqual(extensions.describe().executors, [])
  const theater = createTheater(ctx, createStore({ baseUrl: 'http://127.0.0.1:9', apiKey: '' }), extensions)
  for (const session of sessions.values()) theater.rememberLead({ session })
  try {
    const result = await action({ theater, trace, extensions, sessions })
    assert.deepEqual(forbidden, [])
    return result
  } finally {
    await theater.dispose()
    globalThis.fetch = previousFetch
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
  }
}

async function childPhase(mode, root, payload) {
  assert.equal(getNodeType(typeId), undefined, 'Process must start without an installed portable type')
  return withTheater(root, async ({ theater, trace, extensions }) => {
    let projectId
    if (mode === 'restart') {
      const loaded = await theater.state('lead-a')
      projectId = loaded.project.id
    } else {
      await theater.updateSettings({ runMode: 'auto', skillMode: 'free', skillAssignments: {} }, 'lead-a')
      const imported = await theater.importOrchestration(JSON.stringify(payload), '', 'lead-a')
      assert.equal(imported.ok, true, JSON.stringify(imported))
      assert.equal(imported.project.autoRun, true)
      assert.equal(imported.project.templateDraft, false)
      projectId = imported.project.id
    }
    const state = await complete(theater, 'lead-a', projectId)
    assert.equal(state.project.nodes.find((node) => node.id === 'release').body, release)
    const final = state.project.nodes.find((node) => node.id === 'publication')
    assert.equal(final.body, publication)
    assert.deepEqual(final.output, { summary: publication, audience: 'public', tags: ['public', 'release'] })
    assert.equal(final.data.format.approved, false)
    assert.equal(final.data.format.edition, 0)
    assert.equal(state.nodeTypes.find((type) => type.id === typeId).card.layout, 'grid')
    assert.deepEqual(trace.filter((entry) => entry.projectId === projectId).map((entry) => entry.nodeId), ['release', 'publication'])
    assert.deepEqual(trace.find((entry) => entry.nodeId === 'release').sources.map((node) => node.id), ['changes', 'fixes'])
    const exported = await theater.exportOrchestration(projectId, '', 'lead-a')
    assert.equal(exported.ok, true, JSON.stringify(exported))
    assert.equal(extensions.describe().executors.some((id) => id === typeId || id === 'declarative-text'), false)
    return { pid: process.pid, projectId, trace, orchestration: exported.orchestration }
  })
}

async function runProcess(mode, root, payload) {
  const child = spawn(process.execPath, [file], { cwd: repo, env: { ...process.env, PORTABLE_PHASE: mode, PORTABLE_ROOT: root }, stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
  const timer = setTimeout(() => child.kill('SIGKILL'), 25000)
  child.stdin.end(JSON.stringify(payload || {}))
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
    assert.equal(code, 0, stdout + '\n' + stderr)
    return JSON.parse(stdout.trim())
  } finally {
    clearTimeout(timer)
    child.kill()
  }
}

if (process.env.PORTABLE_PHASE) {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const result = await childPhase(process.env.PORTABLE_PHASE, process.env.PORTABLE_ROOT, JSON.parse(Buffer.concat(chunks).toString('utf8')))
  process.stdout.write(JSON.stringify(result))
} else {
  test('JSON-only portable nodes auto-execute, export/reimport and resume queued work in three fresh processes', { timeout: 80000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-process-'))
    try {
      const firstRoot = path.join(root, 'first')
      const secondRoot = path.join(root, 'second')
      await mkdir(firstRoot)
      await mkdir(secondRoot)
      const first = await runProcess('import', firstRoot, await fixture())
      const second = await runProcess('reimport', secondRoot, first.orchestration)
      assert.notEqual(first.pid, second.pid)
      assert.notEqual(first.projectId, second.projectId)
      assert.deepEqual(second.orchestration, first.orchestration)
      const storedFile = path.join(secondRoot, '.ai-theater', 'canvas.json')
      const saved = JSON.parse(await readFile(storedFile, 'utf8'))
      const pending = saved.projects[second.projectId]
      for (const node of pending.nodes.filter((node) => node.type === typeId)) {
        node.status = 'idle'
        node.body = 'old output must not release a pending producer'
        node.error = ''
        delete node.inputHash
        node.output = {}
        node.runs = []
        node.attempts = 0
      }
      assert.equal(saved.paused, false)
      await writeFile(storedFile, JSON.stringify(saved), 'utf8')
      const resumed = await runProcess('restart', secondRoot)
      assert.notEqual(resumed.pid, second.pid)
      assert.equal(resumed.projectId, second.projectId)
      assert.deepEqual(resumed.orchestration, first.orchestration)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('portable service metadata, validation and execution stay with each owning project', { timeout: 40000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-isolation-'))
    try {
      await withTheater(root, async ({ theater, trace, extensions }) => {
        await theater.updateSettings({ runMode: 'auto', skillMode: 'free', skillAssignments: {} }, 'lead-a')
        const alpha = await fixture()
        const importedA = await theater.importOrchestration(alpha, '', 'lead-a')
        assert.equal(importedA.ok, true, JSON.stringify(importedA))
        await complete(theater, 'lead-a', importedA.project.id)
        const beta = await fixture()
        beta.title = 'Beta project'
        beta.nodeTypes[0].title = 'Beta type'
        beta.nodeTypes[0].behavior.template = 'Beta/{{text}}'
        beta.nodeTypes[0].card.layout = 'stack'
        beta.nodeTypes[0].configFields[0].fields[1].values = ['public', 'beta']
        beta.nodeTypes[0].defaults.data.format.audience = 'beta'
        const importedB = await theater.importOrchestration(beta, '', 'lead-b')
        assert.equal(importedB.ok, true, JSON.stringify(importedB))
        await complete(theater, 'lead-b', importedB.project.id)
        const a = await theater.state('lead-a')
        const b = await theater.state('lead-b')
        assert.equal(a.project.id, importedA.project.id)
        assert.equal(a.nodeTypes.find((type) => type.id === typeId).labelKey, 'Release note')
        assert.equal(a.nodeTypes.find((type) => type.id === typeId).card.layout, 'grid')
        assert.equal(b.nodeTypes.find((type) => type.id === typeId).labelKey, 'Beta type')
        assert.equal(b.project.nodes.find((node) => node.id === 'publication').body, 'Beta/Beta/Added portable text nodes.\nFixed source ordering.')
        const accepted = await theater.upsertNode(a.project.id, { id: 'release', data: { format: { heading: 'Alpha again', audience: 'internal', approved: false, edition: 0 }, tags: ['alpha'], sibling: 'kept' } }, 'lead-a')
        assert.equal(accepted.ok, true, JSON.stringify(accepted))
        const rerun = await complete(theater, 'lead-a', a.project.id)
        assert.equal(rerun.project.nodes.find((node) => node.id === 'release').body, 'Alpha again\nAdded portable text nodes.\nFixed source ordering.')
        assert.ok(trace.filter((entry) => entry.projectId === a.project.id).length >= 4)
        assert.equal(extensions.describe().executors.some((id) => id === typeId || id === 'declarative-text'), false)
      })
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('malformed portable imports and invalid nested updates reject without partial persistence or registration', { timeout: 25000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-atomic-'))
    try {
      await withTheater(root, async ({ theater }) => {
        await theater.updateSettings({ runMode: 'auto', skillMode: 'free', skillAssignments: {} }, 'lead-a')
        const imported = await theater.importOrchestration(await fixture(), '', 'lead-a')
        assert.equal(imported.ok, true, JSON.stringify(imported))
        const completed = await complete(theater, 'lead-a', imported.project.id)
        const original = await theater.exportOrchestration(imported.project.id, '', 'lead-a')
        const schema = structuredClone((await fixture()).nodeTypes[0])
        schema.id = 'portable-uncommitted'
        const invalid = structuredClone(schema)
        invalid.id = 'portable-invalid'
        invalid.behavior.template = '{{data.constructor}}'
        const rejected = await theater.importOrchestration({ kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: [schema, invalid] }, '', 'lead-a')
        assert.equal(rejected.ok, false)
        assert.equal(getNodeType(schema.id), undefined)
        assert.equal(getNodeType(invalid.id), undefined)
        const unavailable = { id: 'portable-unavailable', group: 'text', executor: 'unlisted-portable-executor', autoRun: true }
        const rejectedExecutor = await theater.importOrchestration({ kind: 'theater-orchestration', version: 1, nodes: [], edges: [], nodeTypes: [schema, unavailable] }, '', 'lead-a')
        assert.equal(rejectedExecutor.ok, false, 'An invalid executor must reject the entire declaration batch')
        assert.equal(getNodeType(schema.id), undefined)
        assert.equal(getNodeType(unavailable.id), undefined)
        const badConfig = await fixture()
        badConfig.nodeTypes[0].id = schema.id
        badConfig.nodes.filter((node) => node.type === typeId).forEach((node) => { node.type = schema.id; node.data = { format: { edition: -1 } } })
        assert.equal((await theater.importOrchestration(badConfig, '', 'lead-a')).ok, false)
        assert.equal(getNodeType(schema.id), undefined)
        const beforeNode = completed.project.nodes.find((node) => node.id === 'release')
        const update = await theater.upsertNode(imported.project.id, { id: 'release', data: { format: { edition: -1 }, tags: ['invalid'] } }, 'lead-a')
        assert.equal(update.ok, false)
        assert.equal(update.error, 'bad-config')
        const after = await theater.state('lead-a')
        assert.equal(after.project.id, imported.project.id)
        assert.deepEqual(after.project.nodes.find((node) => node.id === 'release').data, beforeNode.data)
        assert.deepEqual((await theater.exportOrchestration(imported.project.id, '', 'lead-a')).orchestration, original.orchestration)
      })
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('mixed service exports retain used installed references across compatible, changed and absent destinations', { timeout: 40000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-mixed-export-'))
    const hostId = 'mixed-runtime-installed'
    const oldEngine = 'mixed-runtime-old-engine'
    const newEngine = 'mixed-runtime-new-engine'
    const calls = { original: 0, replacement: 0 }
    const installed = { id: hostId, group: 'config', autoRun: true, executor: oldEngine }
    const runCompatible = (directory, document) => withTheater(directory, async ({ theater, extensions }) => {
      const removeType = extensions.registerNodeType(installed)
      const removeExecutor = extensions.registerNodeExecutor(oldEngine, () => { calls.original += 1; return { ok: true, body: 'Installed output' } })
      try {
        const imported = await theater.importOrchestration(document, '', 'lead-a')
        assert.equal(imported.ok, true, JSON.stringify(imported))
        const completed = await complete(theater, 'lead-a', imported.project.id)
        assert.equal(completed.project.nodes.find((node) => node.id === 'installed-source').status, 'done')
        assert.match(completed.project.nodes.find((node) => node.id === 'publication').body, /Installed output/)
        const exported = await theater.exportOrchestration(imported.project.id, '', 'lead-a')
        assert.equal(exported.ok, true, JSON.stringify(exported))
        assert.deepEqual(exported.orchestration.nodeTypes.map((type) => type.id), [typeId, hostId])
        const reference = exported.orchestration.nodeTypes.find((type) => type.id === hostId)
        assert.deepEqual(reference.reference, { kind: 'installed', version: 1 })
        assert.equal(reference.executor, oldEngine)
        return exported.orchestration
      } finally { removeExecutor(); removeType() }
    })
    try {
      const source = await fixture()
      source.nodes.push({ id: 'installed-source', type: hostId })
      source.edges.push({ id: 'installed-release', from: 'installed-source', to: 'release', role: 'source' })
      assert.equal(source.nodeTypes.some((type) => type.id === hostId), false)
      const exported = await runCompatible(path.join(root, 'source'), source)
      const compatible = await runCompatible(path.join(root, 'compatible'), JSON.stringify(exported))
      assert.deepEqual(compatible, exported)
      assert.equal(calls.original, 2)
      for (const mode of ['changed', 'absent']) {
        const directory = path.join(root, mode)
        await withTheater(directory, async ({ theater, extensions }) => {
          const removeType = mode === 'changed' ? extensions.registerNodeType({ ...installed, executor: newEngine }) : () => {}
          const removeExecutor = mode === 'changed' ? extensions.registerNodeExecutor(newEngine, () => { calls.replacement += 1; return { ok: true, body: 'Wrong replacement output' } }) : () => {}
          try {
            const before = await theater.state('lead-a')
            const file = path.join(directory, '.ai-theater', 'canvas.json')
            const saved = await readFile(file, 'utf8')
            const registry = extensions.describe().nodeTypes
            const fresh = { ...structuredClone(exported.nodeTypes[0]), id: `mixed-rejected-${mode}` }
            const rejected = await theater.importOrchestration({ ...exported, nodeTypes: [fresh, ...exported.nodeTypes] }, '', 'lead-a')
            assert.equal(rejected.ok, false)
            assert.equal(rejected.error, mode === 'changed' ? 'registered-node-type' : 'installed-node-type-unavailable')
            assert.equal(getNodeType(fresh.id), undefined)
            assert.deepEqual(extensions.describe().nodeTypes, registry)
            assert.equal(await readFile(file, 'utf8'), saved)
            const after = await theater.state('lead-a')
            assert.equal(after.project.id, before.project.id)
            assert.deepEqual(after.projects, before.projects)
            assert.equal(calls.replacement, 0)
            assert.equal(calls.original, 2)
          } finally { removeExecutor(); removeType() }
        })
      }
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('forty authored types auto-execute with installed sources and capacity or reference rejection leaves storage unchanged', { timeout: 40000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-capacity-'))
    const engine = 'capacity-runtime-engine'
    const replacement = 'capacity-replacement-engine'
    const definitions = Array.from({ length: 2 }, (_, index) => ({ id: `capacity-runtime-host-${index}`, group: 'config', autoRun: true, executor: engine }))
    const calls = []
    const execute = ({ node }) => { calls.push(node.id); return { ok: true, body: `Installed capacity ${node.id}` } }
    const runCompatible = (directory, document) => withTheater(directory, async ({ theater, extensions }) => {
      const disposers = definitions.map((definition) => extensions.registerNodeType(definition))
      disposers.push(extensions.registerNodeExecutor(engine, execute))
      try {
        const imported = await theater.importOrchestration(document, '', 'lead-a')
        assert.equal(imported.ok, true, JSON.stringify(imported))
        const completed = await complete(theater, 'lead-a', imported.project.id)
        assert.deepEqual(completed.project.nodeTypeErrors, undefined)
        for (let index = 0; index < definitions.length; index += 1) {
          assert.equal(completed.project.nodes.find((node) => node.id === `capacity-source-${index}`).status, 'done')
          assert.ok(completed.project.nodes.find((node) => node.id === 'publication').body.includes(`Installed capacity capacity-source-${index}`))
        }
        const exported = await theater.exportOrchestration(imported.project.id, '', 'lead-a')
        assert.equal(exported.ok, true, JSON.stringify(exported))
        const references = exported.orchestration.nodeTypes.filter((type) => type.reference)
        assert.equal(exported.orchestration.nodeTypes.length, 42)
        assert.deepEqual(references.map((type) => type.id), definitions.map((type) => type.id))
        assert.ok(references.every((type) => type.reference.kind === 'installed' && type.reference.version === 1))
        return exported.orchestration
      } finally { disposers.reverse().forEach((dispose) => dispose()) }
    })
    try {
      const source = await fixture()
      source.nodeTypes.push(...Array.from({ length: 39 }, (_, index) => ({ id: `capacity-runtime-local-${index}`, group: 'text', autoRun: false })))
      assert.equal(source.nodeTypes.length, 40)
      for (const [index, definition] of definitions.entries()) {
        const id = `capacity-source-${index}`
        source.nodes.push({ id, type: definition.id })
        source.edges.push({ id: `${id}-release`, from: id, to: 'release', role: 'source' })
      }
      const exported = await runCompatible(path.join(root, 'source'), source)
      const compatible = await runCompatible(path.join(root, 'compatible'), JSON.stringify(exported))
      assert.deepEqual(compatible, exported)
      assert.equal(calls.length, 4)
      const expectedErrors = { overflow: 'too-many-node-types', changed: 'registered-node-type', absent: 'installed-node-type-unavailable', malformed: 'bad-node-reference', duplicate: 'duplicate-node-type' }
      for (const [mode, expectedError] of Object.entries(expectedErrors)) {
        const directory = path.join(root, mode)
        await withTheater(directory, async ({ theater, extensions }) => {
          const disposers = []
          for (const [index, definition] of definitions.entries()) {
            if (mode === 'absent' && index === 1) continue
            disposers.push(extensions.registerNodeType(mode === 'changed' && index === 1 ? { ...definition, executor: replacement } : definition))
          }
          disposers.push(extensions.registerNodeExecutor(engine, execute))
          disposers.push(extensions.registerNodeExecutor(replacement, execute))
          try {
            const before = await theater.state('lead-a')
            const storedFile = path.join(directory, '.ai-theater', 'canvas.json')
            const stored = await readFile(storedFile, 'utf8')
            const registry = extensions.describe().nodeTypes
            const document = structuredClone(exported)
            const fresh = { id: `capacity-rejected-${mode}`, group: 'text' }
            document.nodeTypes[39] = fresh
            const overflow = { id: 'capacity-rejected-over-limit', group: 'text' }
            if (mode === 'overflow') document.nodeTypes.push(overflow)
            if (mode === 'malformed') document.nodeTypes.at(-1).reference.version = 2
            if (mode === 'duplicate') document.nodeTypes.push(structuredClone(document.nodeTypes.at(-1)))
            const rejected = await theater.importOrchestration(JSON.stringify(document), '', 'lead-a')
            assert.equal(rejected.ok, false)
            assert.equal(rejected.error, expectedError)
            assert.equal(getNodeType(fresh.id), undefined)
            assert.equal(getNodeType(overflow.id), undefined)
            assert.deepEqual(extensions.describe().nodeTypes, registry)
            assert.equal(await readFile(storedFile, 'utf8'), stored)
            const after = await theater.state('lead-a')
            assert.equal(after.project.id, before.project.id)
            assert.deepEqual(after.projects, before.projects)
            assert.equal(calls.length, 4)
          } finally { disposers.reverse().forEach((dispose) => dispose()) }
        })
      }
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('service exports preserve rejected saved descriptors and cannot execute or persist them on reimport', { timeout: 25000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-saved-invalid-'))
    const cases = [
      { mode: 'duplicate', error: 'duplicate-node-type' },
      { mode: 'builtin', error: 'builtin-node-type' },
      { mode: 'malformed', error: 'bad-node-type' },
    ]
    try {
      for (const { mode, error } of cases) {
        const directory = path.join(root, mode)
        await withTheater(directory, async ({ theater, extensions }) => {
          const hostId = `saved-runtime-${mode}`
          const offType = extensions.registerNodeType({ id: hostId, group: 'config', autoRun: true, executor: 'saved-runtime-engine' })
          let calls = 0
          const offExecutor = extensions.registerNodeExecutor('saved-runtime-engine', () => { calls += 1; return { ok: true, body: 'Must never execute' } })
          try {
            const reference = getNodeTypeReference(hostId)
            const types = mode === 'duplicate' ? [reference, { ...reference, autoRun: false }] : mode === 'builtin' ? [{ id: 'record', group: 'text' }] : [null]
            const id = `saved-invalid-${mode}`
            await saveCanvas(directory, {
              activeProjectId: id, activeProjectBySession: { 'lead-a': id }, paused: true,
              projects: { [id]: { id, title: id, updatedAt: 1, nodeTypes: types, nodes: [{ id: 'source', type: mode === 'builtin' ? 'record' : hostId }], edges: [] } },
            })
            const before = await theater.state('lead-a')
            assert.equal(before.project.id, id)
            assert.equal(before.project.nodeTypeErrors[0].error, error)
            assert.deepEqual(before.project.nodeTypes, types)
            const exported = await theater.exportOrchestration(id, '', 'lead-a')
            assert.equal(exported.ok, true, JSON.stringify(exported))
            assert.deepEqual(exported.orchestration.nodeTypes.slice(0, types.length), types)
            if (mode === 'duplicate') assert.equal(exported.orchestration.nodeTypes.length, 2)
            const storedFile = path.join(directory, '.ai-theater', 'canvas.json')
            const stored = await readFile(storedFile, 'utf8')
            const registry = listNodeTypes()
            const fresh = { id: `saved-rejected-${mode}`, group: 'text', autoRun: false }
            for (const document of [exported.orchestration, { ...exported.orchestration, nodeTypes: [fresh, ...exported.orchestration.nodeTypes] }]) {
              const rejected = await theater.importOrchestration(JSON.stringify(document), '', 'lead-a')
              assert.equal(rejected.ok, false)
              assert.equal(rejected.error, error)
              assert.equal(getNodeType(fresh.id), undefined)
              assert.deepEqual(listNodeTypes(), registry)
              assert.equal(await readFile(storedFile, 'utf8'), stored)
              assert.equal(calls, 0)
              const after = await theater.state('lead-a')
              assert.equal(after.project.id, id)
              assert.deepEqual(after.projects, before.projects)
              assert.deepEqual(after.project.nodeTypes, types)
            }
          } finally { offExecutor(); offType() }
        })
      }
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('service reimport cannot borrow a foreign declaration when saved ownership is missing or empty', { timeout: 25000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-export-isolation-'))
    try {
      for (const mode of ['missing', 'empty']) {
        const directory = path.join(root, mode)
        await withTheater(directory, async ({ theater, extensions }) => {
          const foreignId = `foreign-runtime-${mode}`
          const foreign = { ...structuredClone((await fixture()).nodeTypes[0]), id: foreignId }
          const foreignProject = normalizeProject({ id: `foreign-project-${mode}`, nodeTypes: [foreign], nodes: [], edges: [] })
          assert.ok(resolveNodeType(foreignId, foreignProject))
          let calls = 0
          const offExecutor = extensions.registerNodeExecutor(foreignId, () => { calls += 1; return { ok: true, body: 'FOREIGN input' } })
          try {
            const id = `owner-project-${mode}`
            const original = { id, title: id, updatedAt: 1, ...(mode === 'empty' ? { nodeTypes: [] } : {}), nodes: [{ id: 'source', type: 'record', body: 'input', status: 'done' }, { id: 'foreign', type: foreignId }], edges: [{ from: 'source', to: 'foreign', role: 'source' }] }
            assert.equal(resolveNodeType(foreignId, original), undefined)
            await saveCanvas(directory, { activeProjectId: id, activeProjectBySession: { 'lead-a': id }, paused: true, projects: { [id]: original } })
            const before = await theater.state('lead-a')
            assert.equal(before.project.id, id)
            assert.equal(resolveNodeType(foreignId, before.project), undefined)
            const exported = await theater.exportOrchestration(id, '', 'lead-a')
            assert.equal(exported.ok, true, JSON.stringify(exported))
            assert.equal(exported.orchestration.nodeTypes, undefined)
            assert.equal(exported.orchestration.nodes.find((node) => node.id === 'foreign').type, foreignId)
            const storedFile = path.join(directory, '.ai-theater', 'canvas.json')
            const stored = await readFile(storedFile, 'utf8')
            const registry = listNodeTypes()
            const fresh = { id: `foreign-rejected-${mode}`, group: 'text', autoRun: false }
            for (const document of [exportOrchestration(original), exported.orchestration, { ...exported.orchestration, nodeTypes: [fresh] }]) {
              const rejected = await theater.importOrchestration(JSON.stringify(document), '', 'lead-a')
              assert.equal(rejected.ok, false)
              assert.equal(rejected.error, 'unknown-node-type')
              assert.equal(rejected.detail, foreignId)
              assert.equal(getNodeType(fresh.id), undefined)
              assert.deepEqual(listNodeTypes(), registry)
              assert.equal(await readFile(storedFile, 'utf8'), stored)
              assert.equal(calls, 0)
              const after = await theater.state('lead-a')
              assert.equal(after.project.id, id)
              assert.deepEqual(after.projects, before.projects)
            }
          } finally { offExecutor() }
        })
      }
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  test('template instantiation uses its own structured defaults and rejects invalid config before saving', { timeout: 25000 }, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'canvas-portable-template-'))
    try {
      await withTheater(root, async ({ theater, extensions }) => {
        await theater.updateSettings({ runMode: 'auto', skillMode: 'free', skillAssignments: {} }, 'lead-a')
        extensions.registerWorkflowTemplate({ id: 'portable-local-template', title: 'Portable local template' }, async ({ invalid }) => {
          const built = await fixture()
          const node = built.nodes.find((node) => node.id === 'release')
          node.data = { format: { heading: 'Template', edition: invalid ? -1 : 0, approved: false, sibling: 'keep' }, tags: [] }
          return built
        })
        const foreign = await fixture()
        foreign.nodeTypes[0].defaults.data.format.audience = 'public'
        foreign.nodeTypes[0].card.layout = 'stack'
        const imported = await theater.importOrchestration(foreign, '', 'lead-b')
        assert.equal(imported.ok, true, JSON.stringify(imported))
        await complete(theater, 'lead-b', imported.project.id)
        const created = await theater.instantiateTemplate('portable-local-template', {}, 'lead-a')
        assert.equal(created.ok, true, JSON.stringify(created))
        const settled = await complete(theater, 'lead-a', created.project.id)
        const node = settled.project.nodes.find((node) => node.id === 'release')
        assert.deepEqual(node.data, { format: { heading: 'Template', audience: 'internal', approved: false, edition: 0, sibling: 'keep' }, tags: [] })
        assert.equal(node.body, 'Template\nAdded portable text nodes.\nFixed source ordering.')
        assert.equal(settled.nodeTypes.find((type) => type.id === typeId).card.layout, 'grid')
        const rejected = await theater.instantiateTemplate('portable-local-template', { invalid: true }, 'lead-a')
        assert.equal(rejected.ok, false, 'Invalid template config must fail before it is saved or scheduled')
        assert.equal(rejected.error, 'bad-config')
        const after = await theater.state('lead-a')
        assert.equal(after.project.id, created.project.id)
        assert.equal(after.projects.length, settled.projects.length)
      })
    } finally { await rm(root, { recursive: true, force: true }) }
  })
}
