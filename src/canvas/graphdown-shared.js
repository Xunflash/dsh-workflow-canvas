export const SOURCE_LIMIT = 256 * 1024

export const MAX_STEPS = 4000

export const MAX_FOR_ITEMS = 50

export const MAX_NODES = 2000

export const MAX_EDGES = 12000

export const MAX_STRING = 100000

export const MAX_DIAGNOSTICS = 16

export const ID = /^(?=.{1,80}$)(?:[A-Za-z_][A-Za-z0-9_-]*|[0-9][A-Za-z0-9_-]*[A-Za-z][A-Za-z0-9_-]*)$/

export const TYPE_ID = /^[a-z][a-z0-9-]{0,30}$/

export const PACK_ID = /^[a-z][a-z0-9_-]{0,60}$/

export const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor'])

export const THINKING = new Set(['', 'low', 'medium', 'high', 'xhigh', 'max'])

export const ARTIFACTS = new Set(['record', 'team', 'skill', 'folder'])

export const AGENT_KINDS = new Set(['writer', 'planner', 'reviewer', 'runner', 'developer'])

export const EDGE_ROLES = new Set(['source', 'feedback', 'skill', 'target'])

export const BASES = new Set(['writer', 'planner', 'reviewer', 'runner', 'developer'])

export const GROUPS = new Set(['text', 'config', 'media', 'agent'])

export const LAYOUTS = new Set(['stack', 'grid', 'conversation'])

export const DISPLAYS = new Set(['text', 'badge', 'list', 'media', 'image', 'mindmap', 'code', 'progress', 'table', 'kv', 'markdown'])

export const CARD_ROOTS = new Set(['body', 'prompt', 'title', 'data', 'output', 'media', 'images'])

export const FLAGS = new Set(['frozen', 'collapsed', 'reuse', 'fresh', 'seq', 'sequential', 'split', 'include_target', 'no_skills', 'no_team', 'no_upstream', 'prompt', 'data', 'body', 'json', 'folder', 'light'])

export const RESERVED_HINT = 'Choose another key (e.g. stage, state, verdict, phase) or nest it inside an object.'

export const GRAPHDOWN_GUIDE = [
  'Graphdown compiles statically to theater-orchestration v1 (compile_graphdown / compileGraphdownToOrchestration). Nothing in the document is executed.',
  'Frontmatter between --- lines: canvas or title, packs (list of installed skill-pack ids such as [coding-workflow] or [media-studio]), provider, model, thinking (low|medium|high|xhigh|max), light_provider, light_model, light_thinking (route defaults for agents flagged light), loop: 1..99, auto_run: true|false, skills as a selector mapping (never a list), and review_loop (max_rounds, workers, reviews, record, require_acceptance). loop and review_loop are exclusive. Route fields are inherited by agents that omit them.',
  '## types: - id [group, #RRGGBB, MARK] "Title" (layout: stack|grid|conversation, auto_run, executor, script, skills, defaults). Kernel built-in nodes are minimal (record, agent, team, skill, folder); declare domain node types inline or import them via frontmatter packs. Type, edge, and role ids must be lowercase kebab-case (a-z, 0-9, -, no underscores). Fields: key: string(120) | number(0..100) | boolean | enum(a, b) (1–12 values; use string(40) for larger vocabularies) | list(string(80), max=32) | object(child: string). Dotted keys become one object. -> display "Label" adds a card view (at most 8 views per card; leave extra fields data-only or bind parent object via data.<group> -> kv). Pure views: output.checks -> table "Checks". Displays: text, badge, list, media, image, mindmap, code, progress, table, kv, markdown. Forbidden field keys: __proto__, prototype, constructor. Top-level config keys cannot reuse reserved kernel node fields (id, type, title, body, prompt, status, error, role, context, checks, frozen, data, output, model, provider, thinking, count). Put the initial/unwritten state first in enum(...) because unrun cards default to the first enum value.',
  '## edges: - id: role [#RRGGBB, solid|dashed|dotted] "Label" (roles: source, feedback, skill, target). ## roles: - id < writer|planner|reviewer|runner|developer [tool, tool] (mcp=[host_tool]) "Label": plus indented instructions. Base role tool ceilings: writer=[edit_node], planner=[edit_node, team_post, glob, read_file, read_image], reviewer=[edit_node, git_read, glob, read_file, read_image, run_skill_script], runner=[edit_node, run_check, run_skill_script, glob, read_file, read_image], developer=[edit_node, glob, read_file, read_image, write_file, run_check, run_skill_script] (run_skill_script activates automatically when attached skills include scripts/; agents inside @team get team_post automatically).',
  '## graph statements chain left to right. Nodes: id:kind "Title" (frozen, collapsed, reuse, fresh, light, seq, split, include_target, no_skills, no_team, no_upstream, lane="name", when="node.data.flag == \'yes\'", until="qa.data.verdict == \'PASS\'", provider=, model=, thinking=, file=, skills=[], checks=["auto:node-test", ...], context=). Arrows: ->, --role-or-edge-->, -.feedback.-> or -.-> (requires loop), =>, => [t1, t2], =>(priority=15, loop_limit=2), and (a + b) => target. Blocks: @team id "Title" [inputs: a, b, folder] {}, @folder id "Title" (collapsed, when="...", lane="...", light) {} (folders propagate when, lane, and light to inner agents), and @for name in [a, b] {} / @for n in 1..4 {} (at most 50 items and 4000 steps).',
  '## @node "Title" [checks: one; two | skills: a, b] (prompt|data|frozen) stores Markdown, a prompt, or JSON data. Ordinary ## headings inside the block stay in the body. ## @prefix_{var} and ## @prefix_* fill nodes created by @for; an exact ## @id overrides the pattern. Refine an imported node with patch_nodes instead of resending the graph.',
].join('\n')

export function problem(line, col, detail) {
  const error = new Error(detail)
  error.graphdown = true
  error.line = line || 1
  error.col = col || 0
  return error
}

export function suggestKebab(value) {
  const cleaned = String(value || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-')
  if (!cleaned) return 'custom-id'
  return (/^[a-z]/.test(cleaned) ? cleaned : `x-${cleaned}`).slice(0, 31).replace(/-+$/, '') || 'custom-id'
}

export function suggestCamel(value) {
  const parts = String(value || '').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'customField'
  const joined = parts.map((part, index) => index === 0 ? part.toLowerCase() : part[0].toUpperCase() + part.slice(1).toLowerCase()).join('')
  return (/^[A-Za-z]/.test(joined) ? joined : `x${joined}`).slice(0, 40)
}

export function recordDiagnostic(state, error) {
  if (!error?.graphdown) throw error
  if (state.diagnostics.length < MAX_DIAGNOSTICS) {
    state.diagnostics.push({ line: error.line || 1, col: error.col || 0, detail: error.message })
  }
}

export function mentions(detail, id) {
  if (!id || !detail) return false
  const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?:$|[^A-Za-z0-9_-])`).test(String(detail))
}

export function titleCase(value) {
  const parts = String(value || '').replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/\s+/).filter(Boolean)
  if (!parts.length) return 'Node'
  return parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')
}

export function isPlain(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function yamlString(value) {
  const text = String(value ?? '')
  if (!text || /[:#\n\r[\],{}]/.test(text) || /^\s|\s$/.test(text) || /^(?:true|false|null|~|-?\d+(?:\.\d+)?)$/.test(text)) return JSON.stringify(text)
  return text
}

export function inlineList(values) {
  return `[${(values || []).map((item) => yamlString(item)).join(', ')}]`
}

export function fenceMarker(text) {
  const match = /^(```+|~~~+)/.exec(text)
  return match ? match[1] : ''
}

export function fenceCloses(text, marker) {
  const match = new RegExp(`^(${marker[0] === '`' ? '`+' : '~+'})\\s*$`).exec(text)
  return Boolean(match && match[1].length >= marker.length)
}
