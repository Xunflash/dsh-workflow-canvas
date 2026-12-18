import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { projectRoot } from '../src/workspace.js'

const SESSION = 'session-project-check'
const REPOSITORY_TESTS = import.meta.dirname

function scriptedAgents(perform) {
  const children = []
  const parent = {
    id: SESSION,
    session: { id: SESSION, header: { id: SESSION, createdAt: 1, agentPreset: 'theater' }, append() {} },
  }
  const registry = {
    get(id) { return id === parent.id ? parent : children.find((child) => child.id === id) },
    async create(options) {
      const events = []
      const tools = new Map()
      const toolHost = {
        register(definition) { tools.set(definition.name, definition) },
        guard() {},
        restrict() {},
      }
      const child = {
        id: options.sessionId,
        status: 'idle',
        session: {
          id: options.sessionId,
          header: { id: options.sessionId, createdAt: 1, parentSession: SESSION, ...options.meta },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {} },
          get: (name) => name === 'tools' ? toolHost : undefined,
        },
        followup() {
          this.status = 'running'
          queueMicrotask(async () => {
            try {
              await perform({ tools, child: this })
              events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
            } catch (error) {
              this.failure = error
              events.push({ type: 'turn/end', data: { reason: { kind: 'error', error: String(error?.message || error) } } })
            } finally {
              this.status = 'idle'
            }
          })
        },
      }
      options.setup(child.ctx, child)
      children.push(child)
      return { agent: child, dispose: async () => {} }
    },
  }
  return { registry, parent, children }
}

async function directoryDigest(root) {
  const lines = []
  const pending = [root]
  while (pending.length) {
    const current = pending.pop()
    const entries = await readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const target = path.join(current, entry.name)
      const relative = path.relative(root, target).split(path.sep).join('/')
      if (entry.isSymbolicLink()) lines.push(`link ${relative}`)
      else if (entry.isDirectory()) pending.push(target)
      else if (entry.isFile()) {
        const content = await readFile(target)
        lines.push(`file ${relative} ${createHash('sha256').update(content).digest('hex')}`)
      }
    }
  }
  lines.sort()
  return lines.join('\n')
}

function withoutTestRunnerEnv(run) {
  const saved = new Map()
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('NODE_TEST_')) {
      saved.set(key, process.env[key])
      delete process.env[key]
    }
  }
  return Promise.resolve()
    .then(run)
    .finally(() => {
      for (const key of Object.keys(process.env)) if (key.startsWith('NODE_TEST_')) delete process.env[key]
      for (const [key, value] of saved) process.env[key] = value
    })
}

test('node --test shares the file workspace and does not execute hidden project or plugin tests', { timeout: 30000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'project-check-cwd-'))
  const cwd = path.join(root, 'theater')
  await mkdir(cwd, { recursive: true })
  const previousProfile = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(root, 'profile')
  let check = null
  const agents = scriptedAgents(async ({ tools }) => {
    const runCheck = tools.get('run_check')
    if (!runCheck) throw new Error('run_check was not registered')
    check = await runCheck.execute({ command: 'node --test' })
    const edited = await tools.get('edit_node').execute({ body: check?.ok ? 'project tests passed' : 'project tests failed' })
    if (!edited?.ok) throw new Error(`edit_node failed: ${JSON.stringify(edited)}`)
  })
  agents.parent.session.header.cwd = cwd
  const ctx = {
    agents: agents.registry,
    get: (name) => name === 'agents' ? agents.registry : name === 'agentDefaultModel'
      ? { currentSelection: () => ({ provider: 'mock', model: 'test-model' }) } : undefined,
  }
  const store = createStore()
  await store.snapshot()
  const theater = createTheater(ctx, store, createExtensions())
  try {
    assert.equal((await theater.updateSettings({ runMode: 'manual' }, SESSION)).ok, true)
    const projectId = (await theater.state(SESSION)).activeProjectId
    const projectDirectory = projectRoot(cwd, projectId)
    assert.ok(projectDirectory)
    await writeFile(path.join(cwd, 'decoy.test.js'), [
      "import test from 'node:test'",
      "import { writeFileSync } from 'node:fs'",
      "test('canvas directory decoy', () => {",
      "  writeFileSync(new URL('./decoy-executed.txt', import.meta.url), 'DECOY_EXECUTED')",
      '})',
      '',
    ].join('\n'))
    assert.equal((await theater.upsertNodes(projectId, [
      { id: 'runner', type: 'agent', role: 'runner', checks: ['node --test'], context: { includeSkills: false } },
      { id: 'result', type: 'record', upstream: [{ id: 'runner', role: 'target' }] },
    ], SESSION)).ok, true)
    await mkdir(projectDirectory, { recursive: true })
    await writeFile(path.join(projectDirectory, 'pass.test.js'), [
      "import test from 'node:test'",
      "import assert from 'node:assert/strict'",
      "import { writeFileSync } from 'node:fs'",
      "test('project directory test', () => {",
      "  writeFileSync(new URL('./project-executed.txt', import.meta.url), 'PROJECT_TEST_EXECUTED')",
      '  assert.equal(1 + 1, 2)',
      "  throw new Error('HIDDEN_TEST_EXECUTED')",
      '})',
      '',
    ].join('\n'))
    const before = await directoryDigest(REPOSITORY_TESTS)
    const generated = await withoutTestRunnerEnv(() => theater.generate(projectId, 'runner', SESSION))
    const after = await directoryDigest(REPOSITORY_TESTS)
    assert.equal(after, before)
    assert.equal(generated.ok, true, JSON.stringify({ generated, check, failure: agents.children[0]?.failure?.message }))
    assert.equal(check?.ok, true, JSON.stringify(check))
    assert.equal(check.code, 0)
    assert.match(check.output, /canvas directory decoy/)
    assert.match(check.output, /# pass 1/)
    assert.doesNotMatch(check.output, /project directory test|HIDDEN_TEST_EXECUTED/)
    assert.equal(await readFile(path.join(cwd, 'decoy-executed.txt'), 'utf8'), 'DECOY_EXECUTED')
    await assert.rejects(readFile(path.join(projectDirectory, 'project-executed.txt'), 'utf8'))
    assert.equal((await theater.state(SESSION)).project.nodes.find((node) => node.id === 'result').body, 'project tests passed')
  } finally {
    await theater.dispose()
    if (previousProfile == null) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousProfile
    await rm(root, { recursive: true, force: true })
  }
})
