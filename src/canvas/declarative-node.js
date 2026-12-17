import { createHash } from 'node:crypto'
import { artifactSlots, subscribedBody } from '../workflow/round-feedback.js'

export const STRUCTURAL_CONFIG_KEYS = new Set(['id', 'type', 'title', 'body', 'prompt', 'status', 'error', 'role', 'context', 'checks', 'frozen', 'paused', 'data', 'media', 'output', 'folderId', 'dispatch', 'inputHash', 'attempts', 'cards', 'slots', 'subscribe', 'review', 'channel', 'runs', 'x', 'y', 'provider', 'model', 'report', 'collapsed', 'templateId', 'folder', 'thinking'])

const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor'])
const MAX_BYTES = 65536
const KINDS = new Set(['string', 'number', 'boolean', 'enum', 'object', 'list'])

function reject(error, detail) {
  throw Object.assign(new Error(detail), { code: error })
}

function own(value, key, error = 'bad-config') {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) return undefined
  if (!Object.hasOwn(descriptor, 'value')) reject(error, `Accessor is not JSON: ${key}`)
  return descriptor.value
}

function record(value, error) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) reject(error, 'Expected a plain JSON object')
  return value
}

function keys(value, allowed, error, hint = '') {
  const where = hint ? `${hint}: ` : ''
  record(value, error)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || !allowed.includes(key)) reject(error, `${where}Unsupported field: ${String(key)}`)
    own(value, key, error)
  }
}

function json(value, error, depth = 0, budget = { items: 0 }) {
  if (depth > 8 || ++budget.items > 2000) reject(error, 'JSON exceeds depth or item limit')
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'string') return boundedText(value, MAX_BYTES, error)
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) reject(error, 'Expected a dense JSON array')
    return Array.from({ length: value.length }, (_, index) => json(own(value, String(index), error), error, depth + 1, budget))
  }
  record(value, error)
  const result = {}
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || FORBIDDEN.has(key)) reject(error, 'Unsafe JSON key')
    result[key] = json(own(value, key, error), error, depth + 1, budget)
  }
  return result
}

function boundedText(value, maximum, error) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > maximum) reject(error, `Expected text within ${maximum} UTF-8 bytes`)
  return value
}

function fieldSchema(input, depth, budget, item = false) {
  keys(input, item ? ['kind', 'values', 'fields', 'items', 'maxItems', 'maxLength', 'min', 'max'] : ['key', 'label', 'kind', 'values', 'fields', 'items', 'maxItems', 'maxLength', 'min', 'max'], 'bad-config')
  const key = input.key
  if (!item && depth === 0 && typeof key === 'string' && STRUCTURAL_CONFIG_KEYS.has(key)) reject('bad-config', `Config field key "${key}" is reserved by built-in node structure; choose another key.`)
  if (!item && (typeof key !== 'string' || !KEY.test(key) || FORBIDDEN.has(key))) reject('bad-config', `Invalid config field key "${typeof key === 'string' ? key : typeof key}".`)
  const identity = item ? String(input.kind) : key
  if (depth > 2 || ++budget.fields > 80 || !KINDS.has(input.kind)) reject('bad-config', `Config schema for "${identity}" exceeds its bounds or uses an unknown kind.`)
  const result = item ? { kind: input.kind } : { key, label: fieldLabel(input.label, key), kind: input.kind }
  const allowed = { string: ['maxLength'], number: ['min', 'max'], boolean: [], enum: ['values'], object: ['fields'], list: ['items', 'maxItems'] }[input.kind]
  const unexpected = Object.keys(input).find((name) => !['key', 'label', 'kind', ...allowed].includes(name))
  if (unexpected) reject('bad-config', `Constraint "${unexpected}" is not supported for ${input.kind} field "${result.key || input.kind}".`)
  if (input.kind === 'enum') {
    if (!Array.isArray(input.values) || input.values.length < 1 || input.values.length > 12) reject('bad-config', `Enum field "${result.key || input.kind}" needs 1–12 values.`)
    result.values = input.values.map((value) => {
      if (typeof value !== 'string' || !value.trim() || value.length > 40 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) reject('bad-config', `Invalid enum value ${JSON.stringify(value)} for field "${result.key || input.kind}".`)
      return value.trim()
    })
    if (new Set(result.values).size !== result.values.length) {
      const duplicate = result.values.find((value, index) => result.values.indexOf(value) !== index)
      reject('bad-config', `Duplicate enum value "${duplicate}" for field "${result.key || input.kind}".`)
    }
  }
  if (input.kind === 'object') result.fields = fieldList(input.fields, depth + 1, budget)
  if (input.kind === 'list') {
    result.items = fieldSchema(input.items, depth + 1, budget, true)
    result.maxItems = input.maxItems ?? 32
    if (!Number.isInteger(result.maxItems) || result.maxItems < 1 || result.maxItems > 128) reject('bad-config', `List field "${result.key || input.kind}" maxItems must be 1–128.`)
  }
  if (Object.hasOwn(input, 'maxLength')) {
    if (!Number.isInteger(input.maxLength) || input.maxLength < 1 || input.maxLength > MAX_BYTES) reject('bad-config', `Invalid maxLength for field "${result.key || input.kind}".`)
    result.maxLength = input.maxLength
  }
  for (const key of ['min', 'max']) {
    if (!Object.hasOwn(input, key)) continue
    if (typeof input[key] !== 'number' || !Number.isFinite(input[key])) reject('bad-config', `Invalid numeric ${key} for field "${result.key || input.kind}".`)
    result[key] = input[key]
  }
  if (result.min !== undefined && result.max !== undefined && result.min > result.max) reject('bad-config', `Minimum exceeds maximum for field "${result.key || input.kind}".`)
  return result
}

function fieldLabel(value, key) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f]/.test(value)) reject('bad-config', `Invalid label for config field "${key}".`)
  return value.trim()
}

function fieldList(input, depth = 0, budget = { fields: 0 }) {
  if (!Array.isArray(input) || input.length > 40) reject('bad-config', 'Expected at most 40 config fields')
  const fields = input.map((field) => fieldSchema(field, depth, budget))
  if (new Set(fields.map((field) => field.key)).size !== fields.length) {
    const duplicate = fields.map((field) => field.key).find((key, index, names) => names.indexOf(key) !== index)
    reject('bad-config', `Duplicate field key "${duplicate}".`)
  }
  return fields
}

function emptyValue(field) {
  if (field.kind === 'object') return {}
  if (field.kind === 'list') return []
  if (field.kind === 'enum') return field.values[0]
  if (field.kind === 'boolean') return false
  if (field.kind === 'number') return Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, 0))
  return ''
}

function validateValue(field, value, defaults, applyDefaults, fieldPath = '') {
  const label = fieldPath || field.key || field.kind
  if (field.kind === 'object') return validateFields(field.fields, record(value, 'bad-config'), defaults || {}, applyDefaults, label)
  if (field.kind === 'list') {
    if (!Array.isArray(value) || value.length > field.maxItems) reject('bad-config', `List value for "${label}" exceeds maxItems ${field.maxItems} or is not an array.`)
    return value.map((item, index) => validateValue(field.items, item, undefined, applyDefaults, `${label}[${index}]`))
  }
  if (field.kind === 'enum') {
    if (!field.values.includes(value)) reject('bad-config', `Invalid enum value for ${label}: ${JSON.stringify(value)} (allowed: ${field.values.join(', ')}).`)
    return value
  }
  if (typeof value !== field.kind) reject('bad-config', `Invalid ${field.kind} value for ${label}.`)
  if (field.kind === 'number' && (!Number.isFinite(value) || value < (field.min ?? -Infinity) || value > (field.max ?? Infinity))) {
    reject('bad-config', `Invalid number value for ${label}: ${value} is outside [${field.min ?? '-Infinity'}, ${field.max ?? 'Infinity'}].`)
  }
  if (field.kind === 'string' && field.maxLength !== undefined && value.length > field.maxLength) {
    reject('bad-config', `Invalid string value for ${label}: length ${value.length} exceeds maxLength ${field.maxLength}.`)
  }
  return value
}

function validateFields(fields, data, defaults, applyDefaults, parentPath = '') {
  const result = { ...data }
  for (const field of fields) {
    const fieldPath = parentPath ? `${parentPath}.${field.key}` : field.key
    if (!Object.hasOwn(result, field.key)) {
      if (!applyDefaults) continue
      result[field.key] = Object.hasOwn(defaults, field.key) ? json(defaults[field.key], 'bad-config') : emptyValue(field)
    }
    result[field.key] = validateValue(field, result[field.key], defaults[field.key], applyDefaults, fieldPath)
  }
  return result
}

function path(value, roots, error, hint = '') {
  const rendered = Array.isArray(value) ? value.map((part) => String(part)).join('.') : JSON.stringify(value)
  const where = hint ? ` for ${hint}` : ''
  if (!Array.isArray(value) || value.length < 1 || value.length > 5 || !roots.includes(value[0]) || value.some((part) => typeof part !== 'string' || !KEY.test(part) || FORBIDDEN.has(part))) reject(error, `Invalid declared data path${where}: ${rendered}.`)
  return [...value]
}

function reference(value, hint = '') {
  const where = hint ? ` for ${hint}` : ''
  if (value === 'result') return value
  if (typeof value !== 'string') reject('bad-behavior', `Invalid output reference${where}.`)
  path(value.split('.'), ['data'], 'bad-behavior', hint || 'output reference')
  if (value === 'data') reject('bad-behavior', `Output mappings need a data field${where}.`)
  return value
}

function behaviorSpec(input, declaration) {
  keys(input, ['version', 'kind', 'input', 'steps', 'template', 'outputs'], 'bad-behavior')
  if (input.version !== 1 || input.kind !== 'text-transform' || own(declaration, 'group', 'bad-behavior') !== 'text') reject('bad-behavior', 'Supported behavior is text-transform version 1 on text nodes')
  const executor = own(declaration, 'executor', 'bad-behavior')
  if (executor !== undefined && executor !== '' && executor !== 'declarative-text') reject('bad-behavior', 'Behavior cannot name another executor')
  keys(input.input, ['from', 'path', 'join'], 'bad-behavior')
  if (input.input.from !== 'sources') reject('bad-behavior', 'Behavior reads direct source edges only')
  const source = { from: 'sources', path: path(input.input.path, ['body', 'prompt', 'data', 'output'], 'bad-behavior', 'behavior input'), join: boundedText(input.input.join ?? '\n', 256, 'bad-behavior') }
  const steps = input.steps ?? []
  if (!Array.isArray(steps) || steps.length > 8) reject('bad-behavior', 'At most eight text steps are allowed')
  const operations = steps.map((step, index) => {
    const hint = `behavior step ${index}`
    keys(step, step?.op === 'trim' ? ['op'] : ['op', 'find', 'with', 'all'], 'bad-behavior', hint)
    if (step.op === 'trim') return { op: 'trim' }
    if (step.op !== 'replace' || typeof step.find !== 'string' || !step.find || step.all !== undefined && typeof step.all !== 'boolean') reject('bad-behavior', `Invalid literal replacement at ${hint}.`)
    return { op: 'replace', find: boundedText(step.find, 4096, 'bad-behavior'), with: boundedText(step.with, 4096, 'bad-behavior'), all: step.all !== false }
  })
  const template = boundedText(input.template ?? '{{text}}', 8192, 'bad-behavior')
  const tokens = [...template.matchAll(/\{\{([^{}]+)\}\}/g)]
  if (tokens.length > 128 || /\{\{|\}\}/.test(template.replace(/\{\{[^{}]+\}\}/g, ''))) reject('bad-behavior', 'Invalid template delimiters or too many substitutions')
  for (const [, name] of tokens) if (name !== 'text') reference(name, `template {{${name}}}`)
  if (tokens.some(([, name]) => name === 'result')) reject('bad-behavior', 'Template cannot read its own result')
  keys(input.outputs, ['body', 'output'], 'bad-behavior')
  if (input.outputs.body !== 'result') reject('bad-behavior', 'body must map to result')
  const output = input.outputs.output ?? {}
  record(output, 'bad-behavior')
  if (Object.keys(output).length > 16) reject('bad-behavior', 'At most sixteen output fields are allowed')
  const mappings = {}
  for (const key of Object.keys(output)) {
    if (!KEY.test(key) || FORBIDDEN.has(key)) reject('bad-behavior', `Invalid output key "${key}".`)
    mappings[key] = reference(output[key], `output ${key}`)
  }
  return { version: 1, kind: 'text-transform', input: source, steps: operations, template, outputs: { body: 'result', output: mappings } }
}

function scriptSpec(input, declaration) {
  keys(input, ['skill', 'name', 'args', 'timeoutSec'], 'bad-script')
  const skill = typeof input.skill === 'string' ? input.skill.trim() : ''
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!/^[a-z][a-z0-9_-]{0,60}$/.test(skill)) reject('bad-script', `Invalid skill pack name "${skill}".`)
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(name)) reject('bad-script', `Invalid script filename "${name}".`)
  const executor = own(declaration, 'executor', 'bad-script')
  if (executor !== undefined && executor !== '' && executor !== 'skill-script') reject('bad-script', 'Script spec requires executor "skill-script"')
  const args = input.args === undefined ? [] : input.args
  if (!Array.isArray(args) || args.length > 24 || args.some((item) => typeof item !== 'string' || item.length > 512 || /[\0\r\n]/.test(item) || item.includes('..'))) {
    reject('bad-script', 'Script args must be an array of at most 24 safe strings.')
  }
  let timeoutSec = 90
  if (Object.hasOwn(input, 'timeoutSec')) {
    if (!Number.isInteger(input.timeoutSec) || input.timeoutSec < 5 || input.timeoutSec > 1800) reject('bad-script', 'Script timeoutSec must be an integer between 5 and 1800.')
    timeoutSec = input.timeoutSec
  }
  return { skill, name, args: [...args], timeoutSec }
}

function cardSpec(input) {
  keys(input, ['version', 'layout', 'fields'], 'bad-card')
  if (input.version !== 1 || !['stack', 'grid', 'conversation'].includes(input.layout) || !Array.isArray(input.fields) || input.fields.length < (input.layout === 'conversation' ? 0 : 1) || input.fields.length > 8) reject('bad-card', `Invalid card version, layout "${String(input.layout)}", or field count ${Array.isArray(input.fields) ? input.fields.length : 'none'}.`)
  const fields = input.fields.map((field, index) => {
    const hint = `card field ${index}${typeof field?.label === 'string' && field.label.trim() ? ` "${field.label.trim()}"` : ''}`
    keys(field, ['label', 'path', 'display'], 'bad-card', hint)
    if (typeof field.label !== 'string' || !field.label.trim() || field.label.length > 80 || /[\u0000-\u001f]/.test(field.label) || !['text', 'badge', 'list', 'media', 'image', 'mindmap', 'code', 'table', 'progress', 'markdown', 'kv'].includes(field.display)) reject('bad-card', `Invalid ${hint}.`)
    return { label: field.label.trim(), path: path(field.path, ['body', 'prompt', 'title', 'data', 'output', 'media', 'images'], 'bad-card', hint), display: field.display }
  })
  return { version: 1, layout: input.layout, fields }
}

function failure(error) {
  return { ok: false, error: error.code || 'bad-config', detail: String(error.message || error) }
}

export function normalizeDeclarativeSpec(declaration) {
  try {
    record(declaration, 'bad-node-type')
    const rawFields = own(declaration, 'configFields')
    const configFields = rawFields === undefined ? [] : fieldList(json(rawFields, 'bad-config'))
    const defaults = own(declaration, 'defaults', 'bad-defaults')
    const rawData = defaults == null ? undefined : own(record(defaults, 'bad-defaults'), 'data', 'bad-defaults')
    const data = rawData == null ? {} : record(json(rawData, 'bad-defaults'), 'bad-defaults')
    const defaultData = validateFields(configFields, data, {}, true)
    boundedText(JSON.stringify(defaultData), MAX_BYTES, 'bad-defaults')
    const behavior = own(declaration, 'behavior', 'bad-behavior')
    const script = own(declaration, 'script', 'bad-script')
    if (behavior !== undefined && script !== undefined) reject('bad-node-type', 'Node type cannot declare both behavior and script.')
    const card = own(declaration, 'card', 'bad-card')
    return {
      ok: true,
      value: {
        configFields,
        defaultData,
        ...(behavior === undefined ? {} : { behavior: behaviorSpec(json(behavior, 'bad-behavior'), declaration) }),
        ...(script === undefined ? {} : { script: scriptSpec(json(script, 'bad-script'), declaration) }),
        ...(card === undefined ? {} : { card: cardSpec(json(card, 'bad-card')) }),
      },
    }
  } catch (error) { return failure(error) }
}

export function validateDeclarativeConfig(definition, data, { applyDefaults = false } = {}) {
  const normalized = normalizeDeclarativeSpec(definition)
  if (!normalized.ok) return normalized
  try {
    const copy = data === undefined ? {} : record(json(data, 'bad-config'), 'bad-config')
    const value = validateFields(normalized.value.configFields, copy, normalized.value.defaultData, applyDefaults)
    boundedText(JSON.stringify(value), MAX_BYTES, 'bad-config')
    return { ok: true, value }
  } catch (error) { return failure(error) }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
}

function semanticField(field) {
  const { label, fields, items, ...value } = field
  return { ...value, ...(fields ? { fields: fields.map(semanticField) } : {}), ...(items ? { items: semanticField(items) } : {}) }
}

export function declarativeExecutionHash(definition) {
  if (!definition?.behavior && !definition?.script) return ''
  const normalized = normalizeDeclarativeSpec(definition)
  if (!normalized.ok) throw Object.assign(new Error(normalized.detail), { code: normalized.error })
  return createHash('sha256').update(JSON.stringify(canonical({
    ...(normalized.value.behavior ? { behavior: normalized.value.behavior } : {}),
    ...(normalized.value.script ? { script: normalized.value.script } : {}),
    configFields: normalized.value.configFields.map(semanticField),
  }))).digest('hex')
}

function readPath(value, parts) {
  for (const part of parts) {
    if (!value || typeof value !== 'object' || FORBIDDEN.has(part) || !Object.hasOwn(value, part)) reject('declarative-reference', `Missing input field: ${parts.join('.')}`)
    value = own(value, part, 'declarative-reference')
  }
  return value
}

function executionInputs(behavior, { node, project, context }) {
  const allowed = new Map((context?.manifest?.sources || []).map((source) => [source.id, source]))
  const delayed = new Map((context?.manifest?.feedback || []).map((entry) => [entry.id, entry]))
  const prior = new Map((project.workflow?.previousRound?.values || []).map((value) => [value.id, value]))
  const byId = new Map((project.nodes || []).map((source) => [source.id, source]))
  const inputs = []
  let bytes = 0
  for (const edge of project.edges || []) {
    if (edge.to !== node.id) continue
    const feedback = edge.role === 'feedback'
    if (feedback ? !delayed.has(edge.from) : (edge.role || 'source') !== 'source' || !allowed.has(edge.from)) continue
    const source = (feedback ? prior : byId).get(edge.from)
    if (!source) reject('declarative-source-unready', `Source is missing: ${edge.from}`)
    const artifacts = feedback ? source.artifacts : source.type === 'agent' ? artifactSlots(project, source) : null
    const selected = (feedback ? delayed : allowed).get(edge.from).slotIds || []
    const values = artifacts ? artifacts.filter((slot) => selected.includes(slot.id)).map((slot) => ({ body: slot.text, output: slot.output }))
      : context?.manifest?.subscriptions?.length && behavior.input.path[0] === 'body' ? [{ body: subscribedBody(source, context.manifest.subscriptions) }] : [source]
    for (const value of values) {
      const text = boundedText(readPath(value, behavior.input.path), MAX_BYTES, 'declarative-limit')
      bytes += Buffer.byteLength(text) + (inputs.length ? Buffer.byteLength(behavior.input.join) : 0)
      if (inputs.length >= 64 || bytes > MAX_BYTES) reject('declarative-limit', 'Source input exceeds 64 values or 65536 bytes')
      inputs.push({ id: source.id, text, ...(feedback ? { feedback: true } : {}) })
    }
  }
  if (!inputs.length) reject('declarative-source-required', 'No permitted direct source input')
  return { ok: true, inputs, join: behavior.input.join }
}

export function declarativeExecutionInputs(definition, input) {
  const normalized = normalizeDeclarativeSpec(definition)
  if (!normalized.ok) return normalized
  try {
    if (!normalized.value.behavior) reject('bad-behavior', 'No portable behavior declared')
    return executionInputs(normalized.value.behavior, input)
  } catch (error) { return failure(error) }
}

export async function executeDeclarativeBehavior(definition, { node, project, context, signal }) {
  const normalized = normalizeDeclarativeSpec(definition)
  if (!normalized.ok) return normalized
  const config = validateDeclarativeConfig(definition, node.data)
  if (!config.ok) return config
  try {
    signal?.throwIfAborted()
    const behavior = normalized.value.behavior
    if (!behavior) reject('bad-behavior', 'No portable behavior declared')
    const { inputs, join } = executionInputs(behavior, { node, project, context })
    const byId = new Map((project.nodes || []).map((source) => [source.id, source]))
    for (const input of inputs) {
      const source = byId.get(input.id)
      if (!input.feedback && !source?.frozen && ['generating', 'error'].includes(source?.status)) reject('declarative-source-unready', `Source is not ready: ${input.id}`)
    }
    let text = inputs.map((input) => input.text).join(join)
    for (const step of behavior.steps) {
      signal?.throwIfAborted()
      if (step.op === 'trim') text = text.trim()
      else {
        const parts = text.split(step.find)
        const count = step.all ? parts.length - 1 : Math.min(1, parts.length - 1)
        if (Buffer.byteLength(text) + count * (Buffer.byteLength(step.with) - Buffer.byteLength(step.find)) > MAX_BYTES) reject('declarative-limit', 'Replacement exceeds 65536 bytes')
        text = step.all ? parts.join(step.with) : text.replace(step.find, () => step.with)
      }
    }
    const scope = { data: config.value }
    let outputBytes = 0
    const result = behavior.template.replace(/\{\{([^{}]+)\}\}|([^{}]+|[{}])/g, (match, token) => {
      const value = token === undefined ? match : token === 'text' ? text : readPath(scope, token.split('.'))
      if (!['string', 'number', 'boolean'].includes(typeof value)) reject('declarative-reference', 'Substitution requires a scalar value')
      const rendered = String(value)
      outputBytes += Buffer.byteLength(rendered)
      if (outputBytes > MAX_BYTES) reject('declarative-limit', 'Rendered output exceeds 65536 bytes')
      return rendered
    })
    const data = {}
    for (const [key, ref] of Object.entries(behavior.outputs.output)) data[key] = ref === 'result' ? result : json(readPath(scope, ref.split('.')), 'declarative-reference')
    if (Buffer.byteLength(result) + Buffer.byteLength(JSON.stringify(data)) > MAX_BYTES) reject('declarative-limit', 'Combined body and output exceed 65536 bytes')
    signal?.throwIfAborted()
    return { ok: true, body: result, data }
  } catch (error) {
    if (signal?.aborted) return { ok: false, error: 'aborted', detail: 'Execution cancelled' }
    return failure(error)
  }
}
