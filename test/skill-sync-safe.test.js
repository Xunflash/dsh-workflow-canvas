import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readSkillBody, readSkills, readSkillsSync, syncLeadSkills } from '../src/workspace.js'

const body = (name, description = 'Test skill', content = 'Skill instructions.') => `---\nname: ${name}\ndescription: ${description}\n---\n\n${content}\n`

function linked(name) {
  return { project: { nodes: [{ id: 'lead0001', type: 'lead' }, { id: 'skill001', type: 'skill', title: name }], edges: [{ from: 'skill001', to: 'lead0001', role: 'skill' }] } }
}

async function workspace(run) {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-safe-skills-'))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}

async function source(root, name, content = body(name)) {
  const dir = path.join(root, '.ai-theater', 'skills', name)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'SKILL.md'), content)
  return dir
}

test('skill discovery prefers workspace .agents skills and includes packaged agent skills', async () => workspace(async (root) => {
  const local = path.join(root, '.agents', 'skills', 'image')
  await mkdir(local, { recursive: true })
  await writeFile(path.join(local, 'SKILL.md'), body('image', 'Workspace override', 'LOCAL METHOD'))
  await source(root, 'image', body('image', 'Legacy fallback', 'LEGACY METHOD'))
  const list = await readSkills(root)
  assert.equal(list.find((skill) => skill.name === 'image').description, 'Workspace override')
  assert.ok(list.some((skill) => skill.name === 'workflow-builder'))
  assert.equal(readSkillsSync(root).find((skill) => skill.name === 'image').description, 'Workspace override')
  assert.match((await readSkillBody(root, 'image')).body, /LOCAL METHOD/)
  assert.equal(await readSkillBody(root, '..'), null)
}))

test('owned skills update files in place, keep the skill directory available, and remove only unchanged owned copies', async () => workspace(async (root) => {
  const name = 'managed-test'
  const input = await source(root, name)
  await mkdir(path.join(input, 'resources'))
  await writeFile(path.join(input, 'resources', 'sample.txt'), 'old resource')
  await syncLeadSkills(root, linked(name))
  const dest = path.join(root, '.agents', 'skills', name)
  const inode = (await stat(dest)).ino
  await writeFile(path.join(input, 'SKILL.md'), body(name, 'Updated skill', 'UPDATED METHOD'))
  await writeFile(path.join(input, 'resources', 'sample.txt'), 'new resource')
  await writeFile(path.join(input, 'resources', 'extra.txt'), 'new extra')
  await syncLeadSkills(root, linked(name))
  assert.equal((await stat(dest)).ino, inode)
  assert.match(await readFile(path.join(dest, 'SKILL.md'), 'utf8'), /UPDATED METHOD/)
  assert.equal(await readFile(path.join(dest, 'resources', 'sample.txt'), 'utf8'), 'new resource')
  assert.equal(await readFile(path.join(dest, 'resources', 'extra.txt'), 'utf8'), 'new extra')
  const manifest = JSON.parse(await readFile(path.join(root, '.ai-theater', 'lead-skills.json'), 'utf8'))
  assert.equal(manifest.version, 2)
  assert.match(manifest.owned[name], /^[a-f0-9]{64}$/)
  assert.equal((await readdir(path.dirname(dest))).some((entry) => entry.startsWith('.theater-skill-')), false)
  await syncLeadSkills(root, {})
  await assert.rejects(stat(dest))
}))

test('existing user skills are neither overwritten nor deleted, including legacy name-only manifests', async () => workspace(async (root) => {
  const name = 'user-created'
  const dest = path.join(root, '.agents', 'skills', name)
  await mkdir(dest, { recursive: true })
  const original = body(name, 'User authored', 'KEEP MY WORK')
  await writeFile(path.join(dest, 'SKILL.md'), original)
  await source(root, name, body(name, 'Canvas version', 'DO NOT OVERWRITE'))
  await writeFile(path.join(root, '.ai-theater', 'lead-skills.json'), JSON.stringify({ names: [name] }))
  await syncLeadSkills(root, linked(name))
  assert.equal(await readFile(path.join(dest, 'SKILL.md'), 'utf8'), original)
  await syncLeadSkills(root, {})
  assert.equal(await readFile(path.join(dest, 'SKILL.md'), 'utf8'), original)
}))

test('edits to a managed skill or its resources release ownership and survive deselection', async () => workspace(async (root) => {
  const name = 'edited-managed'
  const input = await source(root, name)
  await writeFile(path.join(input, 'resource.txt'), 'generated resource')
  await syncLeadSkills(root, linked(name))
  const dest = path.join(root, '.agents', 'skills', name)
  await writeFile(path.join(dest, 'resource.txt'), 'USER RESOURCE EDIT')
  await writeFile(path.join(input, 'SKILL.md'), body(name, 'New upstream', 'NEW GENERATED BODY'))
  await syncLeadSkills(root, linked(name))
  assert.doesNotMatch(await readFile(path.join(dest, 'SKILL.md'), 'utf8'), /NEW GENERATED BODY/)
  assert.equal(await readFile(path.join(dest, 'resource.txt'), 'utf8'), 'USER RESOURCE EDIT')
  await syncLeadSkills(root, {})
  assert.equal(await readFile(path.join(dest, 'resource.txt'), 'utf8'), 'USER RESOURCE EDIT')
}))

test('synchronization refuses symlinked destination roots and source resources without touching external files', async () => workspace(async (root) => {
  const outside = path.join(root, 'outside')
  const working = path.join(root, 'working')
  await mkdir(outside)
  await mkdir(working)
  await symlink(outside, path.join(working, '.agents'))
  await source(working, 'blocked-root')
  await syncLeadSkills(working, linked('blocked-root'))
  assert.deepEqual(await readdir(outside), [])

  const safe = path.join(root, 'safe')
  await mkdir(safe)
  const input = await source(safe, 'unsafe-resource')
  await writeFile(path.join(outside, 'secret'), 'OUTSIDE SECRET')
  await symlink(path.join(outside, 'secret'), path.join(input, 'resource.txt'))
  await syncLeadSkills(safe, linked('unsafe-resource'))
  await assert.rejects(stat(path.join(safe, '.agents', 'skills', 'unsafe-resource')))
  assert.equal(await readFile(path.join(outside, 'secret'), 'utf8'), 'OUTSIDE SECRET')
}))

test('symlinked skill bodies cannot be read through workspace skill discovery', async () => workspace(async (root) => {
  const external = path.join(root, 'external.md')
  await writeFile(external, body('symlink-only', 'Private', 'PRIVATE BODY'))
  const local = path.join(root, '.agents', 'skills', 'symlink-only')
  await mkdir(local, { recursive: true })
  await symlink(external, path.join(local, 'SKILL.md'))
  assert.equal(await readSkillBody(root, 'symlink-only'), null)
  assert.equal((await readSkills(root)).some((skill) => skill.name === 'symlink-only'), false)
  assert.equal(readSkillsSync(root).some((skill) => skill.name === 'symlink-only'), false)
}))

test('parallel synchronizations serialize and leave no staging directories', async () => workspace(async (root) => {
  await source(root, 'parallel-test')
  await Promise.all(Array.from({ length: 5 }, () => syncLeadSkills(root, linked('parallel-test'))))
  const destRoot = path.join(root, '.agents', 'skills')
  assert.deepEqual(await readdir(destRoot), ['parallel-test'])
  assert.match(await readFile(path.join(destRoot, 'parallel-test', 'SKILL.md'), 'utf8'), /Skill instructions/)
}))
