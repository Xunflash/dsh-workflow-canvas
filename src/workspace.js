import { createHash, randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, readFile, readdir, rm, rmdir, writeFile, rename } from 'node:fs/promises'
import { createReadStream, lstatSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { blankProject, clampRetry, cleanSkillAssignments, normalizeProject } from './logic.js'

const ID = /^[a-zA-Z0-9_-]{8,80}$/

export function theaterRoot(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return ''
  return path.join(cwd, '.ai-theater')
}

export function projectRoot(cwd, projectId) {
  if (!ID.test(projectId || '')) return ''
  const root = theaterRoot(cwd)
  return root ? path.join(root, 'projects', projectId) : ''
}

function own(object, key) {
  if (!object || (typeof object !== 'object' && typeof object !== 'function')) return undefined
  try {
    if (!Object.prototype.hasOwnProperty.call(object, key)) return undefined
    return object[key]
  } catch {
    return undefined
  }
}

export function cwdFromAgent(agent, workingDirectory) {
  if (!agent) return ''
  const session = own(agent, 'session')
  let current = ''
  try {
    if (workingDirectory && session && typeof workingDirectory.get === 'function') {
      current = workingDirectory.get(session) || ''
    }
  } catch {
    current = ''
  }
  const header = session?.header?.cwd
  return [current, header].find((value) => typeof value === 'string' && path.isAbsolute(value)) || ''
}

export async function readSkills(cwd) {
  return readSkillList(cwd, readdir, readFile)
}

function listSkillScriptsSync(skillDir) {
  const dir = path.join(skillDir, 'scripts')
  if (!noSymlinkComponents(dir)) return []
  let entries = []
  try {
    if (!lstatSync(dir).isDirectory()) return []
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const found = []
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue
    if (!/^[a-zA-Z0-9._-]{1,80}$/.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    if (!noSymlinkComponents(file)) continue
    found.push(entry.name)
    if (found.length >= 32) break
  }
  return found.sort()
}

export function resolveSkillScript(cwd, name, scriptName) {
  if (!validSkillName(name)) return null
  if (typeof scriptName !== 'string' || !/^[a-zA-Z0-9._-]{1,80}$/.test(scriptName)) return null
  for (const dir of skillDirectories(cwd)) {
    const skillDir = path.join(dir, name)
    const skillFile = path.join(skillDir, 'SKILL.md')
    const scriptFile = path.join(skillDir, 'scripts', scriptName)
    try {
      if (!noSymlinkComponents(skillFile) || !lstatSync(skillFile).isFile()) continue
      if (!noSymlinkComponents(scriptFile) || !lstatSync(scriptFile).isFile()) continue
      return { skill: name, script: scriptName, file: scriptFile, skillDir }
    } catch {}
  }
  return null
}

export async function readSkillBody(cwd, name) {
  if (!validSkillName(name)) return null
  for (const dir of skillDirectories(cwd)) {
    const file = path.join(dir, name, 'SKILL.md')
    try {
      if (!noSymlinkComponents(file) || !lstatSync(file).isFile()) continue
      const body = await readFile(file, 'utf8')
      const skillDir = path.dirname(file)
      const scripts = listSkillScriptsSync(skillDir)
      return { name, body, path: file, dir: skillDir, ...(scripts.length ? { scripts } : {}), checksum: createHash('sha256').update(body).digest('hex') }
    } catch {

    }
  }
  return null
}

function collectSkillsSync(dir, seen, skills) {
  let entries = []
  try {
    if (!noSymlinkComponents(dir)) return
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    let text = ''
    try {
      const file = path.join(dir, entry.name, 'SKILL.md')
      if (!noSymlinkComponents(file) || !lstatSync(file).isFile()) continue
      text = readFileSync(file, 'utf8')
    } catch {
      text = ''
    }
    const parsed = parseSkill(text)
    if (!parsed) continue
    const name = parsed.name || entry.name
    if (seen.has(name)) continue
    seen.add(name)
    skills.push(discoveredSkill(name, parsed, listSkillScriptsSync(path.join(dir, entry.name))))
  }
}

export function readSkillsSync(cwd) {
  const skills = []
  const seen = new Set()
  for (const dir of skillDirectories(cwd)) collectSkillsSync(dir, seen, skills)
  return skills.sort((a, b) => a.name.localeCompare(b.name))
}

export function readCanvasSettingsSync(cwd) {
  const root = theaterRoot(cwd)
  if (!root) return null
  try {
    const parsed = JSON.parse(readFileSync(path.join(root, 'canvas.json'), 'utf8'))
    return {
      runMode: parsed?.runMode === 'manual' ? 'manual' : 'auto',
      skillMode: parsed?.skillMode === 'preset' ? 'preset' : 'free',
      planInterview: parsed?.planInterview !== false,
    }
  } catch {
    return null
  }
}

export async function loadCanvas(cwd) {
  const root = theaterRoot(cwd)
  if (!root) return null
  try {
    const parsed = JSON.parse(await readFile(path.join(root, 'canvas.json'), 'utf8'))
    return normalizeCanvas(parsed)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

const canvasSaves = new Map()

export async function saveCanvas(cwd, data) {
  const root = theaterRoot(cwd)
  if (!root) return
  const previous = canvasSaves.get(root) || Promise.resolve()
  const run = previous.catch(() => {}).then(() => writeCanvas(cwd, root, data))
  const settled = run.finally(() => {
    if (canvasSaves.get(root) === settled) canvasSaves.delete(root)
  })
  canvasSaves.set(root, settled)
  await settled
}

async function writeCanvas(cwd, root, data) {
  await mkdir(root, { recursive: true })
  await mkdir(path.join(root, 'skills'), { recursive: true })
  const file = path.join(root, 'canvas.json')
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
  const payload = {
    version: 1,
    revision: Number(data.revision) || 1,
    activeProjectId: data.activeProjectId,
    activeProjectBySession: data.activeProjectBySession || {},
    skillMode: data.skillMode === 'preset' ? 'preset' : 'free',
    skillAssignments: cleanSkillAssignments(data.skillAssignments),
    runMode: data.runMode === 'manual' ? 'manual' : 'auto',
    planInterview: data.planInterview !== false,
    paused: data.paused === true,
    autoRetry: clampRetry(data.autoRetry),
    projects: data.projects,
  }
  try {
    await writeFile(tmp, JSON.stringify(payload), 'utf8')
    await rename(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
  await syncLeadSkills(cwd, payload.projects)
}

function validSkillName(name) {
  return typeof name === 'string' && Boolean(name) && name !== '.' && name !== '..'
    && name === path.basename(name) && !/[\\/\0]/.test(name)
}

function packSubSkillDirs(rootDir) {
  const found = []
  if (!noSymlinkComponents(rootDir)) return found
  let entries = []
  try {
    if (!lstatSync(rootDir).isDirectory()) return found
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    const sub = path.join(rootDir, entry.name, 'skills')
    try {
      if (noSymlinkComponents(sub) && lstatSync(sub).isDirectory()) found.push(sub)
    } catch {}
  }
  return found
}

function skillDirectories(cwd) {
  const root = theaterRoot(cwd)
  const packRoots = [
    ...(root ? [path.join(cwd, '.agents', 'skills'), path.join(cwd, 'packs')] : []),
    path.join(import.meta.dirname, '..', 'packs'),
  ]
  const subSkillDirs = packRoots.flatMap((dir) => packSubSkillDirs(dir))
  return [
    ...(root ? [path.join(cwd, '.agents', 'skills'), path.join(cwd, 'packs'), path.join(root, 'skills')] : []),
    path.join(import.meta.dirname, '..', 'packs'),
    ...subSkillDirs,
    path.join(import.meta.dirname, '..', 'agent'),
  ]
}

function noSymlinkComponents(file) {
  const absolute = path.resolve(file)
  const root = path.parse(absolute).root
  let current = root
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    try { if (lstatSync(current).isSymbolicLink()) return false } catch (error) {
      if (error?.code === 'ENOENT') return true
      return false
    }
  }
  return true
}

function skillSourceDir(cwd, name, managed) {
  const dirs = skillDirectories(cwd)
  if (managed) dirs.push(dirs.shift())
  return dirs.map((dir) => path.join(dir, name)).find((dir) => {
    try { return noSymlinkComponents(path.join(dir, 'SKILL.md')) && lstatSync(path.join(dir, 'SKILL.md')).isFile() } catch { return false }
  }) || ''
}

const pendingLeadSkillSyncs = new Set()
const leadSkillSyncs = new Map()

export async function syncLeadSkillsFromDisk(cwd) {
  const run = loadAndSyncLeadSkills(cwd)
  const entry = { cwd: typeof cwd === 'string' ? cwd : '', promise: run }
  pendingLeadSkillSyncs.add(entry)
  try {
    await run
  } finally {
    pendingLeadSkillSyncs.delete(entry)
  }
}

async function loadAndSyncLeadSkills(cwd) {
  const canvas = await loadCanvas(cwd)
  if (!canvas) return
  await syncLeadSkills(cwd, canvas.projects)
}

export async function syncLeadSkills(cwd, projects) {
  const key = theaterRoot(cwd)
  if (!key) return
  const previous = leadSkillSyncs.get(key) || Promise.resolve()
  const run = previous.catch(() => {}).then(() => copyLeadSkills(cwd, projects)).catch(() => {})
  leadSkillSyncs.set(key, run)
  try { await run } finally { if (leadSkillSyncs.get(key) === run) leadSkillSyncs.delete(key) }
}

function leadSkillSyncPending(cwd) {
  const target = typeof cwd === 'string' ? cwd : ''
  const root = target ? theaterRoot(target) : ''
  const pending = []
  for (const entry of pendingLeadSkillSyncs) {
    if (!target || entry.cwd === target || (root && theaterRoot(entry.cwd) === root)) pending.push(entry.promise)
  }
  for (const [key, promise] of leadSkillSyncs) {
    if (!target || key === root || key === target) pending.push(promise)
  }
  return pending
}

export async function drainLeadSkillSyncs(cwd = '') {
  for (let pass = 0; pass < 64; pass += 1) {
    const pending = leadSkillSyncPending(cwd)
    if (!pending.length) {
      await Promise.resolve()
      if (!leadSkillSyncPending(cwd).length) return
      continue
    }
    await Promise.allSettled(pending)
  }
}

async function copyLeadSkills(cwd, projects) {
  const root = theaterRoot(cwd)
  if (!root || !noSymlinkComponents(root)) return
  const wanted = new Set()
  for (const project of Object.values(projects || {})) {
    const nodes = new Map((project?.nodes || []).map((node) => [node.id, node]))
    const leads = new Set([...nodes.values()].filter((node) => node.type === 'lead').map((node) => node.id))
    for (const edge of project?.edges || []) {
      if (edge.role !== 'skill' || !leads.has(edge.to)) continue
      const skill = nodes.get(edge.from)
      const name = String(skill?.title || '').trim()
      if (skill?.type === 'skill' && validSkillName(name)) wanted.add(name)
    }
  }
  const manifestPath = path.join(root, 'lead-skills.json')
  if (!noSymlinkComponents(manifestPath)) return
  let previous = Object.create(null)
  try {
    const parsed = JSON.parse(await readFile(manifestPath, 'utf8'))

    if (parsed.version === 2 && parsed.owned && typeof parsed.owned === 'object') {
      previous = Object.fromEntries(Object.entries(parsed.owned).filter(([name, checksum]) => validSkillName(name) && /^[a-f0-9]{64}$/.test(checksum)))
    }
  } catch {}
  const destRoot = path.join(cwd, '.agents', 'skills')
  if (!noSymlinkComponents(destRoot)) return
  await mkdir(root, { recursive: true })
  await mkdir(destRoot, { recursive: true })
  const owned = Object.create(null)
  for (const name of wanted) {
    const dest = path.join(destRoot, name)
    if (!noSymlinkComponents(dest)) continue
    const current = await skillSnapshot(dest)
    const prior = Object.hasOwn(previous, name) ? previous[name] : ''
    if (prior && current && current.checksum !== prior) continue
    const source = skillSourceDir(cwd, name, Boolean(prior))
    if (!source) continue
    if (path.resolve(source) === path.resolve(dest)) {
      if (prior && current?.checksum === prior) owned[name] = prior
      continue
    }
    const next = await skillSnapshot(source)
    if (!next) continue
    if (current && !prior && current.checksum !== next.checksum) continue
    if (current?.checksum === next.checksum) {
      owned[name] = next.checksum
      continue
    }
    const stage = path.join(destRoot, `.theater-skill-${randomUUID()}`)
    try {
      await cp(source, stage, { recursive: true, force: false, errorOnExist: true })
      if ((await skillSnapshot(stage))?.checksum !== next.checksum) continue
      if (!current) await rename(stage, dest)
      else await installSkillFiles(stage, dest, current, next)
      owned[name] = next.checksum
    } finally { await rm(stage, { recursive: true, force: true }).catch(() => {}) }
  }
  for (const [name, checksum] of Object.entries(previous)) {
    if (wanted.has(name)) continue
    const dest = path.join(destRoot, name)
    if (noSymlinkComponents(dest) && (await skillSnapshot(dest))?.checksum === checksum) await rm(dest, { recursive: true, force: true })
  }
  const temporary = `${manifestPath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify({ version: 2, names: Object.keys(owned).sort(), owned }))
    await rename(temporary, manifestPath)
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}

async function skillSnapshot(dir) {
  if (!noSymlinkComponents(dir)) return null
  const hash = createHash('sha256')
  const files = []
  const directories = []
  async function walk(relative = '') {
    const entries = await readdir(path.join(dir, relative), { withFileTypes: true })
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const name = path.join(relative, entry.name)
      const info = await lstat(path.join(dir, name))
      if (info.isSymbolicLink()) throw new Error('skill-symlink')
      if (info.isDirectory()) {
        directories.push(name)
        hash.update(JSON.stringify(['directory', name]) + '\0')
        await walk(name)
      } else if (info.isFile()) {
        files.push(name)
        hash.update(JSON.stringify(['file', name, info.size]) + '\0')
        for await (const chunk of createReadStream(path.join(dir, name))) hash.update(chunk)
        hash.update('\0')
      } else throw new Error('skill-special-file')
    }
  }
  try {
    if (!(await lstat(dir)).isDirectory()) return null
    await walk()
    if (!files.includes('SKILL.md')) return null
    return { checksum: hash.digest('hex'), files, directories }
  } catch { return null }
}

async function installSkillFiles(stage, dest, current, next) {
  for (const name of next.directories) {
    if (current.files.includes(name)) await rm(path.join(dest, name), { force: true })
    await mkdir(path.join(dest, name), { recursive: true })
  }

  for (const name of [...next.files].sort((left, right) => Number(left === 'SKILL.md') - Number(right === 'SKILL.md'))) {
    if (current.directories.includes(name)) await rm(path.join(dest, name), { recursive: true, force: true })
    await rename(path.join(stage, name), path.join(dest, name))
  }
  for (const name of current.files) if (!next.files.includes(name)) await rm(path.join(dest, name), { force: true }).catch(() => {})
  for (const name of [...current.directories].sort((left, right) => right.length - left.length)) {
    if (!next.directories.includes(name)) await rmdir(path.join(dest, name)).catch(() => {})
  }
}

export function blankCanvas(skillMode = 'free', skillAssignments = {}, planInterview = true) {
  const project = blankProject('未命名剧场')
  return {
    version: 1,
    revision: 1,
    activeProjectId: project.id,
    activeProjectBySession: {},
    skillMode: skillMode === 'preset' ? 'preset' : 'free',
    skillAssignments: cleanSkillAssignments(skillAssignments),
    runMode: 'auto',
    planInterview: planInterview !== false,
    paused: false,
    autoRetry: null,
    projects: { [project.id]: project },
  }
}

export async function removeProjectFiles(cwd, projectId) {
  const root = projectRoot(cwd, projectId)
  if (root) await rm(root, { recursive: true, force: true })
}

export async function syncProjectFiles(cwd, project) {
  const root = projectRoot(cwd, project?.id)
  if (!root) return
  await mkdir(path.join(theaterRoot(cwd), 'skills'), { recursive: true })
  await mkdir(path.join(root, 'nodes'), { recursive: true })
  const folders = new Map((project.nodes || []).filter((node) => node.type === 'folder').map((node) => [node.id, node]))
  const folderNames = new Set()
  for (const folder of folders.values()) {
    const name = safeName(folder.title || folder.id)
    folderNames.add(name)
    await mkdir(path.join(root, 'folders', name), { recursive: true })
  }
  const live = new Set()
  for (const node of project.nodes || []) {
    if (!ID.test(node.id)) continue
    live.add(node.id)
    const folder = folders.get(node.folderId)
    const folderName = folder ? safeName(folder.title || folder.id) : ''
    const relative = folderName ? path.join('folders', folderName, `${node.id}.md`) : path.join('nodes', `${node.id}.md`)
    const file = path.join(root, relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, nodeDocument(project, node), 'utf8')
  }
  await prune(path.join(root, 'nodes'), live)
  await pruneFolders(path.join(root, 'folders'), live, folderNames)
}

function normalizeCanvas(parsed) {
  const projects = {}
  const source = parsed?.projects && typeof parsed.projects === 'object' ? parsed.projects : {}
  for (const value of Object.values(source)) {
    const project = normalizeProject(value)
    projects[project.id] = project
  }
  if (!Object.keys(projects).length) return blankCanvas(parsed?.skillMode, parsed?.skillAssignments)
  const active = projects[parsed?.activeProjectId] ? parsed.activeProjectId : Object.keys(projects)[0]
  return {
    version: 1,
    revision: Number(parsed?.revision) || 1,
    activeProjectId: active,
    activeProjectBySession: Object.fromEntries(Object.entries(parsed?.activeProjectBySession || {})
      .filter(([sessionId, projectId]) => sessionId.length > 0 && sessionId.length <= 160 && Object.hasOwn(projects, projectId))),
    skillMode: parsed?.skillMode === 'preset' ? 'preset' : 'free',
    skillAssignments: cleanSkillAssignments(parsed?.skillAssignments),
    runMode: parsed?.runMode === 'manual' ? 'manual' : 'auto',
    planInterview: parsed?.planInterview !== false,
    paused: parsed?.paused === true,
    autoRetry: clampRetry(parsed?.autoRetry),
    projects,
  }
}

async function collectSkills(dir, list, read, seen, skills) {
  let entries = []
  try {
    if (!noSymlinkComponents(dir)) return
    entries = await list(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const file = path.join(dir, entry.name, 'SKILL.md')
    let text = ''
    try {
      if (!noSymlinkComponents(file) || !lstatSync(file).isFile()) continue
      text = await read(file)
    } catch {
      text = ''
    }
    const parsed = parseSkill(text)
    if (!parsed) continue
    const name = parsed.name || entry.name
    if (seen.has(name)) continue
    seen.add(name)
    skills.push(discoveredSkill(name, parsed, listSkillScriptsSync(path.join(dir, entry.name))))
  }
}

async function readSkillList(cwd, list, read) {
  const skills = []
  const seen = new Set()
  for (const dir of skillDirectories(cwd)) await collectSkills(dir, list, read, seen, skills)
  return skills.sort((a, b) => a.name.localeCompare(b.name))
}

function parseSkill(text) {
  const match = String(text || '').match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return null
  const name = field(match[1], 'name')
  const description = field(match[1], 'description')
  if (!name || !description) return null
  const skill = { name, description }
  const triggers = frontList(match[1], 'triggers', 16)
  const roles = frontList(match[1], 'roles', 8)
  const scope = frontScope(match[1])
  if (triggers.length) skill.triggers = triggers
  if (roles.length) skill.roles = roles
  if (scope) skill.scope = scope
  return skill
}

function discoveredSkill(name, parsed, scripts = []) {
  const skill = { name, description: parsed.description }
  if (Array.isArray(parsed.triggers) && parsed.triggers.length) skill.triggers = parsed.triggers
  if (Array.isArray(parsed.roles) && parsed.roles.length) skill.roles = parsed.roles
  if (parsed.scope) skill.scope = parsed.scope
  if (Array.isArray(scripts) && scripts.length) skill.scripts = scripts
  return skill
}

function frontList(frontmatter, key, max) {
  const raw = field(frontmatter, key)
  if (!raw) return []
  const body = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw
  const items = []
  for (const part of body.split(',')) {
    const value = part.trim().replace(/^["']|["']$/g, '')
    if (!value || items.includes(value)) continue
    items.push(value)
    if (items.length >= max) break
  }
  return items
}

function frontScope(frontmatter) {
  const value = field(frontmatter, 'scope')
  return value === 'production' || value === 'evaluation' || value === 'orchestration' ? value : ''
}

function field(frontmatter, key) {
  const match = frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'))
  return match ? match[1].trim().replace(/^["']|["']$/g, '').slice(0, 500) : ''
}

function safeName(value) {
  return String(value || 'untitled').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 80) || 'untitled'
}

function nodeDocument(project, node) {
  return [
    '---',
    `id: ${node.id}`,
    `type: ${node.type}`,
    `title: ${JSON.stringify(node.title || '')}`,
    `project: ${project.id}`,
    `folder: ${node.folderId || ''}`,
    '---',
    '',
    node.prompt ? `# Prompt\n\n${node.prompt}` : '',
    node.body ? `# Body\n\n${node.body}` : '',
  ].filter(Boolean).join('\n')
}

async function prune(dir, live) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const id = entry.name.slice(0, -3)
    if (!live.has(id)) await rm(path.join(dir, entry.name), { force: true })
  }
}

async function pruneFolders(dir, live, names) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const target = path.join(dir, entry.name)
    if (!entry.isDirectory()) continue
    if (!names.has(entry.name)) {
      await rm(target, { recursive: true, force: true })
      continue
    }
    await prune(target, live)
  }
}
