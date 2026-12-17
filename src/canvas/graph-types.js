const ID = /^[a-z][a-z0-9-]{0,30}$/
const ROLES = ['source', 'feedback', 'skill', 'target']
const BASES = ['writer', 'planner', 'reviewer', 'runner', 'developer']
const MCP_TOOL_ID = /^[a-zA-Z0-9_.:-]{1,120}$/
export const FORBIDDEN_MCP_TOOLS = new Set([
  'theater_canvas', 'bash', 'shell', 'exec', 'run_command', 'write', 'edit', 'write_file',
  'spawn_teammate', 'send_message', 'wait_agent', 'interrupt_agent', 'list_agents',
  'team_task_create', 'team_task_get', 'team_task_list', 'team_task_update',
])

function record(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
    && Reflect.ownKeys(value).every((key) => keys.includes(key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'))
}

export function validateGraphTypes(project, roleFor) {
  for (const key of ['edgeTypes', 'agentRoles']) {
    const list = project?.[key]
    if (list === undefined) continue
    if (!Array.isArray(list)) return { ok: false, error: `bad-${key}`, detail: `${key} must be an array.` }
    if (list.length > 40) return { ok: false, error: `bad-${key}`, detail: `${key} exceeds the limit of 40.` }
    const ids = new Set()
    for (let index = 0; index < list.length; index += 1) {
      const item = list[index]
      const edge = key === 'edgeTypes'
      const keys = edge ? ['id', 'label', 'role', 'accent', 'pattern'] : ['id', 'label', 'base', 'instructions', 'tools', 'mcpTools']
      const id = item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string' ? item.id : ''
      const where = `${key}[${index}]${id ? ` "${id}"` : ''}`
      if (!record(item, keys)) return { ok: false, error: `bad-${key}`, detail: `${where} must be a plain object with only ${keys.join(', ')}.` }
      if (typeof item.id !== 'string' || !ID.test(item.id)) return { ok: false, error: `bad-${key}`, detail: `${where} needs an id of a lowercase letter followed by up to 30 letters, digits, or hyphens.` }
      if (ids.has(item.id)) return { ok: false, error: `bad-${key}`, detail: `${where} duplicates id "${item.id}".` }
      if (typeof item.label !== 'string' || !item.label.trim() || item.label.length > 80 || /[\u0000-\u001f]/.test(item.label)) return { ok: false, error: `bad-${key}`, detail: `${where} needs a visible label of at most 80 characters.` }
      ids.add(item.id)
      if (edge) {
        if (ROLES.includes(item.id)) return { ok: false, error: 'bad-edgeTypes', detail: `${where} uses reserved role id "${item.id}".` }
        if (!ROLES.includes(item.role)) return { ok: false, error: 'bad-edgeTypes', detail: `${where} role must be one of ${ROLES.join(', ')}.` }
        if (item.accent !== undefined && !/^#[a-fA-F0-9]{6}$/.test(item.accent)) return { ok: false, error: 'bad-edgeTypes', detail: `${where} accent must be a #RRGGBB hex color.` }
        if (item.pattern !== undefined && !['solid', 'dashed', 'dotted'].includes(item.pattern)) return { ok: false, error: 'bad-edgeTypes', detail: `${where} pattern must be solid, dashed, or dotted.` }
      } else {
        if (BASES.includes(item.id)) return { ok: false, error: 'bad-agentRoles', detail: `${where} uses reserved base role id "${item.id}".` }
        if (!BASES.includes(item.base)) return { ok: false, error: 'bad-agentRoles', detail: `${where} base must be one of ${BASES.join(', ')}.` }
        if (typeof item.instructions !== 'string' || item.instructions.length > 8000) return { ok: false, error: 'bad-agentRoles', detail: `${where} instructions must be text of at most 8000 characters.` }
        if (item.tools !== undefined && (!Array.isArray(item.tools) || item.tools.some((tool) => !roleFor(item.base)?.tools.includes(tool)))) {
          const allowed = roleFor(item.base)?.tools || []
          const rejected = Array.isArray(item.tools) ? item.tools.find((tool) => !allowed.includes(tool)) : undefined
          return { ok: false, error: 'bad-agentRoles', detail: `${where} tool ${JSON.stringify(rejected ?? item.tools)} is not allowed by base role "${item.base}".` }
        }
        if (item.mcpTools !== undefined) {
          if (!Array.isArray(item.mcpTools) || item.mcpTools.length > 16 || item.mcpTools.some((name) => typeof name !== 'string' || !MCP_TOOL_ID.test(name) || FORBIDDEN_MCP_TOOLS.has(name))) {
            return { ok: false, error: 'bad-agentRoles', detail: `${where} mcpTools must be up to 16 safe host MCP tool names.` }
          }
        }
      }
    }
  }
  for (const edge of Array.isArray(project?.edges) ? project.edges : []) {
    if (!edge?.type) continue
    const definition = project.edgeTypes?.find((item) => item.id === edge.type)
    const label = edge.id || `${edge.from || '?'} -> ${edge.to || '?'}`
    if (!definition) return { ok: false, error: 'edge-type-mismatch', detail: `Edge "${label}" type "${edge.type}" is not declared.` }
    if (edge.role && definition.role !== edge.role) return { ok: false, error: 'edge-type-mismatch', detail: `Edge "${label}" type "${edge.type}" has role "${definition.role}", not "${edge.role}".` }
  }
  return { ok: true }
}

export function edgeRole(edge, project) {
  return project?.edgeTypes?.find((item) => item.id === edge.type)?.role || edge.role
}
