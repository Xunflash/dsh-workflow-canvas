import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { boundedStructured, publishDeclaredMedia, publishMediaEntry } from '../src/service/media-publisher.js'
import { canControlProject, effectivePaused, pointedProject } from '../src/service/project-helpers.js'
import { discoverSkillScripts } from '../src/service/skill-catalog.js'
import { createNodeRunner } from '../src/service/node-runner.js'
import { installProjectMutations } from '../src/service/project-mutations.js'
import { MAX_UPLOAD_BYTES } from '../src/runtime/upload.js'

function mp4(bytes) {
  const buffer = Buffer.alloc(bytes)
  Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).copy(buffer, 0)
  return buffer
}

function memoryStore() {
  const saved = []
  return {
    saved,
    async saveBuffer(buffer, mime, kind) {
      const id = `media-${saved.length + 1}`
      saved.push({ id, bytes: buffer.length, mime, kind })
      return { id }
    },
  }
}

test('service modules do not import the service facade', () => {
  const directory = new URL('../src/service/', import.meta.url)
  const files = readdirSync(directory).filter((name) => name.endsWith('.js')).sort()
  assert.deepEqual(files, [
    'import-export.js',
    'media-publisher.js',
    'node-runner.js',
    'project-helpers.js',
    'project-mutations.js',
    'skill-catalog.js',
    'worker-tools-bridge.js',
  ])
  for (const name of files) {
    const source = readFileSync(new URL(name, directory), 'utf8')
    assert.equal(/from\s+['"](?:\.\.\/)+service\.js['"]/.test(source), false, name)
    assert.equal(/import\s*\(\s*['"](?:\.\.\/)+service\.js['"]/.test(source), false, name)
  }
})

test('node runner and project mutation factories keep their contracts', () => {
  assert.equal(typeof createNodeRunner, 'function')
  assert.equal(typeof installProjectMutations, 'function')
  const runner = createNodeRunner({})
  assert.deepEqual(Object.keys(runner).sort(), [
    'draftNode',
    'resolveDraftRoute',
    'runAgentNode',
    'runReadyNode',
    'upstreamSourceBody',
    'writeAgentTarget',
  ])
  const api = {}
  const installed = installProjectMutations(api, {})
  assert.deepEqual(Object.keys(installed).sort(), ['applyBatch', 'confirmRewrite'])
  assert.deepEqual(Object.keys(api).sort(), [
    'arrange',
    'assignSkills',
    'claimProject',
    'connect',
    'createProject',
    'deleteNode',
    'deleteProject',
    'disconnect',
    'importCanvasMedia',
    'importMedia',
    'renameProject',
    'saveProject',
    'setActive',
    'setControls',
    'updateSettings',
    'upsertNode',
    'upsertNodes',
  ])
  for (const value of [...Object.values(runner), ...Object.values(api), ...Object.values(installed)]) {
    assert.equal(typeof value, 'function')
  }
})

test('boundedStructured keeps plain data and output inside the JSON limits', () => {
  const accepted = boundedStructured({ data: { title: 'scene' }, output: { ready: true }, ignored: 1 })
  assert.equal(accepted.ok, true)
  assert.deepEqual(accepted.fields, { data: { title: 'scene' }, output: { ready: true } })
  assert.equal(boundedStructured({}).ok, true)
  assert.deepEqual(boundedStructured([]), { ok: true, fields: {} })
  const notPlain = boundedStructured({ data: [] })
  assert.equal(notPlain.ok, false)
  assert.match(notPlain.detail, /plain object/)
  const unsafe = boundedStructured({ data: { constructor: { polluted: true } } })
  assert.equal(unsafe.ok, false)
  assert.match(unsafe.detail, /unsafe key/)
  let nested = {}
  let cursor = nested
  for (let depth = 0; depth < 9; depth += 1) {
    cursor.child = {}
    cursor = cursor.child
  }
  const deep = boundedStructured({ data: nested })
  assert.equal(deep.ok, false)
  assert.match(deep.detail, /nesting exceeds 8/)
  const huge = boundedStructured({ output: { blob: 'x'.repeat(70000) } })
  assert.equal(huge.ok, false)
  assert.match(huge.detail, /65536/)
  const infinite = boundedStructured({ data: { n: Number.POSITIVE_INFINITY } })
  assert.equal(infinite.ok, false)
  assert.match(infinite.detail, /non-finite/)
})

test('publishMediaEntry publishes an MP4 above the 80MB upload cap and declared media paths', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ait-media-module-'))
  try {
    const bytes = MAX_UPLOAD_BYTES + 1024 * 1024
    const buffer = mp4(bytes)
    await writeFile(path.join(root, 'clip.mp4'), buffer)
    const store = memoryStore()
    const published = await publishMediaEntry(store, 'clip.mp4', root)
    assert.equal(published.ok, true)
    assert.equal(published.value, '/ai-theater/media/media-1#video')
    assert.equal(published.media.kind, 'video')
    assert.equal(published.media.mime, 'video/mp4')
    assert.equal(store.saved[0].bytes, bytes)
    const declared = await publishDeclaredMedia(store, {
      card: { fields: [{ display: 'media', path: ['output', 'clip'] }] },
    }, { title: 'kept' }, { clip: 'clip.mp4' }, root)
    assert.equal(declared.ok, true)
    assert.deepEqual(declared.data, { title: 'kept' })
    assert.equal(declared.output.clip, '/ai-theater/media/media-2#video')
    assert.equal(declared.media.kind, 'video')
    const outside = await publishMediaEntry(store, '../clip.mp4', root)
    assert.equal(outside.ok, false)
    assert.equal(outside.error, 'bad-artifact-media')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('project pause and session pointers stay with the owning session', () => {
  assert.equal(effectivePaused({ paused: true }, { paused: false }), false)
  assert.equal(effectivePaused({ paused: true }, {}), true)
  assert.equal(effectivePaused({ settings: { paused: true } }, { paused: undefined }), true)
  assert.equal(canControlProject({ executionSessionId: 'owner' }, 'other'), false)
  assert.equal(canControlProject({ executionSessionId: 'owner' }, 'owner'), true)
  assert.equal(canControlProject({}, 'other'), true)
  assert.equal(canControlProject({ executionSessionId: 'owner' }, ''), false)
  const data = {
    activeProjectId: 'active',
    activeProjectBySession: { selected: 'picked' },
    projects: {
      picked: { id: 'picked', executionSessionId: 'selected' },
      owned: { id: 'owned', executionSessionId: 'owner' },
      active: { id: 'active', executionSessionId: 'someone-else' },
    },
  }
  assert.equal(pointedProject(data, 'selected').id, 'picked')
  assert.equal(pointedProject(data, 'owner').id, 'owned')
  assert.equal(pointedProject(data, 'visitor'), null)
  assert.equal(pointedProject({
    activeProjectId: 'active',
    projects: { active: { id: 'active' } },
  }, '').id, 'active')
  assert.equal(pointedProject({
    activeProjectId: 'active',
    projects: { active: { id: 'active', executionSessionId: 'owner' } },
  }, ''), null)
})

test('discoverSkillScripts keeps workspace scripts inside the session directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ait-skill-jail-'))
  const outside = await mkdtemp(path.join(tmpdir(), 'ait-skill-outside-'))
  try {
    const skillDir = path.join(root, '.agents', 'skills', 'jail-local')
    await mkdir(path.join(skillDir, 'scripts'), { recursive: true })
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: jail-local\ndescription: Local jailed skill\n---\n')
    await writeFile(path.join(skillDir, 'scripts', 'run.mjs'), 'export {}\n')
    const linkedDir = path.join(root, '.agents', 'skills', 'jail-link')
    await mkdir(path.join(linkedDir, 'scripts'), { recursive: true })
    await writeFile(path.join(linkedDir, 'SKILL.md'), '---\nname: jail-link\ndescription: Linked skill escapes the session\n---\n')
    await writeFile(path.join(outside, 'escape.mjs'), 'export {}\n')
    await symlink(path.join(outside, 'escape.mjs'), path.join(linkedDir, 'scripts', 'escape.mjs'))
    const role = { tools: ['run_skill_script'] }
    const discovered = await discoverSkillScripts(role, {}, [], root)
    assert.deepEqual(discovered.scripts, [{ skill: 'jail-local', script: 'run.mjs' }])
    assert.deepEqual(discovered.workspace.map((skill) => skill.name), ['jail-local'])
    assert.deepEqual(discovered.workspace[0].scripts, ['run.mjs'])
    const hidden = await discoverSkillScripts(role, { includeSkills: false }, [{ name: 'jail-local', scripts: ['run.mjs'] }], root)
    assert.deepEqual(hidden.scripts, [{ skill: 'jail-local', script: 'run.mjs' }])
    assert.deepEqual(hidden.workspace, [])
    const rooted = await discoverSkillScripts(role, {}, [], '/')
    assert.deepEqual(rooted.workspace, [])
    assert.equal(rooted.scripts.some((script) => script.skill === 'coding-workflow' || script.skill === 'media-studio'), false)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
