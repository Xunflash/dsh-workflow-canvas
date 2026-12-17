import { resolveNodeType } from '../../node-types.js'

export function validSkillSelector(value) {
  return typeof value === 'string' && (/^[a-z][a-z0-9-]{0,30}$/.test(value)
    || /^group:(text|config|media|agent|system)$/.test(value)
    || /^role:[a-z][a-z0-9-]{0,30}$/.test(value)
    || /^team:[a-zA-Z0-9_-]{1,80}$/.test(value))
}

function groupSkill(type, known, project) {
  const group = resolveNodeType(type, project)?.group
  return typeof group === 'string' && known.has(group) ? [group] : []
}

export function selectTypeSkills(catalog, types, assignments = {}, project) {
  const known = new Set()
  for (const skill of Array.isArray(catalog) ? catalog : []) {
    if (typeof skill?.name === 'string' && skill.name) known.add(skill.name)
  }
  const map = assignments && typeof assignments === 'object' ? assignments : {}
  const chosen = []
  const seen = new Set()
  for (const type of Array.isArray(types) ? types : []) {
    if (typeof type !== 'string' || !type) continue
    const assigned = Object.hasOwn(map, type) ? map[type] : map[`group:${resolveNodeType(type, project)?.group}`]
    const names = Array.isArray(assigned)
      ? assigned
      : known.has(type) ? [type] : groupSkill(type, known, project)
    for (const raw of names) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (!name || !known.has(name) || seen.has(name)) continue
      seen.add(name)
      chosen.push(name)
    }
  }
  return chosen
}

export function selectScopedSkills(catalog, node, project, assignments = {}, automatic = false) {
  const known = new Set(catalog.map((skill) => skill.name))
  const selected = []
  const add = (names, source) => {
    for (const name of Array.isArray(names) ? names : []) {
      if (known.has(name) && !selected.some((entry) => entry.name === name)) selected.push({ name, source })
    }
  }
  const role = node.type === 'agent' ? node.role || 'writer' : ''
  const assigned = assignments[`role:${role}`]
  if (role) add(Array.isArray(assigned) ? assigned : automatic && known.has(role) ? [role] : [], 'role')
  for (const team of project.nodes.filter((item) => item.type === 'team')) {
    if (!project.edges.some((edge) => !['target', 'feedback', 'skill'].includes(edge.role)
      && (edge.from === team.id && edge.to === node.id || edge.to === team.id && edge.from === node.id))) continue
    add(assignments[`team:${team.id}`], 'team')
    add(team.collaboration?.skillNames, 'team')
    add(project.edges.filter((edge) => edge.role === 'skill' && edge.to === team.id)
      .map((edge) => project.nodes.find((item) => item.id === edge.from && item.type === 'skill')?.title), 'team')
  }
  return selected
}

export function matchTaskSkills(catalog, text, options = {}) {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  const ignored = new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'node', 'agent', 'write', 'text', 'task', '节点', '智能', '任务', '使用', '根据', '完成'])
  const positiveText = (value) => String(value || '').split(/[。！？.!?；;,，\n]/)
    .map((clause) => clause.split(/(?:不要|不用|不使用|不得|禁止|无需|不用于|避免)|\b(?:do not|don't|not for|without|never|no|avoid|exclude)\b/i)[0]).join(' ')
  const accept = (piece) => !ignored.has(piece) && (/^[a-z0-9]{3,}$/.test(piece) || /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/.test(piece) || /^[\p{Script=Han}]{2,}$/u.test(piece))
  const tokens = (value) => {
    const source = positiveText(value).toLowerCase()
    const found = new Set()
    const add = (segment) => {
      if (!segment || ignored.has(segment)) return
      const pieces = [segment]
      if (/[-_]/.test(segment)) for (const piece of segment.split(/[-_]+/)) if (piece && piece !== segment) pieces.push(piece)
      for (const piece of pieces) if (accept(piece)) found.add(piece)
    }
    for (const part of segmenter.segment(source)) if (part.isWordLike) add(part.segment)
    for (const match of source.matchAll(/[a-z0-9]+(?:[-_][a-z0-9]+)+/g)) add(match[0])
    return found
  }
  const query = tokens(text)
  const queryText = positiveText(text).toLowerCase()
  const mentioned = (phrase) => {
    const needle = String(phrase || '').trim().toLowerCase()
    if (!needle) return false
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[^a-z0-9_-])${escaped}(?=$|[^a-z0-9_-])`, 'i').test(queryText)
  }
  return catalog.flatMap((skill) => {
    if (!skill || typeof skill.name !== 'string' || skill.scope === 'orchestration') return []
    if (options?.role && Array.isArray(skill.roles) && skill.roles.length > 0 && !skill.roles.includes(options.role)) return []
    const words = tokens(`${skill.name} ${skill.description || ''}`)
    let score = [...query].filter((word) => words.has(word)).length
    if (mentioned(skill.name)) score += 6
    for (const trigger of Array.isArray(skill.triggers) ? skill.triggers : []) {
      if (!mentioned(trigger)) continue
      score += String(trigger).trim().split(/\s+/).filter(Boolean).length >= 2 ? 4 : 2
    }
    return score >= 2 ? [{ name: skill.name, score }] : []
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 3).map((entry) => entry.name)
}
