import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { resolveWorkspacePath } from '../runtime/worker-tools.js'
import { discoverSkillPacks } from '../canvas/skill-packs.js'
import { compileGraphdownToOrchestration } from '../canvas/graphdown.js'
import { compilePythonToOrchestration } from '../canvas/python-dsl.js'

const TEMPLATE_DIRS = ['templates', path.join('workflows', 'templates')]
const SUFFIX = '.orchestration.json'
const MAX_TEMPLATES = 48
const MAX_FILE_BYTES = 1024 * 1024

function inside(root, target) {
  return target === root || target.startsWith(root + path.sep)
}

function templateSlug(filename) {
  const stem = filename.slice(0, -SUFFIX.length).trim().toLowerCase()
  const cleaned = stem.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return cleaned || 'workspace-template'
}

function entryInputNode(nodes, edges) {
  const incoming = new Set()
  for (const edge of edges || []) {
    if (!edge?.to) continue
    if ((edge.role || 'source') === 'source' || edge.role === 'target') incoming.add(edge.to)
  }
  return (nodes || []).find((node) => {
    if (!node || typeof node.id !== 'string' || node.frozen === true) return false
    if (['agent', 'team', 'skill', 'folder', 'lead'].includes(node.type)) return false
    return !incoming.has(node.id)
  }) || null
}

function validOrchestrationEnvelope(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.kind === 'theater-orchestration'
    && value.version === 1
    && Array.isArray(value.nodes)
    && Array.isArray(value.edges)
  )
}

function hydrateTemplate(orchestration, input = {}) {
  const graph = structuredClone(orchestration)
  const textInput = typeof input.body === 'string'
    ? input.body
    : typeof input.brief === 'string'
      ? input.brief
      : typeof input.task === 'string'
        ? input.task
        : ''
  if (textInput.trim()) {
    const entry = entryInputNode(graph.nodes, graph.edges)
    if (entry) entry.body = textInput
    graph.autoRun = true
  }
  if (typeof input.title === 'string' && input.title.trim()) graph.title = input.title.trim()
  return graph
}

async function compileTemplateFile(fullPath, cwd) {
  const raw = await readFile(fullPath, 'utf8')
  if (fullPath.endsWith(SUFFIX)) {
    const parsed = JSON.parse(raw)
    return validOrchestrationEnvelope(parsed) ? parsed : null
  }
  if (fullPath.endsWith('.gd.md') || fullPath.endsWith('.graphdown')) {
    const compiled = compileGraphdownToOrchestration(raw, { filename: path.basename(fullPath), cwd })
    return compiled.ok && validOrchestrationEnvelope(compiled.orchestration) ? compiled.orchestration : null
  }
  if (fullPath.endsWith('.py')) {
    const compiled = await compilePythonToOrchestration(raw, { filename: path.basename(fullPath), cwd })
    return compiled.ok && validOrchestrationEnvelope(compiled.orchestration) ? compiled.orchestration : null
  }
  return null
}

function uniqueId(baseId, prefix, reserved, usedIds) {
  let id = reserved.has(baseId) || usedIds.has(baseId) ? `${prefix}:${baseId}` : baseId
  if (reserved.has(id) || usedIds.has(id)) {
    let suffix = 2
    while (reserved.has(`${id}-${suffix}`) || usedIds.has(`${id}-${suffix}`)) suffix += 1
    id = `${id}-${suffix}`
  }
  usedIds.add(id)
  return id
}

async function scanWorkspaceTemplates(cwd, existingIds = new Set()) {
  const reserved = new Set(existingIds)
  const usedIds = new Set()
  const found = []

  if (typeof cwd === 'string' && path.isAbsolute(cwd)) {
    const root = await realpath(cwd).catch(() => '')
    if (root) {
      for (const relDir of TEMPLATE_DIRS) {
        if (found.length >= MAX_TEMPLATES) break
        const dir = await resolveWorkspacePath(cwd, relDir)
        if (!dir) continue
        let entries
        try { entries = await readdir(dir, { withFileTypes: true }) } catch { continue }
        entries.sort((left, right) => left.name.localeCompare(right.name))
        for (const entry of entries) {
          if (found.length >= MAX_TEMPLATES) break
          if (!entry.name.endsWith(SUFFIX) || entry.isDirectory()) continue
          const fullPath = path.join(dir, entry.name)
          const linkInfo = await lstat(fullPath).catch(() => null)
          if (!linkInfo || linkInfo.isSymbolicLink()) continue
          const real = await realpath(fullPath).catch(() => '')
          if (!real || !inside(root, real)) continue
          const info = await stat(real).catch(() => null)
          if (!info?.isFile() || info.size <= 0 || info.size > MAX_FILE_BYTES) continue
          let parsed
          try { parsed = JSON.parse(await readFile(real, 'utf8')) } catch { continue }
          if (!validOrchestrationEnvelope(parsed)) continue
          const baseId = templateSlug(entry.name)
          const id = uniqueId(baseId, 'workspace', reserved, usedIds)
          const relFile = path.relative(root, real).split(path.sep).join('/')
          const entryNode = entryInputNode(parsed.nodes, parsed.edges)
          const definition = {
            id,
            version: 1,
            title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : baseId,
            description: `Workspace template from ${relFile}`,
            source: 'workspace',
            file: relFile,
            parameters: {
              title: typeof parsed.title === 'string' ? parsed.title : baseId,
              ...(entryNode ? { body: typeof entryNode.body === 'string' ? entryNode.body : '' } : {}),
            },
          }
          found.push({
            definition,
            build: (input = {}) => hydrateTemplate(parsed, input),
          })
        }
      }
    }
  }

  const packs = await discoverSkillPacks(cwd)
  for (const pack of packs) {
    for (const tpl of pack.templates) {
      if (found.length >= MAX_TEMPLATES) break
      const id = uniqueId(tpl.id, pack.id, reserved, usedIds)
      const definition = {
        id,
        version: 1,
        title: tpl.title || tpl.id,
        description: tpl.description || `Skill pack "${pack.id}" template (${tpl.file})`,
        source: `pack:${pack.id}`,
        packId: pack.id,
        file: tpl.file,
        parameters: { title: tpl.title || tpl.id, body: '' },
      }
      found.push({
        definition,
        build: async (input = {}) => {
          const parsed = await compileTemplateFile(tpl.fullPath, cwd)
          if (!parsed) throw new Error(`Failed to load skill pack template ${pack.id}/${tpl.file}`)
          return hydrateTemplate(parsed, input)
        },
      })
    }
  }

  return found
}

export async function discoverWorkspaceTemplates(cwd, existingIds = new Set()) {
  const entries = await scanWorkspaceTemplates(cwd, existingIds)
  return entries.map((item) => item.definition)
}

export async function loadWorkspaceTemplate(cwd, templateId, existingIds = new Set()) {
  if (typeof templateId !== 'string' || !templateId.trim()) return null
  const entries = await scanWorkspaceTemplates(cwd, existingIds)
  return entries.find((item) => item.definition.id === templateId.trim()) || null
}
