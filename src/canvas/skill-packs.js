import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeDeclarativeSpec } from './declarative-node.js'
import { validateGraphTypes } from './graph-types.js'
import { getAgentRole } from '../../node-types.js'

const PACK_KIND = 'theater-skill-pack'
const PACK_ID = /^[a-z][a-z0-9_-]{0,60}$/
const SCRIPT_NAME = /^[a-zA-Z0-9._-]{1,80}$/
const TEMPLATE_EXTS = ['.orchestration.json', '.gd.md', '.graphdown', '.py']
const MAX_PACKS = 40
const MAX_MANIFEST_BYTES = 256 * 1024
const BUNDLED_PACKS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'packs')
const KERNEL_BUILTINS = new Set(['record', 'agent', 'lead', 'team', 'skill', 'folder'])

function inside(root, target) {
  return target === root || target.startsWith(root + path.sep)
}

function packRoots(cwd) {
  const roots = []
  if (typeof cwd === 'string' && path.isAbsolute(cwd)) {
    roots.push({ source: 'workspace', dir: path.join(cwd, '.agents', 'skills') })
    roots.push({ source: 'workspace', dir: path.join(cwd, 'packs') })
  }
  roots.push({ source: 'bundled', dir: BUNDLED_PACKS_DIR })
  return roots
}

function cleanSkillList(dir) {
  const skillsDir = path.join(dir, 'skills')
  let entries = []
  try {
    if (!lstatSync(skillsDir).isDirectory()) return []
    entries = readdirSync(skillsDir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && PACK_ID.test(entry.name))
    .filter((entry) => {
      try { return lstatSync(path.join(skillsDir, entry.name, 'SKILL.md')).isFile() } catch { return false }
    })
    .map((entry) => entry.name)
    .sort()
    .slice(0, 32)
}

function cleanScriptList(dir) {
  const scriptsDir = path.join(dir, 'scripts')
  let entries = []
  try {
    if (!lstatSync(scriptsDir).isDirectory()) return []
    entries = readdirSync(scriptsDir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && SCRIPT_NAME.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .slice(0, 32)
}

function normalizePackNodeTypes(packId, rawTypes, scripts) {
  if (rawTypes === undefined) return []
  if (!Array.isArray(rawTypes) || rawTypes.length > 40) return null
  const scriptSet = new Set(scripts)
  const out = []
  const seen = new Set()
  for (const item of rawTypes) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    if (typeof item.id !== 'string' || KERNEL_BUILTINS.has(item.id) || seen.has(item.id)) return null
    seen.add(item.id)
    const copy = structuredClone(item)
    if (copy.executor === 'skill-script' || copy.script) {
      if (!copy.script || typeof copy.script !== 'object' || Array.isArray(copy.script)) return null
      const name = typeof copy.script.name === 'string' ? copy.script.name.trim() : ''
      if (!name || !scriptSet.has(name)) return null
      copy.executor = 'skill-script'
      copy.script = {
        skill: typeof copy.script.skill === 'string' && copy.script.skill.trim() ? copy.script.skill.trim() : packId,
        name,
        ...(Array.isArray(copy.script.args) ? { args: copy.script.args.map(String) } : {}),
        ...(Number.isFinite(copy.script.timeoutSec) ? { timeoutSec: copy.script.timeoutSec } : {}),
      }
    }
    const checked = normalizeDeclarativeSpec(copy)
    if (!checked.ok) return null
    out.push(copy)
  }
  return out
}

function normalizePackTemplates(packDir, rawTemplates) {
  if (rawTemplates === undefined) return []
  if (!Array.isArray(rawTemplates) || rawTemplates.length > 16) return null
  const out = []
  const seen = new Set()
  for (const item of rawTemplates) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : ''
    const file = typeof item.file === 'string' ? item.file.trim().replace(/\\/g, '/') : ''
    if (!id || !PACK_ID.test(id) || seen.has(id) || !file || file.includes('..') || path.isAbsolute(file)) return null
    if (!TEMPLATE_EXTS.some((ext) => file.endsWith(ext))) return null
    const full = path.resolve(packDir, file)
    if (!inside(packDir, full)) return null
    try {
      const info = lstatSync(full)
      if (!info.isFile() || info.isSymbolicLink()) return null
    } catch {
      return null
    }
    seen.add(id)
    out.push({
      id,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 120) : id,
      description: typeof item.description === 'string' ? item.description.trim().slice(0, 300) : '',
      file,
      fullPath: full,
    })
  }
  return out
}

function parseManifest(packDir, source, folderName, rawText) {
  let parsed
  try { parsed = JSON.parse(rawText) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (parsed.kind !== PACK_KIND || parsed.version !== 1) return null
  const id = typeof parsed.id === 'string' && PACK_ID.test(parsed.id.trim()) ? parsed.id.trim() : (PACK_ID.test(folderName) ? folderName : '')
  if (!id) return null
  const scripts = cleanScriptList(packDir)
  const skills = cleanSkillList(packDir)
  const nodeTypes = normalizePackNodeTypes(id, parsed.nodeTypes, scripts)
  if (nodeTypes === null) return null
  const graphTypes = validateGraphTypes({
    ...(Array.isArray(parsed.edgeTypes) ? { edgeTypes: parsed.edgeTypes } : {}),
    ...(Array.isArray(parsed.agentRoles) ? { agentRoles: parsed.agentRoles } : {}),
  }, getAgentRole)
  if (!graphTypes.ok) return null
  const templates = normalizePackTemplates(packDir, parsed.templates)
  if (templates === null) return null
  const hasSkillMd = (() => {
    try { return lstatSync(path.join(packDir, 'SKILL.md')).isFile() } catch { return false }
  })()
  return {
    id,
    version: 1,
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : id,
    description: typeof parsed.description === 'string' ? parsed.description.trim().slice(0, 400) : '',
    source,
    dir: packDir,
    hasSkillMd,
    scripts,
    skills,
    nodeTypes,
    edgeTypes: Array.isArray(parsed.edgeTypes) ? structuredClone(parsed.edgeTypes) : [],
    agentRoles: Array.isArray(parsed.agentRoles) ? structuredClone(parsed.agentRoles) : [],
    templates,
  }
}

export async function discoverSkillPacks(cwd) {
  const packs = []
  const seen = new Set()
  for (const { source, dir } of packRoots(cwd)) {
    if (packs.length >= MAX_PACKS) break
    let rootReal
    try { rootReal = await realpath(dir) } catch { continue }
    let entries
    try { entries = await readdir(rootReal, { withFileTypes: true }) } catch { continue }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (packs.length >= MAX_PACKS) break
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const packDir = path.join(rootReal, entry.name)
      const manifestPath = path.join(packDir, 'canvas.json')
      const linkInfo = await lstat(manifestPath).catch(() => null)
      if (!linkInfo || linkInfo.isSymbolicLink() || !linkInfo.isFile()) continue
      const info = await stat(manifestPath).catch(() => null)
      if (!info || info.size <= 0 || info.size > MAX_MANIFEST_BYTES) continue
      const raw = await readFile(manifestPath, 'utf8').catch(() => '')
      const pack = parseManifest(packDir, source, entry.name, raw)
      if (!pack || seen.has(pack.id)) continue
      seen.add(pack.id)
      packs.push(pack)
    }
  }
  return packs
}

export function discoverSkillPacksSync(cwd) {
  const packs = []
  const seen = new Set()
  for (const { source, dir } of packRoots(cwd)) {
    if (packs.length >= MAX_PACKS) break
    let entries = []
    try {
      if (!lstatSync(dir).isDirectory()) continue
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (packs.length >= MAX_PACKS) break
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const packDir = path.join(dir, entry.name)
      const manifestPath = path.join(packDir, 'canvas.json')
      try {
        const info = lstatSync(manifestPath)
        if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > MAX_MANIFEST_BYTES) continue
        const raw = readFileSync(manifestPath, 'utf8')
        const pack = parseManifest(packDir, source, entry.name, raw)
        if (!pack || seen.has(pack.id)) continue
        seen.add(pack.id)
        packs.push(pack)
      } catch {}
    }
  }
  return packs
}

export function summarizeSkillPack(pack) {
  return {
    id: pack.id,
    version: pack.version,
    title: pack.title,
    description: pack.description,
    source: pack.source,
    scripts: [...pack.scripts],
    skills: [...(pack.skills || [])],
    nodeTypes: pack.nodeTypes.map((item) => ({
      id: item.id,
      group: item.group,
      title: item.title || item.labelKey || item.id,
      ...(item.executor ? { executor: item.executor } : {}),
    })),
    edgeTypes: pack.edgeTypes.map((item) => ({ id: item.id, role: item.role, label: item.label })),
    agentRoles: pack.agentRoles.map((item) => ({ id: item.id, base: item.base, label: item.label })),
    templates: pack.templates.map((item) => ({ id: item.id, title: item.title, description: item.description, file: item.file })),
  }
}

export function resolveSkillPacksSync(cwd, packIds = []) {
  const requested = [...new Set((Array.isArray(packIds) ? packIds : []).map((id) => String(id || '').trim()).filter(Boolean))]
  if (!requested.length) return { ok: true, packs: [], nodeTypes: [], edgeTypes: [], agentRoles: [] }
  const catalog = new Map(discoverSkillPacksSync(cwd).map((pack) => [pack.id, pack]))
  const missing = requested.filter((id) => !catalog.has(id))
  if (missing.length) return { ok: false, error: 'unknown-skill-pack', detail: `Unknown skill pack(s): ${missing.join(', ')}` }
  const nodeTypes = []
  const edgeTypes = []
  const agentRoles = []
  const seenTypes = new Set()
  const seenEdges = new Set()
  const seenRoles = new Set()
  const packs = []
  for (const id of requested) {
    const pack = catalog.get(id)
    packs.push(pack)
    for (const item of pack.nodeTypes) {
      if (seenTypes.has(item.id)) continue
      seenTypes.add(item.id)
      nodeTypes.push(structuredClone(item))
    }
    for (const item of pack.edgeTypes) {
      if (seenEdges.has(item.id)) continue
      seenEdges.add(item.id)
      edgeTypes.push(structuredClone(item))
    }
    for (const item of pack.agentRoles) {
      if (seenRoles.has(item.id)) continue
      seenRoles.add(item.id)
      agentRoles.push(structuredClone(item))
    }
  }
  return { ok: true, packs, nodeTypes, edgeTypes, agentRoles }
}

export function resolvePackScript(cwd, packId, scriptName) {
  if (typeof packId !== 'string' || !PACK_ID.test(packId.trim())) return null
  if (typeof scriptName !== 'string' || !SCRIPT_NAME.test(scriptName.trim())) return null
  const packs = discoverSkillPacksSync(cwd)
  const pack = packs.find((item) => item.id === packId.trim())
  if (!pack || !pack.scripts.includes(scriptName.trim())) return null
  const file = path.join(pack.dir, 'scripts', scriptName.trim())
  try {
    const info = lstatSync(file)
    if (!info.isFile() || info.isSymbolicLink()) return null
  } catch {
    return null
  }
  return { skill: pack.id, script: scriptName.trim(), file, skillDir: pack.dir }
}

export function readPackSkillBody(cwd, name) {
  if (typeof name !== 'string' || !PACK_ID.test(name.trim())) return null
  const pack = discoverSkillPacksSync(cwd).find((item) => item.id === name.trim())
  if (!pack || !pack.hasSkillMd) return null
  const skillFile = path.join(pack.dir, 'SKILL.md')
  try {
    const body = readFileSync(skillFile, 'utf8')
    return { name: pack.id, body, path: skillFile, dir: pack.dir, scripts: [...pack.scripts] }
  } catch {
    return null
  }
}
