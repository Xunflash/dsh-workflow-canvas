export const SOURCE_LIMIT = 256 * 1024
export const PARSER_LIMIT = 4 * 1024 * 1024
export const ID = /^[A-Za-z0-9_-]{1,80}$/
export const DECLARED_ID = /^[a-z][a-z0-9-]{0,30}$/
export const PACK_ID = /^[a-z][a-z0-9_-]{0,60}$/
export const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/
export const ROLES = new Set(['source', 'feedback', 'skill', 'target'])
export const BASES = new Set(['writer', 'planner', 'reviewer', 'runner', 'developer'])
export const BUILTIN_TYPES = new Set(['record', 'agent', 'lead', 'team', 'skill', 'folder'])
export const THINKING = new Set(['', 'low', 'medium', 'high', 'xhigh', 'max'])
export const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
export const MAX_STEPS = 4000
export const MAX_LIST = 200
export const MAX_STRING = 100000
export const MAX_NODES = 2000
export const MAX_EDGES = 12000
export const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/
export const FIELD_KINDS = new Set(['string', 'number', 'boolean', 'enum', 'object', 'list'])
export const CARD_LAYOUTS = new Set(['stack', 'grid', 'conversation'])
export const CARD_DISPLAYS = ['text', 'badge', 'list', 'media', 'image', 'mindmap', 'code', 'progress', 'table', 'kv', 'markdown']
export const CARD_ROOTS = ['body', 'prompt', 'title', 'data', 'output', 'media', 'images']
export const COLLAB_AGENTS = new Set(['agent', 'writer', 'planner', 'developer', 'runner', 'reviewer'])
export const CONTEXT_FLAGS = ['includeTarget', 'includeSkills', 'includeTeam']
export const TYPE_KEYS = ['group', 'title', 'labelKey', 'menu', 'defaults', 'executor', 'script', 'autoRun', 'admitted', 'configFields', 'appearance', 'skills', 'behavior', 'card', 'reference']
export const SCHEMA_KEYS = new Set(['configFields', 'card', 'behavior', 'menu', 'appearance'])
export const FIELD_KEYS = new Set(['body', 'prompt', 'frozen', 'folderId', 'data', 'context', 'checks', 'dispatch', 'role', 'report', 'subscribe', 'cards', 'provider', 'model', 'thinking', 'templateId', 'useUpstream', 'collapsed', 'when', 'until'])
export const ARTIFACTS = new Map([
  ['input_node', ''],
  ['input_record', 'record'],
  ['record', 'record'],
  ['artifact', ''],
  ['agent_node', 'agent'],
  ['team', 'team'],
  ['skill', 'skill'],
  ['folder', 'folder'],
])
export const AGENTS = new Map([
  ['agent', 'writer'],
  ['writer', 'writer'],
  ['planner', 'planner'],
  ['developer', 'developer'],
  ['runner', 'runner'],
  ['reviewer', 'reviewer'],
  ['split_writer', 'writer'],
])
export const WRAPPERS = new Map([
  ['source', 'source'],
  ['feedback', 'feedback'],
])
export const CALLS = new Set([
  ...ARTIFACTS.keys(),
  ...AGENTS.keys(),
  ...WRAPPERS.keys(),
  'canvas', 'node_type', 'edge_type', 'agent_role', 'parallel', 'typed', 'edge', 'link', 'connect', 'collaborate',
  'range', 'len', 'str', 'int', 'bool', 'abs', 'min', 'max', 'round', 'list', 'tuple',
])
export const RESERVED_NAMES = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  ...CALLS,
  'field', 'card', 'view', 'team_group',
])
export const REJECTED = new Map([
  ['While', 'while loops are not allowed; unroll a bounded for loop or use with loop(...)'],
  ['AsyncFor', 'async for is not allowed'],
  ['AsyncWith', 'async with is not allowed'],
  ['Try', 'try/except is not allowed'],
  ['TryStar', 'try/except is not allowed'],
  ['ClassDef', 'class definitions are not allowed'],
  ['FunctionDef', 'function definitions are not allowed'],
  ['AsyncFunctionDef', 'function definitions are not allowed'],
  ['Lambda', 'lambda is not allowed'],
  ['Delete', 'delete is not allowed'],
  ['Global', 'global is not allowed'],
  ['Nonlocal', 'nonlocal is not allowed'],
  ['Raise', 'raise is not allowed'],
  ['Assert', 'assert is not allowed'],
  ['Await', 'await is not allowed'],
  ['Yield', 'yield is not allowed'],
  ['YieldFrom', 'yield is not allowed'],
  ['Match', 'match is not allowed'],
  ['Return', 'return is not allowed'],
  ['Break', 'break is not allowed'],
  ['Continue', 'continue is not allowed'],
  ['ListComp', 'comprehensions are not allowed'],
  ['SetComp', 'comprehensions are not allowed'],
  ['DictComp', 'comprehensions are not allowed'],
  ['GeneratorExp', 'comprehensions are not allowed'],
  ['NamedExpr', 'assignment expressions are not allowed'],
  ['Set', 'sets are not allowed'],
])

export const PYTHON_DSL_GUIDE = [
  'Theater Python DSL compiles statically to theater-orchestration v1 via compile_python / compilePythonToOrchestration (zero execution).',
  'with canvas(title, packs=, model=, provider=, thinking=(low|medium|high|xhigh|max), skills=, auto_run=): sets title, imports installed skill packs (e.g. packs=["coding-workflow"]), sets inherited route, and skillAssignments dict.',
  'Declarations return their string ID: t = node_type(id, group=, title=, fields=, card=, accent=, mark=, defaults=, executor=, script=, auto_run=); e = edge_type(id, role=, title=, accent=, pattern=); r = agent_role(id, base=, title=, tools=, mcp_tools=, instructions=).',
  'NEVER call a declared node_type ID as a function! Instantiate custom types with artifact("Title", id="...", type=t, ...) or input_node("Title", id="...", type=t, frozen=True, ...). First positional argument of every node/agent call is ALWAYS title; id= is a keyword.',
  'Built-in kernel constructors: artifact, input_node, record, team, skill, folder, agent_node. with folder("Name", id=...): sets folderId.',
  'Agent constructors: agent, writer, planner, developer, runner, reviewer, split_writer create an agent, its target artifact(s), and target edges, returning the target ref (or a list when outputs=[...] is passed).',
  'inputs=[...] takes node variables (not raw strings) or wrappers: source(ref), feedback(ref_or_later_id), edge(ref, role=, type=), typed(ref, edge_type_id). Core edge roles are source, feedback, skill, target.',
  'Agent kwargs: id, title, role, dispatch, inputs, output, outputs, prompt, body, skills, team, teams, checks, context, provider, model, thinking, report, priority, loop_limit, data, frozen, folder_id, session, lane, when, until, include_target, include_skills, include_team, max_chars, max_source_chars, sequential.',
  'Builders: field.string/number/boolean/enum/object/list, card.stack/grid/conversation, view.text, view.badge, view.list, view.media, view.image, view.mindmap, view.code, view.progress, view.table, view.kv, view.markdown (path: "data.score" or ["data", "score"]; roots: body/prompt/title/data/output/media/images). Top-level config field keys cannot use reserved kernel node keys (id, type, title, body, prompt, status, error, role, context, checks, frozen, data, output, model, provider, thinking, count); nested field.object keys are unrestricted.',
  'Multi-agent helpers: with team_group(title, id=, inputs=, folder=True) as crew: wires one team + shared inputs to all agents inside; collaborate(target=, inputs=, agents=[...], team=, loop_limit=) wires >=2 agents to one shared target with descending priorities and auto include_target on agents 2..M; sequential=True numbers outputs from priority 20 downward.',
  'Control flow: parallel(...), bounded for loops (<=50 items/loop, <=4000 nested steps), with loop(max_rounds=): (required for feedback(...)), with review_loop(max_rounds=, workers=, reviews=, record=, require_acceptance=):, and link(src, dst, role=, type=, priority=, loop_limit=).',
].join('\n')

export function problem(line, col, detail) {
  const error = new Error(detail)
  error.pythonDsl = true
  error.line = line || 1
  error.col = col || 0
  return error
}

export function rejected(kind, line, col) {
  if (!REJECTED.has(kind)) return null
  return problem(line, col, REJECTED.get(kind))
}

export function camelKey(key) {
  return String(key).replace(/_([a-zA-Z0-9])/g, (_, char) => char.toUpperCase())
}

export function isPlain(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function plainClone(value, line, col) {
  if (Array.isArray(value)) return value.map((item) => plainClone(item, line, col))
  if (!isPlain(value)) return value
  const copy = {}
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw problem(line, col, `Unsafe key ${JSON.stringify(key)}.`)
    copy[key] = plainClone(item, line, col)
  }
  return copy
}

export function camelDeep(value, line, col) {
  if (Array.isArray(value)) return value.map((item) => camelDeep(item, line, col))
  if (!isPlain(value)) return plainClone(value, line, col)
  const copy = {}
  for (const [key, item] of Object.entries(value)) {
    const name = camelKey(key)
    if (FORBIDDEN_KEYS.has(name)) throw problem(line, col, `Unsafe key ${JSON.stringify(name)}.`)
    copy[name] = camelDeep(item, line, col)
  }
  return copy
}

export function slug(text, fallback) {
  const cleaned = String(text || '').trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return (cleaned || fallback || 'node').slice(0, 70)
}

export function validSkillSelector(value) {
  return typeof value === 'string' && (/^[a-z][a-z0-9-]{0,30}$/.test(value)
    || /^group:(text|config|media|agent|system)$/.test(value)
    || /^role:[a-z][a-z0-9-]{0,30}$/.test(value)
    || /^team:[A-Za-z0-9_-]{1,80}$/.test(value))
}
