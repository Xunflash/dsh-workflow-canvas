import { access, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const AGENT_DIR = 'agent'
const MIRROR_DIR = path.join('.agents', 'skills')

async function dirExists(target) {
  try {
    await access(target)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false
    throw error
  }
}

function posix(value) {
  return value.split(path.sep).join('/')
}

async function listTree(rootDir) {
  const files = new Map()
  const directories = new Set()
  async function visit(current) {
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      const rel = posix(path.relative(rootDir, full))
      if (entry.isSymbolicLink()) {
        files.set(rel, { kind: 'symlink' })
        continue
      }
      if (entry.isDirectory()) {
        directories.add(rel)
        await visit(full)
        continue
      }
      if (entry.isFile()) files.set(rel, { kind: 'file', bytes: await readFile(full) })
    }
  }
  await visit(rootDir)
  return { files, directories }
}

export async function checkSkillMirrors(rootDir) {
  const agent = await listTree(path.join(rootDir, AGENT_DIR))
  const mirrorRoot = path.join(rootDir, MIRROR_DIR)
  const hasMirror = await dirExists(mirrorRoot)
  if (!hasMirror) {
    const skills = new Set([...agent.files.keys(), ...agent.directories].map((rel) => rel.split('/')[0]).filter(Boolean))
    return {
      ok: true,
      mode: 'single-source',
      files: agent.files.size,
      skills: skills.size,
      missing: [],
      extra: [],
      drifted: [],
    }
  }
  const mirror = await listTree(mirrorRoot)
  const missing = []
  const extra = []
  const drifted = []
  const mirrorPrefix = posix(MIRROR_DIR)
  for (const rel of [...agent.directories].sort()) {
    if (!mirror.directories.has(rel)) missing.push(`${mirrorPrefix}/${rel}`)
  }
  for (const rel of [...mirror.directories].sort()) {
    if (!agent.directories.has(rel)) extra.push(`${mirrorPrefix}/${rel}`)
  }
  for (const rel of [...agent.files.keys()].sort()) {
    const left = agent.files.get(rel)
    const right = mirror.files.get(rel)
    if (!right) {
      missing.push(`${mirrorPrefix}/${rel}`)
      continue
    }
    if (left.kind !== 'file' || right.kind !== 'file' || !left.bytes.equals(right.bytes)) drifted.push(`${AGENT_DIR}/${rel}`)
  }
  for (const rel of [...mirror.files.keys()].sort()) {
    if (!agent.files.has(rel)) extra.push(`${mirrorPrefix}/${rel}`)
  }
  const skills = new Set([...agent.files.keys(), ...mirror.files.keys(), ...agent.directories, ...mirror.directories].map((rel) => rel.split('/')[0]).filter(Boolean))
  return {
    ok: missing.length === 0 && extra.length === 0 && drifted.length === 0,
    mode: 'mirrored',
    files: agent.files.size,
    skills: skills.size,
    missing,
    extra,
    drifted,
  }
}

export function formatSkillMirrorReport(result) {
  if (result.ok) {
    if (result.mode === 'single-source') return `skill-mirrors: ${result.files} files across ${result.skills} skills (single-source agent/)`
    return `skill-mirrors: ${result.files} files across ${result.skills} skills, 0 drift`
  }
  return [
    ...result.missing.map((item) => `missing: ${item}`),
    ...result.extra.map((item) => `extra: ${item}`),
    ...result.drifted.map((item) => `drifted: ${item}`),
  ].join('\n')
}

function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(path.resolve(entry)).href
}

if (invokedDirectly()) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url))
  const result = await checkSkillMirrors(rootDir)
  console.log(formatSkillMirrorReport(result))
  process.exitCode = result.ok ? 0 : 1
}
