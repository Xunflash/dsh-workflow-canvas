import path from 'node:path'
import { realpathSync } from 'node:fs'
import { agentRole, resolveNodeType } from '../../node-types.js'
import { devTeamMembers, recordSkillTrace, shareSkillNodes, skillNamesOn } from '../../logic.js'
import { cleanContextPolicy } from '../runtime/context.js'
import { matchTaskSkills, selectScopedSkills, selectTypeSkills } from '../canvas/type-skills.js'
import { readSkillBody, readSkills, resolveSkillScript } from '../../workspace.js'

const LEAD_ONLY_SKILLS = new Set(['theater-canvas', 'graph-loop', 'workflow-builder'])

export function carriedSkillBodies(project) {
  const map = new Map()
  if (!Array.isArray(project?.skillFiles)) return map
  for (const item of project.skillFiles) {
    if (!item || typeof item.name !== 'string' || typeof item.body !== 'string' || !item.body) continue
    if (!map.has(item.name)) map.set(item.name, item)
  }
  return map
}

export async function catalogSkillFiles(project, cwd) {
  const names = []
  const linked = new Set()
  for (const node of project?.nodes || []) {
    if (!['agent', 'team'].includes(node?.type) && !resolveNodeType(node?.type, project)?.executable) continue
    for (const name of skillNamesOn(project, node)) {
      if (!name || linked.has(name)) continue
      linked.add(name)
      names.push(name)
    }
  }
  const own = project && Object.hasOwn(project, 'skillAssignments') ? project.skillAssignments : null
  if (own && typeof own === 'object' && !Array.isArray(own)) {
    for (const value of Object.values(own)) {
      if (!Array.isArray(value)) continue
      for (const name of value) {
        if (typeof name !== 'string' || !name || names.includes(name)) continue
        if (LEAD_ONLY_SKILLS.has(name) && !linked.has(name)) continue
        names.push(name)
      }
    }
  }
  const carried = carriedSkillBodies(project)
  const files = []
  for (const name of names) {
    const skill = await readSkillBody(cwd, name)
    if (skill?.body) {
      files.push({ name: skill.name || name, body: skill.body })
      continue
    }
    const file = carried.get(name)
    if (file?.body) files.push({ name: file.name, body: file.body })
  }
  return files
}

export function catalogWithCarried(catalog, project) {
  const list = Array.isArray(catalog) ? catalog.slice() : []
  const known = new Set(list.map((skill) => skill?.name).filter((name) => typeof name === 'string' && name))
  for (const item of Array.isArray(project?.skillFiles) ? project.skillFiles : []) {
    if (!item || typeof item.name !== 'string' || !item.name || known.has(item.name)) continue
    if (typeof item.body !== 'string' || !item.body) continue
    known.add(item.name)
    list.push({ name: item.name, description: '', carried: true })
  }
  return list
}

export function skillAssignmentsFor(project, settings) {
  const canvas = settings?.skillAssignments
  if (!project || typeof project !== 'object' || !Object.hasOwn(project, 'skillAssignments')) return canvas
  const own = project.skillAssignments && typeof project.skillAssignments === 'object' ? project.skillAssignments : {}
  const base = canvas && typeof canvas === 'object' ? canvas : {}
  return { ...base, ...own }
}

function knownSkillNames(catalog) {
  const known = new Set()
  for (const skill of Array.isArray(catalog) ? catalog : []) {
    if (typeof skill?.name === 'string' && skill.name) known.add(skill.name)
  }
  return known
}

function declaredSkillNames(project, types, known) {
  const wanted = new Set(Array.isArray(types) ? types : [])
  const names = []
  for (const item of Array.isArray(project?.nodeTypes) ? project.nodeTypes : []) {
    if (!item || typeof item.id !== 'string' || !wanted.has(item.id) || !Array.isArray(item.skills)) continue
    for (const raw of item.skills) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (!name || !known.has(name) || names.includes(name)) continue
      names.push(name)
    }
  }
  return names
}

function assignmentSkillNames(types, assignmentMap) {
  const names = []
  for (const type of Array.isArray(types) ? types : []) {
    const assigned = assignmentMap?.[type]
    if (!Array.isArray(assigned)) continue
    for (const raw of assigned) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (!name || names.includes(name)) continue
      names.push(name)
    }
  }
  return names
}

function edgeSkillTitles(project, node) {
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))
  const names = []
  for (const edge of project?.edges || []) {
    if (edge?.to !== node?.id || edge.role !== 'skill') continue
    const source = byId.get(edge.from)
    const title = source?.type === 'skill' && typeof source.title === 'string' ? source.title.trim() : ''
    if (!title || names.includes(title)) continue
    names.push(title)
  }
  return names
}

function carriedOnlyNames(catalog) {
  const names = []
  for (const skill of Array.isArray(catalog) ? catalog : []) {
    if (skill?.carried !== true || typeof skill.name !== 'string' || !skill.name || names.includes(skill.name)) continue
    names.push(skill.name)
  }
  return names
}

export function packetWithSkillTrace(packet, node) {
  const trace = Array.isArray(node?.skillTrace) ? node.skillTrace : []
  const line = `skillTrace: ${JSON.stringify(trace)}`
  if (typeof packet === 'string' && packet.includes(line)) return packet
  return `${packet || ''}\n\n## SKILL TRACE\n${line}`
}

export function placeTypeSkills(project, assignments, skills, options = {}) {
  if (!project) return
  const sameName = options.sameName === true
  const catalog = Array.isArray(skills) ? skills : []
  const known = knownSkillNames(catalog)
  const hasDeclared = (Array.isArray(project.nodeTypes) ? project.nodeTypes : []).some((item) => Array.isArray(item?.skills) && item.skills.length)
  if (!sameName && (!assignments || typeof assignments !== 'object') && !hasDeclared) return

  const onlyWriterId = typeof options.onlyWriterId === 'string' ? options.onlyWriterId : ''
  const assignmentMap = assignments && typeof assignments === 'object' ? assignments : {}
  const teamMembers = devTeamMembers(project)
  const carried = carriedOnlyNames(catalog)
  for (const { writer, types } of writerTargetGroups(project)) {
    if (onlyWriterId && writer.id !== onlyWriterId) continue
    if (!options.refresh && (writer.status !== 'idle' || writer.inputHash || writer.resumeAt)) continue
    const restricted = ['developer', 'runner', 'reviewer'].includes(agentRole(writer.role)) || teamMembers.has(writer.id)
    let selected = sameName ? types : types.filter((type) => Object.hasOwn(assignmentMap, type) || Object.hasOwn(assignmentMap, `group:${resolveNodeType(type, project)?.group}`))
    let chosenMap = assignmentMap
    if (restricted) {
      chosenMap = {}
      selected = []
      for (const type of types) {
        const assigned = Object.hasOwn(assignmentMap, type) ? assignmentMap[type] : assignmentMap[`group:${resolveNodeType(type, project)?.group}`]
        if (!Array.isArray(assigned)) continue
        const allowed = []
        for (const raw of assigned) {
          const name = typeof raw === 'string' ? raw.trim() : ''
          if (!name || allowed.includes(name)) continue
          allowed.push(name)
        }
        chosenMap[type] = allowed
        selected.push(type)
      }
    }
    const declared = restricted ? [] : declaredSkillNames(project, types.filter((type) => !Object.hasOwn(assignmentMap, type) && !Object.hasOwn(assignmentMap, `group:${resolveNodeType(type, project)?.group}`)), known)
    const scoped = selectScopedSkills(catalog, writer, project, assignmentMap, sameName)
    const names = []
    for (const name of [...scoped.map((entry) => entry.name), ...selectTypeSkills(catalog, selected, chosenMap, project), ...declared]) {
      if (LEAD_ONLY_SKILLS.has(name)) continue
      if (!name || names.includes(name)) continue
      names.push(name)
    }
    const explicit = Object.keys(assignmentMap).some((key) => types.includes(key) || key === `role:${writer.role}` || key.startsWith('group:') && types.some((type) => key === `group:${resolveNodeType(type, project)?.group}`))
    const manualSkills = project.edges.filter((edge) => edge.role === 'skill' && edge.to === writer.id && !edge.autoSkill)
    const matched = sameName && !explicit && !names.length && !manualSkills.length
      ? matchTaskSkills(catalog.filter((skill) => !LEAD_ONLY_SKILLS.has(skill.name)), writerTaskText(project, writer), { role: agentRole(writer.role) }) : []
    names.push(...matched)
    linkSkillNames(project, writer, names, catalog)
    const carriedOnWriter = new Set(carried)
    recordSkillTrace(project, writer, {
      type: declared,
      assignment: assignmentSkillNames(types, chosenMap),
      role: scoped.filter((entry) => entry.source === 'role').map((entry) => entry.name),
      group: types.flatMap((type) => Object.hasOwn(assignmentMap, type) ? [] : assignmentMap[`group:${resolveNodeType(type, project)?.group}`] || []),
      team: scoped.filter((entry) => entry.source === 'team').map((entry) => entry.name),
      match: [...matched, ...(writer.skillTrace || []).filter((entry) => entry.source === 'match').map((entry) => entry.name)],
      edge: edgeSkillTitles(project, writer).filter((name) => !carriedOnWriter.has(name)),
      carried,
    })
  }
  project.edges = project.edges.filter((edge) => {
    if (edge.role !== 'skill') return true
    const target = project.nodes.find((node) => node.id === edge.to)
    return ['agent', 'lead', 'team'].includes(target?.type) || resolveNodeType(target?.type, project)?.executable
  })
}

function writerTargetGroups(project) {
  const groups = []
  const index = new Map()
  for (const edge of project.edges || []) {
    if (edge.role !== 'target') continue
    const target = (project.nodes || []).find((node) => node.id === edge.to)
    const writer = (project.nodes || []).find((node) => node.id === edge.from)
    if (!target?.type || writer?.type !== 'agent') continue
    let group = index.get(writer.id)
    if (!group) {
      group = { writer, types: [writer.type] }
      index.set(writer.id, group)
      groups.push(group)
    }
    if (!group.types.includes(target.type)) group.types.push(target.type)
  }
  const targeted = new Set(project.edges.filter((edge) => edge.role === 'target').map((edge) => edge.to))
  for (const node of project.nodes) {
    if (node.type === 'agent' || !targeted.has(node.id) && resolveNodeType(node.type, project)?.autoRun) {
      if (!index.has(node.id)) groups.push({ writer: node, types: [node.type] })
    }
  }
  return groups
}

function writerTaskText(project, writer) {
  const titles = []
  for (const edge of project?.edges || []) {
    if (edge?.role !== 'target' || edge.from !== writer?.id) continue
    const target = (project.nodes || []).find((node) => node.id === edge.to)
    if (!target || target.type === 'agent') continue
    const title = typeof target.title === 'string' ? target.title.trim() : ''
    if (title && !titles.includes(title)) titles.push(title)
  }
  return `${writer?.title || ''} ${writer?.body || ''} ${writer?.role || ''} ${titles.join(' ')}`
}

function linkSkillNames(project, node, names, skills) {
  const byId = new Map(project.nodes.map((item) => [item.id, item]))
  const automated = new Set(project.edges.filter((edge) => edge.role === 'skill' && edge.to === node.id && edge.autoSkill).map((edge) => byId.get(edge.from)?.title))
  const retained = (node.collaboration?.skillNames || []).filter((name) => !automated.has(name))
  project.edges = project.edges.filter((edge) => edge.role !== 'skill' || edge.to !== node.id || !edge.autoSkill || names.includes(byId.get(edge.from)?.title))
  node.collaboration = { ...node.collaboration, skillNames: [...names, ...retained] }
  if (!names.length) return
  const existing = new Set(project.edges.map((edge) => edge.id))
  shareSkillNodes(project, node, [...names, ...retained, ...skillNamesOn(project, node)], skills)
  for (const edge of project.edges) if (edge.role === 'skill' && edge.to === node.id && !existing.has(edge.id) && names.includes(byId.get(edge.from)?.title || project.nodes.find((item) => item.id === edge.from)?.title)) edge.autoSkill = true
}

export async function attachSkills(project, node, settings, cwd, fixedSkills = false) {
  if (fixedSkills) return
  if (!cwd || node?.type !== 'agent') return
  const catalog = catalogWithCarried(await readSkills(cwd), project)
  const preset = settings?.skillMode === 'preset'
  placeTypeSkills(project, skillAssignmentsFor(project, settings), catalog, {
    sameName: !preset,
    skipLinked: true,
    onlyWriterId: node.id,
  })
}

function workspaceScriptFile(cwd, name, script) {
  if (typeof cwd !== 'string' || !cwd) return null
  const resolved = resolveSkillScript(cwd, name, script)
  if (!resolved?.file) return null
  let root = ''
  let file = ''
  try {
    root = realpathSync(cwd)
    file = realpathSync(resolved.file)
  } catch {
    return null
  }
  if (!root || root === path.parse(root).root) return null
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) return null
  return resolved
}

export async function discoverSkillScripts(roleDefinition, context, attached, cwd) {
  const policy = cleanContextPolicy(context)
  const discover = Boolean(roleDefinition?.tools?.includes('run_skill_script') && policy.includeSkills !== false)
  const excluded = new Set(discover && Array.isArray(policy.excludeSkills) ? policy.excludeSkills : [])
  const scripts = []
  const seen = new Set()
  const push = (name, script) => {
    if (typeof name !== 'string' || typeof script !== 'string' || !name || !script || excluded.has(name)) return false
    const key = `${name}/${script}`
    if (seen.has(key)) return false
    seen.add(key)
    scripts.push({ skill: name, script })
    return true
  }
  for (const skill of Array.isArray(attached) ? attached : []) {
    for (const script of Array.isArray(skill?.scripts) ? skill.scripts : []) push(skill?.name, script)
  }
  const workspace = []
  if (discover && typeof cwd === 'string' && cwd) {
    for (const skill of await readSkills(cwd)) {
      if (!skill?.name || excluded.has(skill.name)) continue
      const kept = []
      for (const script of Array.isArray(skill.scripts) ? skill.scripts : []) {
        if (!workspaceScriptFile(cwd, skill.name, script)) continue
        if (push(skill.name, script) || seen.has(`${skill.name}/${script}`)) kept.push(script)
      }
      const files = [...new Set(kept)]
      if (files.length) {
        const skillPath = typeof skill.file === 'string' && skill.file ? path.relative(cwd, skill.file).replaceAll(path.sep, '/') : ''
        workspace.push({
          name: skill.name,
          description: typeof skill.description === 'string' ? skill.description : '',
          ...(skillPath && !skillPath.startsWith('..') && !path.isAbsolute(skillPath) ? { skillFile: skillPath } : {}),
          scripts: files,
        })
      }
    }
  }
  return { scripts, workspace }
}
