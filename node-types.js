import { normalizeDeclarativeSpec, STRUCTURAL_CONFIG_KEYS } from './src/canvas/declarative-node.js'
import { checkCommandSpec } from './src/runtime/check-commands.js'

export { STRUCTURAL_CONFIG_KEYS }

const GROUPS = ['text', 'config', 'media', 'agent', 'system']
const ID_PATTERN = /^[a-z][a-z0-9-]{0,30}$/
const ROLE_TOOLS = new Set(['edit_node', 'team_post', 'glob', 'read_file', 'read_image', 'write_file', 'run_check', 'run_skill_script', 'git_read'])

export function cleanNodeData(value, depth = 0) {
  if (depth > 16 || value == null) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (Array.isArray(value)) return value.slice(0, 1000).map((item) => cleanNodeData(item, depth + 1))
  if (typeof value !== 'object') return null
  const result = {}
  for (const [key, item] of Object.entries(value).slice(0, 1000)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || typeof item === 'function' || item === undefined) continue
    result[key] = cleanNodeData(item, depth + 1)
  }
  return result
}

export function hasOutputValue(value, depth = 0) {
  if (depth > 16 || value == null) return false
  if (typeof value === 'string') return Boolean(value.trim())
  if (typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  return typeof value === 'object' && Object.values(value).some((item) => hasOutputValue(item, depth + 1))
}

const TEXT_MENU = { fields: ['body', 'model', 'thinking', 'frozen', 'folder'], actions: ['generate', 'preview', 'delete'] }
const OTHER_MENU = { fields: ['prompt', 'frozen', 'folder'], actions: ['preview', 'delete'] }

function copyMenu(menu) {
  return {
    fields: Array.isArray(menu?.fields) ? menu.fields.map((item) => String(item)) : [],
    ...(Array.isArray(menu?.primaryFields) ? { primaryFields: menu.primaryFields.map(String) } : {}),
    actions: Array.isArray(menu?.actions) ? menu.actions.map((item) => String(item)) : [],
  }
}

function defaultMenu(group) {
  return copyMenu(group === 'text' ? TEXT_MENU : OTHER_MENU)
}

function builtin(id, group, addable, labelKey, menu) {
  const executable = group === 'text' || group === 'media' || id === 'agent'
  return { id, group, addable, builtin: true, labelKey, menu: copyMenu(menu), executable, autoRun: group === 'media' || id === 'agent', executor: group === 'text' ? 'text' : executable ? id : '', defaults: {} }
}

const BUILTINS = [
  builtin('record', 'text', true, 'typeRecord', { fields: ['body', 'frozen', 'folder'], actions: ['generate', 'preview', 'discuss', 'delete'] }),
  builtin('agent', 'agent', true, 'typeAgent', { fields: ['role', 'dispatch', 'checks', 'frozen', 'folder'], actions: ['preview', 'discuss', 'delete'] }),
  builtin('lead', 'system', false, 'typeLead', { fields: [], actions: [] }),
  builtin('team', 'system', true, 'typeTeam', { fields: ['body', 'folder'], actions: ['delete'] }),
  builtin('skill', 'system', true, 'typeSkill', { fields: [], actions: ['preview', 'delete'] }),
  builtin('folder', 'system', true, 'typeFolder', { fields: [], actions: ['fold', 'delete'] }),
]

const byId = new Map(BUILTINS.map((item) => [item.id, item]))
const declarationRuntimes = new Map()
const typeScopes = new WeakMap()
const roleScopes = new WeakMap()

export const NODE_TYPES = BUILTINS.map((item) => item.id)
export const TEXT_TYPES = BUILTINS.filter((item) => item.group === 'text').map((item) => item.id)
export const CONFIG_TYPES = BUILTINS.filter((item) => item.group === 'config').map((item) => item.id)

export const AGENT_ROLES = { writer: 'writer', planner: 'planner', reviewer: 'reviewer', runner: 'runner', developer: 'developer' }

const roles = new Map([
  ['writer', { id: 'writer', tools: ['edit_node'], instructions: '', builtin: true, retired: false }],
  ['planner', { id: 'planner', tools: ['edit_node', 'team_post', 'glob', 'read_file', 'read_image'], instructions: '你负责策划讨论。根据连线材料和工作区文件提出方案和证据，将意见写入指定节点；保留不确定性。不能修改生产文件。', builtin: true, retired: false }],
  ['reviewer', { id: 'reviewer', tools: ['edit_node', 'git_read', 'glob', 'read_file', 'read_image', 'run_skill_script'], instructions: '按用户实际使用路径核对结果。界面任务查看真实截图，不能用亮度网格、自报数值或测试通过代替视觉与默认行为验收。未实际验证的部分明确标为未验证。', builtin: true, retired: false }],
  ['runner', { id: 'runner', tools: ['edit_node', 'run_check', 'run_skill_script', 'glob', 'read_file', 'read_image'], instructions: '执行声明检查后用只读工具检查证据文件。相同失败不要无变化重复执行；将真实退出码、错误和证据路径写回，连着团队时通知负责修复的成员。检查失败不能声称通过，不能修改生产文件或测试。', builtin: true, retired: false }],
  ['developer', { id: 'developer', tools: ['edit_node', 'glob', 'read_file', 'read_image', 'write_file', 'run_check', 'run_skill_script'], instructions: '界面任务先按用户实际打开和操作的路径验证默认行为，再验证调试接口；不要让测试辅助调用掩盖默认行为缺陷。用 read_image 检查真实截图，保留未验证部分。', builtin: true, retired: false }],
])

const ACCENT_PATTERN = /^#[0-9A-Fa-f]{6}$/

function copyAppearance(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return null
  const keys = Reflect.ownKeys(value)
  if (keys.length < 1 || keys.length > 2 || keys.some((key) => key !== 'accent' && key !== 'mark')) return null
  const result = {}
  if (keys.includes('accent')) {
    const descriptor = Object.getOwnPropertyDescriptor(value, 'accent')
    const accent = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
    if (typeof accent !== 'string' || accent.length !== 7 || !ACCENT_PATTERN.test(accent)) return null
    result.accent = accent
  }
  if (keys.includes('mark')) {
    const descriptor = Object.getOwnPropertyDescriptor(value, 'mark')
    const mark = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
    if (typeof mark !== 'string') return null
    const text = mark.trim()
    if (!text || text.length > 8 || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return null
    result.mark = text
  }
  return result
}

function copyConfigFields(value) {
  if (!Array.isArray(value) || !value.length) return null
  const normalized = normalizeDeclarativeSpec({ configFields: value })
  return normalized.ok ? normalized.value.configFields : null
}

function publicDef(item) {
  const appearance = copyAppearance(item.appearance)
  const configFields = copyConfigFields(item.configFields)
  return {
    id: item.id,
    group: item.group,
    addable: item.addable,
    labelKey: item.labelKey,
    menu: copyMenu(item.menu),
    executable: item.executable,
    autoRun: item.autoRun,
    executor: item.executor,
    defaults: cleanNodeData(item.defaults),
    ...(appearance ? { appearance } : {}),
    ...(configFields ? { configFields } : {}),
    ...(item.behavior ? { behavior: structuredClone(item.behavior) } : {}),
    ...(item.script ? { script: structuredClone(item.script) } : {}),
    ...(item.card ? { card: structuredClone(item.card) } : {}),
  }
}

function drop(list, id) {
  const index = list.indexOf(id)
  if (index >= 0) list.splice(index, 1)
}

function joinGroup(id, group) {
  if (group === 'text' && !TEXT_TYPES.includes(id)) TEXT_TYPES.push(id)
  if (group === 'config' && !CONFIG_TYPES.includes(id)) CONFIG_TYPES.push(id)
}

export function getNodeType(id) {
  const item = byId.get(id)
  return item ? publicDef(item) : undefined
}

export function getNodeTypeReference(id) {
  const stored = byId.get(id)
  if (!stored || stored.builtin || stored.declaration) return undefined
  const def = publicDef(stored)
  return {
    id: def.id, group: def.group,
    reference: { kind: 'installed', version: 1 },
    ...(def.labelKey ? { labelKey: def.labelKey } : {}),
    menu: { fields: [...def.menu.fields], actions: [...def.menu.actions] },
    ...(Object.keys(def.defaults || {}).length ? { defaults: def.defaults } : {}),
    ...(def.executor ? { executor: def.executor } : {}),
    autoRun: def.autoRun === true,
    ...(def.configFields ? { configFields: def.configFields } : {}),
    ...(def.appearance ? { appearance: def.appearance } : {}),
    ...(def.behavior ? { behavior: def.behavior } : {}),
    ...(def.script ? { script: def.script } : {}),
    ...(def.card ? { card: def.card } : {}),
  }
}

function sameJson(left, right, depth = 0) {
  if (left === right) return true
  if (depth > 16 || !left || !right || typeof left !== 'object' || typeof right !== 'object' || Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false
  const keys = Reflect.ownKeys(left)
  if (keys.length !== Reflect.ownKeys(right).length) return false
  return keys.every((key) => {
    const a = Object.getOwnPropertyDescriptor(left, key)
    const b = Object.getOwnPropertyDescriptor(right, key)
    return a && b && Object.hasOwn(a, 'value') && Object.hasOwn(b, 'value') && sameJson(a.value, b.value, depth + 1)
  })
}

export function readNodeTypeReference(declaration) {
  if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) return { error: 'bad-node-type' }
  const marker = Object.getOwnPropertyDescriptor(declaration, 'reference')
  if (marker && (!Object.hasOwn(marker, 'value') || !sameJson(marker.value, { kind: 'installed', version: 1 }))) return { error: 'bad-node-reference' }
  const reference = getNodeTypeReference(declaration.id)
  if (!reference) return marker ? { error: 'installed-node-type-unavailable' } : null
  if (byId.get(declaration.id)?.uninstalled) return { error: 'installed-node-type-unavailable' }
  const expected = { ...reference }
  if (!marker) delete expected.reference
  return sameJson(expected, declaration) ? { reference } : { error: 'registered-node-type' }
}

export function getDeclaredNodeRuntime(id, group, executor) {
  const runtime = declarationRuntimes.get(JSON.stringify([id, group, executor]))
  return runtime ? { ...runtime } : undefined
}

const projectExecutors = new WeakMap()

export function bindProjectExecutors(project, executors) {
  if (Array.isArray(executors)) projectExecutors.set(project, new Set(executors))
}

export function resolveNodeType(id, project) {
  if (!project) return getNodeType(id)
  if (project.nodeTypeErrors?.some((item) => item?.id === id)) return undefined
  const declaration = (project.nodeTypes || []).find((item) => item?.id === id)
  const registered = byId.get(id)
  if (!declaration) return registered && !registered.declaration && !registered.uninstalled ? publicDef(registered) : undefined
  if (BUILTINS.some((item) => item.id === id) || !ID_PATTERN.test(id) || !GROUPS.includes(declaration.group)) return undefined
  const reference = readNodeTypeReference(declaration)
  if (reference) return reference.error ? undefined : publicDef(registered)
  const parsed = normalizeDeclarativeSpec(declaration)
  if (!parsed.ok) return undefined
  const { behavior, script, card, configFields, defaultData } = parsed.value
  const executor = behavior ? 'declarative-text' : script ? 'skill-script' : declaration.executor || (declaration.group === 'text' ? 'text' : '')
  const runtime = getDeclaredNodeRuntime(id, declaration.group, executor)
  const builtinExec = executor === 'agent' || executor === 'skill-script'
  const available = builtinExec || (projectExecutors.has(project) ? projectExecutors.get(project).has(executor) : runtime?.available === true)
  const executable = Boolean(behavior || script || declaration.group === 'text' || (declaration.group === 'config' ? declaration.autoRun === true && !['text', 'agent'].includes(executor) && available : executor && available))
  return publicDef({
    id, group: declaration.group, addable: true,
    labelKey: declaration.labelKey || declaration.title || '',
    menu: declaration.menu || defaultMenu(declaration.group),
    executor, executable, autoRun: executable && declaration.autoRun === true,
    defaults: { ...(declaration.defaults || {}), ...(configFields.length ? { data: defaultData } : {}) },
    configFields, appearance: declaration.appearance, behavior, script, card,
  })
}

export function listNodeTypes(project) {
  if (!project) return NODE_TYPES.map((id) => publicDef(byId.get(id))).filter(Boolean)
  const ids = [...new Set([...NODE_TYPES.filter((id) => !byId.get(id)?.declaration), ...(project.nodeTypes || []).map((item) => item?.id)])]
  return ids.map((id) => resolveNodeType(id, project)).filter(Boolean)
}

export function registerNodeType(def, { declaration = false, runtime } = {}) {
  const id = def?.id
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('bad-node-type')
  if (!GROUPS.includes(def?.group)) throw new Error('bad-node-group')
  const menu = def.menu ? copyMenu(def.menu) : defaultMenu(def.group)
  const addable = def.addable !== false
  const labelKey = typeof def.labelKey === 'string' ? def.labelKey : ''
  const existing = byId.get(id)
  if (existing?.builtin && existing.group !== def.group) throw new Error('builtin-node-group')
  const parsed = normalizeDeclarativeSpec(def)
  if (!parsed.ok && (def.behavior !== undefined || def.script !== undefined || def.card !== undefined)) throw new Error(parsed.error)
  const executor = parsed.ok && parsed.value.behavior ? 'declarative-text' : parsed.ok && parsed.value.script ? 'skill-script' : typeof def.executor === 'string' && ID_PATTERN.test(def.executor) ? def.executor : def.group === 'text' ? 'text' : existing?.executor || ''
  const executable = typeof def.executable === 'boolean' ? def.executable : Boolean(executor)
  const defaults = def.defaults && typeof def.defaults === 'object' && !Array.isArray(def.defaults) ? cleanNodeData(def.defaults) : {}
  const appearance = copyAppearance(def.appearance)
  if (def && Object.prototype.hasOwnProperty.call(def, 'appearance') && !appearance) throw new Error('bad-appearance')
  const configFields = copyConfigFields(def.configFields)
  const stored = { id, group: def.group, addable, declaration, builtin: existing?.builtin === true, labelKey, menu, executable, autoRun: typeof def.autoRun === 'boolean' ? def.autoRun : existing?.autoRun ?? executable, executor: executable ? executor || id : '', defaults, ...(appearance ? { appearance } : {}), ...(configFields ? { configFields } : {}), ...(parsed.ok && parsed.value.behavior ? { behavior: parsed.value.behavior } : {}), ...(parsed.ok && parsed.value.script ? { script: parsed.value.script } : {}), ...(parsed.ok && parsed.value.card ? { card: parsed.value.card } : {}) }
  byId.set(id, stored)
  if (declaration && runtime) declarationRuntimes.set(JSON.stringify([id, def.group, runtime.executor]), { available: runtime.available === true, admitted: runtime.admitted === true })
  if (!NODE_TYPES.includes(id)) NODE_TYPES.push(id)
  drop(TEXT_TYPES, id)
  drop(CONFIG_TYPES, id)
  joinGroup(id, def.group)
  return publicDef(stored)
}

export function registerNodeTypeScoped(def) {
  const previous = byId.get(def?.id)
  const value = registerNodeType(def)
  const installed = byId.get(value.id)
  const scope = { previous, disposed: false }
  typeScopes.set(installed, scope)
  return () => {
    scope.disposed = true
    if (byId.get(value.id) !== installed) return
    let restored = previous
    while (restored && typeScopes.get(restored)?.disposed) restored = typeScopes.get(restored).previous
    byId.set(value.id, restored || { ...installed, addable: false, uninstalled: true })
    drop(TEXT_TYPES, value.id)
    drop(CONFIG_TYPES, value.id)
    joinGroup(value.id, byId.get(value.id).group)
  }
}

export function retireNodeType(id) {
  const item = byId.get(id)
  if (!item) return false
  item.addable = false
  return true
}

export function isTextType(type) {
  return TEXT_TYPES.includes(type)
}

export function isConfigType(type) {
  return CONFIG_TYPES.includes(type)
}

export function isVideoType(type, project) {
  if (!project && type === 'video') return true
  if (typeof type !== 'string') return false
  const item = resolveNodeType(type, project)
  return item?.group === 'media' && item?.executor === 'video'
}

export function isVideoNode(node, project) {
  return isVideoType(node?.type, project)
}

export function isImageType(type, project) {
  if (!project && type === 'image') return true
  if (typeof type !== 'string') return false
  const item = resolveNodeType(type, project)
  return item?.group === 'media' && item?.executor === 'image'
}

export function isImageNode(node, project) {
  return isImageType(node?.type, project)
}

export function agentRole(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : AGENT_ROLES.writer
}

export function getAgentRole(id, project) {
  const declaration = project?.agentRoles?.find((item) => item.id === id)
  if (declaration && !roles.get(id)?.builtin) {
    const base = roles.get(declaration.base)
    if (!base?.builtin) return undefined
    return { id, base: base.id, label: declaration.label, instructions: `${base.instructions}\n${declaration.instructions || ''}`.trim(),
      tools: [...new Set(['edit_node', ...(declaration.tools || base.tools).filter((tool) => base.tools.includes(tool))])],
      ...(Array.isArray(declaration.mcpTools) && declaration.mcpTools.length ? { mcpTools: [...new Set(declaration.mcpTools)] } : {}),
      retired: false }
  }
  const role = roles.get(id)
  return role ? { id: role.id, tools: [...role.tools], instructions: role.instructions, retired: role.retired } : undefined
}

export function listAgentRoles(project) {
  return [...new Set([...roles.keys(), ...(project?.agentRoles || []).map((item) => item.id)])].map((id) => getAgentRole(id, project)).filter(Boolean)
}

export function registerAgentRole(def) {
  if (typeof def?.id !== 'string' || !ID_PATTERN.test(def.id)) throw new Error('bad-agent-role')
  if (roles.get(def.id)?.builtin) throw new Error('builtin-agent-role')
  const tools = [...new Set(['edit_node', ...(Array.isArray(def.tools) ? def.tools.filter((tool) => ROLE_TOOLS.has(tool)) : [])])]
  roles.set(def.id, { id: def.id, tools, instructions: typeof def.instructions === 'string' ? def.instructions.slice(0, 16000) : '', builtin: false, retired: false })
  return getAgentRole(def.id)
}

export function retireAgentRole(id) {
  const role = roles.get(id)
  if (!role || role.builtin) return false
  role.retired = true
  return true
}

export function registerAgentRoleScoped(def) {
  const previous = roles.get(def?.id)
  registerAgentRole(def)
  const installed = roles.get(def.id)
  const scope = { previous, disposed: false }
  roleScopes.set(installed, scope)
  return () => {
    scope.disposed = true
    if (roles.get(def.id) !== installed) return
    let restored = previous
    while (restored && roleScopes.get(restored)?.disposed) restored = roleScopes.get(restored).previous
    roles.set(def.id, restored || { ...installed, retired: true })
  }
}

export function isExecutableType(type) {
  return byId.get(type)?.executable === true
}

export function validNodeType(type) {
  return typeof type === 'string' && ID_PATTERN.test(type)
}

export function cleanChecks(value) {
  if (!Array.isArray(value)) return []
  const checks = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!checkCommandSpec(text)) continue
    checks.push(text)
    if (checks.length >= 4) break
  }
  return checks
}
