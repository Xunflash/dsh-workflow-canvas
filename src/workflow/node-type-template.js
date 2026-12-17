import { getDeclaredNodeRuntime, getNodeType, getNodeTypeReference, readNodeTypeReference, registerNodeType, resolveNodeType } from '../../node-types.js'
import { normalizeDeclarativeSpec } from '../canvas/declarative-node.js'

export const MAX_AUTHORED_NODE_TYPES = 40

const ID_PATTERN = /^[a-z][a-z0-9-]{0,30}$/
const FIELD_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/
const GROUPS = new Set(['text', 'config', 'media', 'agent'])
const BUILTIN_IDS = new Set(['record', 'agent', 'lead', 'team', 'skill', 'folder'])
const GATEWAY_EXECUTORS = new Set(['text', 'agent', 'skill-script'])
const ACTIONS = new Set(['generate', 'preview', 'discuss', 'delete', 'fold'])
const ITEM_KEYS = new Set(['id', 'group', 'title', 'labelKey', 'menu', 'defaults', 'executor', 'autoRun', 'admitted', 'configFields', 'appearance', 'skills', 'behavior', 'script', 'card', 'reference'])
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/
const ACCENT_PATTERN = /^#[0-9A-Fa-f]{6}$/
const MENU_KEYS = new Set(['fields', 'actions'])
const RESERVED_FIELDS = new Set(['constructor', 'prototype', '__proto__'])
const TEXT_FIELDS = ['body', 'model', 'thinking', 'frozen', 'folder']
const TEXT_ACTIONS = ['generate', 'preview', 'delete']
const OTHER_FIELDS = ['prompt', 'frozen', 'folder']
const OTHER_ACTIONS = ['preview', 'delete']

const appliedMemory = new Map()

function runtimeNames(options) {
  const names = new Set()
  const list = options?.executors
  if (!Array.isArray(list)) return names
  for (const name of list) {
    if (typeof name === 'string' && ID_PATTERN.test(name)) names.add(name)
  }
  return names
}

function cleanLabel(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!text || text.length > 80 || /[\u0000-\u001f]/.test(text)) return ''
  return text
}

function pureJson(value, depth = 0, preserveInvalid = false) {
  if (!preserveInvalid && depth > 16) return undefined
  if (value === null) return null
  const kind = typeof value
  if (kind === 'string' || kind === 'boolean') return value
  if (kind === 'number') return Number.isFinite(value) ? value : undefined
  if (kind !== 'object') return undefined
  if (Array.isArray(value)) {
    const copy = []
    for (const item of value) {
      if (item === undefined) return undefined
      const next = pureJson(item, depth + 1, preserveInvalid)
      if (next === undefined) return undefined
      copy.push(next)
    }
    return copy
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return undefined
  const copy = {}
  for (const key of Object.keys(value)) {
    if (!preserveInvalid && RESERVED_FIELDS.has(key)) return undefined
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return undefined
    const next = pureJson(descriptor.value, depth + 1, preserveInvalid)
    if (next === undefined) return undefined
    Object.defineProperty(copy, key, { value: next, enumerable: true, configurable: true, writable: true })
  }
  return copy
}

function namedList(list, accept) {
  if (!Array.isArray(list) || list.length > 40) return null
  const names = []
  const seen = new Set()
  for (const item of list) {
    if (typeof item !== 'string' || !accept(item) || seen.has(item)) return null
    seen.add(item)
    names.push(item)
  }
  return names
}

export function readDeclaredSkills(item) {
  const descriptor = Object.getOwnPropertyDescriptor(item, 'skills')
  if (!descriptor) return { skills: null }
  if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) return { error: 'bad-node-type', detail: 'skills must be a JSON array, not an accessor.' }
  const skills = descriptor.value
  if (!Array.isArray(skills) || Object.getPrototypeOf(skills) !== Array.prototype) return { error: 'bad-node-type', detail: 'skills must be an array of skill names.' }
  if (skills.length > 8) return { error: 'bad-node-type', detail: 'skills accepts at most 8 names.' }
  const keys = Reflect.ownKeys(skills)
  if (keys.length !== skills.length + 1 || !keys.includes('length')) return { error: 'bad-node-type', detail: 'skills must be a dense array of skill names.' }
  const names = []
  const seen = new Set()
  for (let index = 0; index < skills.length; index += 1) {
    if (!keys.includes(String(index))) return { error: 'bad-node-type', detail: `skills[${index}] is missing.` }
    const entry = Object.getOwnPropertyDescriptor(skills, index)
    if (!entry || !Object.prototype.hasOwnProperty.call(entry, 'value')) return { error: 'bad-node-type', detail: `skills[${index}] must be a JSON value, not an accessor.` }
    const name = entry.value
    if (typeof name !== 'string' || !SKILL_NAME.test(name) || seen.has(name)) return { error: 'bad-node-type', detail: `Invalid or duplicate skill name ${JSON.stringify(name)} at skills[${index}].` }
    seen.add(name)
    names.push(name)
  }
  return { skills: names }
}

function readAppearance(item) {
  if (!('appearance' in item)) return {}
  const appearance = item.appearance
  if (!appearance || typeof appearance !== 'object' || Array.isArray(appearance) || Object.getPrototypeOf(appearance) !== Object.prototype) return { error: 'bad-appearance', detail: 'appearance must be a plain object with accent and/or mark.' }
  const keys = Reflect.ownKeys(appearance)
  if (keys.length < 1 || keys.length > 2 || keys.some((key) => key !== 'accent' && key !== 'mark')) return { error: 'bad-appearance', detail: `appearance keys must be accent and/or mark, not ${keys.map((key) => String(key)).join(', ') || 'empty'}.` }
  const stored = {}
  if (keys.includes('accent')) {
    const descriptor = Object.getOwnPropertyDescriptor(appearance, 'accent')
    const accent = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
    if (typeof accent !== 'string' || accent.length !== 7 || !ACCENT_PATTERN.test(accent)) return { error: 'bad-appearance', detail: 'appearance.accent must be a #RRGGBB color.' }
    stored.accent = accent
  }
  if (keys.includes('mark')) {
    const descriptor = Object.getOwnPropertyDescriptor(appearance, 'mark')
    const mark = descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') ? descriptor.value : undefined
    if (typeof mark !== 'string') return { error: 'bad-appearance', detail: 'appearance.mark must be text.' }
    const text = mark.trim()
    if (!text || text.length > 8 || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return { error: 'bad-appearance', detail: 'appearance.mark must be 1–8 visible characters.' }
    stored.mark = text
  }
  return { appearance: stored }
}

function copyStoredAppearance(appearance) {
  if (!appearance || typeof appearance !== 'object' || Array.isArray(appearance)) return null
  const copy = {}
  if (typeof appearance.accent === 'string') copy.accent = appearance.accent
  if (typeof appearance.mark === 'string') {
    const mark = appearance.mark.trim()
    if (mark.length >= 1 && mark.length <= 8 && !/[\u0000-\u001f\u007f-\u009f]/.test(mark)) copy.mark = mark
  }
  return Object.keys(copy).length ? copy : null
}

function compile(item, known, runtime, runtimeProvided) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: 'bad-node-type', detail: 'Node type must be a plain object.' }
  if (Object.getPrototypeOf(item) !== Object.prototype) return { error: 'bad-node-type', detail: 'Node type must be a plain JSON object.' }
  for (const key of Object.keys(item)) {
    if (!ITEM_KEYS.has(key)) return { error: 'bad-node-type', detail: `Unsupported key "${key}".` }
    if (!Object.hasOwn(Object.getOwnPropertyDescriptor(item, key), 'value')) return { error: 'bad-node-type', detail: `Key "${key}" must be a JSON value, not an accessor.` }
  }
  const id = item.id
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return { error: 'bad-node-type', detail: `Invalid node type id ${JSON.stringify(id)}.` }
  if (BUILTIN_IDS.has(id)) return { error: 'builtin-node-type', detail: `Id "${id}" is reserved by a built-in node type.` }
  const reference = readNodeTypeReference(item)
  if (reference?.error) return { error: reference.error, detail: referenceDiagnostic(id, reference.error) }
  if (reference) return reference
  const remembered = appliedMemory.get(id)
  if (getNodeType(id) && !remembered) return { error: 'registered-node-type', detail: `Id "${id}" is already registered and is not a replay of this declaration.` }
  if (!GROUPS.has(item.group)) return { error: 'bad-node-group', detail: `Group ${JSON.stringify(item.group)} must be text, config, media, or agent.` }
  const read = readAppearance(item)
  if (read.error) return read
  const appearance = read.appearance || null
  const normalized = normalizeDeclarativeSpec(item)
  if (!normalized.ok) return normalized
  const { behavior, script, card } = normalized.value
  if ('title' in item && typeof item.title !== 'string') return { error: 'bad-node-type', detail: 'title must be a string.' }
  if ('labelKey' in item && typeof item.labelKey !== 'string') return { error: 'bad-node-type', detail: 'labelKey must be a string.' }
  if ('autoRun' in item && typeof item.autoRun !== 'boolean') return { error: 'bad-node-type', detail: 'autoRun must be a boolean.' }
  if ('admitted' in item && typeof item.admitted !== 'boolean') return { error: 'bad-node-type', detail: 'admitted must be a boolean.' }
  const title = typeof item.title === 'string' ? cleanLabel(item.title) : ''
  if (typeof item.title === 'string' && item.title.trim() && !title) return { error: 'bad-node-type', detail: 'title must be visible text of at most 80 characters.' }
  const explicitKey = typeof item.labelKey === 'string' ? cleanLabel(item.labelKey) : ''
  if (typeof item.labelKey === 'string' && item.labelKey.trim() && !explicitKey) return { error: 'bad-node-type', detail: 'labelKey must be visible text of at most 80 characters.' }
  const declaredSkills = readDeclaredSkills(item)
  if (declaredSkills.error) return declaredSkills

  const labelKey = explicitKey || title

  let executor = ''
  if ('executor' in item) {
    if (typeof item.executor !== 'string') return { error: 'bad-executor', detail: 'executor must be a string.' }
    executor = item.executor
  }

  const replaying = Boolean(remembered) && !runtimeProvided
  if (behavior) executor = 'declarative-text'
  else if (script) executor = 'skill-script'
  else if (replaying && !('executor' in item)) executor = remembered.executor
  if (!behavior && executor === 'declarative-text') return { error: 'bad-behavior', detail: 'Executor "declarative-text" requires a behavior declaration.' }
  if (!script && executor === 'skill-script') return { error: 'bad-script', detail: 'Executor "skill-script" requires a script declaration.' }

  const skills = declaredSkills.skills == null && replaying && Array.isArray(remembered.skills)
    ? [...remembered.skills]
    : [...(declaredSkills.skills || [])]

  const textBuiltin = Boolean(behavior) || Boolean(script) || executor === '' || executor === 'text' || executor === 'upstream-text'
  const listedTextExecutor = runtime.has(executor)
  const runtimeHistory = getDeclaredNodeRuntime(id, item.group, executor)
  const replayedTextExecutor = !runtimeProvided && (runtimeHistory?.admitted === true || replaying && remembered?.group === 'text' && executor === remembered.executor)
  if (item.group === 'text' && !textBuiltin && !listedTextExecutor && !replayedTextExecutor) return { error: 'bad-executor', detail: `Executor "${executor}" is not available for text node "${id}".` }

  if ((item.group === 'media' || item.group === 'agent') && executor === 'upstream-text') return { error: 'bad-executor', detail: `Executor "upstream-text" is not valid for group "${item.group}".` }
  if (executor !== '' && !ID_PATTERN.test(executor)) return { error: 'bad-executor', detail: `Executor ${JSON.stringify(executor)} is not a valid executor id.` }

  const marksWrittenExecutor = item.admitted === true && item.executor === executor && executor !== ''
  const sameRememberedExecutor = Boolean(remembered)
    && remembered.group === item.group
    && remembered.executor === executor
  const savedAdmission = marksWrittenExecutor && (!remembered || sameRememberedExecutor)
  const admittedBefore = savedAdmission || runtimeHistory?.admitted === true || (sameRememberedExecutor
    && (remembered.available === true || remembered.admitted === true))

  const knownExecutor = Boolean(behavior) || Boolean(script) || known.has(executor) || (item.group === 'text' && executor === 'upstream-text')
  if (!replaying && runtimeProvided && executor !== '' && !knownExecutor && !admittedBefore) return { error: 'bad-executor', detail: `Executor "${executor}" is not in the supplied runtime for "${id}".` }
  if (item.group === 'text' && executor === '') executor = 'text'
  const persistedExecutor = executor
  const declaredAutoRun = item.autoRun === true

  let fields = null
  let actions = null
  if ('menu' in item) {
    const menu = item.menu
    if (!menu || typeof menu !== 'object' || Array.isArray(menu) || Object.getPrototypeOf(menu) !== Object.prototype) return { error: 'bad-menu', detail: 'menu must be a plain object with fields and/or actions.' }
    for (const key of Object.keys(menu)) {
      if (!MENU_KEYS.has(key)) return { error: 'bad-menu', detail: `Unsupported menu key "${key}".` }
    }
    if ('fields' in menu) {
      fields = namedList(menu.fields, (name) => FIELD_PATTERN.test(name) && !RESERVED_FIELDS.has(name))
      if (!fields) return { error: 'bad-menu', detail: listProblem(menu.fields, (name) => FIELD_PATTERN.test(name) && !RESERVED_FIELDS.has(name), 'menu.fields') }
    }
    if ('actions' in menu) {
      actions = namedList(menu.actions, (name) => ACTIONS.has(name))
      if (!actions) return { error: 'bad-menu', detail: listProblem(menu.actions, (name) => ACTIONS.has(name), 'menu.actions') }
    }
  }
  if (!fields || fields.length === 0) fields = [...(item.group === 'text' ? TEXT_FIELDS : OTHER_FIELDS)]
  if (!actions || actions.length === 0) actions = [...(item.group === 'text' ? TEXT_ACTIONS : OTHER_ACTIONS)]

  let defaults = {}
  if ('defaults' in item) {
    const parsed = pureJson(item.defaults)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'bad-defaults', detail: 'defaults must be a plain JSON object without reserved keys or non-JSON values.' }
    defaults = parsed
  }

  const configFields = normalized.value.configFields
  for (const field of configFields) if (!fields.includes(field.key)) fields.push(field.key)
  if (configFields.length) defaults = { ...defaults, data: normalized.value.defaultData }

  const group = item.group
  const listedNow = persistedExecutor !== '' && runtime.has(persistedExecutor)
  const gatewayExecutor = persistedExecutor !== 'text' && GATEWAY_EXECUTORS.has(persistedExecutor)
  const available = group === 'text' || gatewayExecutor || listedNow || (!runtimeProvided && runtimeHistory?.available === true)
  const admitted = listedNow || savedAdmission || runtimeHistory?.admitted === true || (Boolean(remembered)
    && remembered.group === group
    && remembered.executor === persistedExecutor
    && (remembered.admitted === true || remembered.available === true))
  let executable = false
  let autoRun = false
  if (group === 'text') {
    executable = true
    autoRun = declaredAutoRun
  } else if (group === 'config') {

    executable = !GATEWAY_EXECUTORS.has(persistedExecutor) && declaredAutoRun && available
    autoRun = executable
    executor = executable ? persistedExecutor : ''
  } else if (!available) {

    executable = false
    autoRun = false
  } else {
    executable = persistedExecutor !== ''
    autoRun = declaredAutoRun
  }

  const existing = getNodeType(id)
  return {
    title,
    configFields,
    appearance,
    skills,
    persistedExecutor,
    declaredAutoRun,
    available,
    admitted,
    def: {
      id,
      group,
      addable: existing ? existing.addable : true,
      labelKey,
      menu: { fields, actions },
      defaults,
      executor,
      executable,
      autoRun,
      ...(appearance ? { appearance } : {}),
      ...(configFields.length ? { configFields: configFields.map((field) => ({ ...field })) } : {}),
      ...(behavior ? { behavior } : {}),
      ...(script ? { script } : {}),
      ...(card ? { card } : {}),
    },
  }
}

function referenceDiagnostic(id, error) {
  if (error === 'bad-node-reference') return `Node type "${id}" reference must be { kind: "installed", version: 1 }.`
  if (error === 'installed-node-type-unavailable') return `Installed node type "${id}" is not available in this runtime.`
  if (error === 'registered-node-type') return `Node type "${id}" does not match the registered installed declaration.`
  return `Node type "${id}" reference was rejected (${error}).`
}

function listProblem(list, accept, label) {
  if (!Array.isArray(list)) return `${label} must be an array.`
  if (list.length > 40) return `${label} exceeds 40 entries.`
  const seen = new Set()
  for (let index = 0; index < list.length; index += 1) {
    const entry = list[index]
    if (typeof entry !== 'string' || !accept(entry)) return `${label}[${index}] ${JSON.stringify(entry)} is not allowed.`
    if (seen.has(entry)) return `${label}[${index}] duplicates "${entry}".`
    seen.add(entry)
  }
  return `${label} is invalid.`
}

export function validateOrchestrationNodeTypes(list, options) {
  if (!Array.isArray(list)) return { ok: false, errors: [{ index: 0, id: '', error: 'bad-node-type', detail: 'nodeTypes must be an array.' }] }
  const runtime = runtimeNames(options)
  const known = new Set([...GATEWAY_EXECUTORS, ...runtime])
  const seen = new Set()
  const errors = []
  let authored = 0
  for (const [index, item] of list.entries()) {
    const id = typeof item?.id === 'string' ? item.id : ''
    let compiled = seen.has(id) ? { error: 'duplicate-node-type', detail: `Duplicate node type id "${id}".` } : compile(item, known, runtime, Array.isArray(options?.executors))
    seen.add(id)
    if (!compiled.error && !compiled.reference && ++authored > MAX_AUTHORED_NODE_TYPES) compiled = { error: 'too-many-node-types', detail: `Authored node types exceed the limit of ${MAX_AUTHORED_NODE_TYPES}.` }
    if (!compiled.error && !compiled.reference) {
      const roundTripped = compile(durableType(compiled), known, runtime, Array.isArray(options?.executors))
      if (roundTripped.error) compiled = roundTripped
    }
    if (compiled.error) errors.push({ index, id, error: compiled.error, detail: compiled.detail || `Node type "${id}" was rejected (${compiled.error}).` })
  }
  return { ok: errors.length === 0, errors }
}

export function applyOrchestrationNodeTypes(list, options) {
  if (!Array.isArray(list)) return { registered: [], errors: [], types: [] }
  if (options?.atomic === true) {
    const validation = validateOrchestrationNodeTypes(list, options)
    if (!validation.ok) return { registered: [], errors: validation.errors, types: [] }
  }
  const runtimeProvided = Array.isArray(options?.executors)
  const runtime = runtimeNames(options)
  const known = new Set([...GATEWAY_EXECUTORS, ...runtime])
  const registered = []
  const types = []
  const errors = []
  const seen = new Set()
  let authored = 0
  list.forEach((item, index) => {
    const id = typeof item?.id === 'string' ? item.id : ''
    if (id && seen.has(id)) {
      errors.push({ index, id, error: 'duplicate-node-type', detail: `Duplicate node type id "${id}".` })
      return
    }
    if (id) seen.add(id)
    const compiled = compile(item, known, runtime, runtimeProvided)
    if (compiled.error) {
      errors.push({ index, id, error: compiled.error, detail: compiled.detail || `Node type "${id}" was rejected (${compiled.error}).` })
      return
    }
    if (compiled.reference) {
      types.push(compiled.reference)
      return
    }
    if (++authored > MAX_AUTHORED_NODE_TYPES) {
      errors.push({ index, id, error: 'too-many-node-types', detail: `Authored node types exceed the limit of ${MAX_AUTHORED_NODE_TYPES}.` })
      return
    }
    try {
      registerNodeType(compiled.def, { declaration: true, runtime: { executor: compiled.persistedExecutor, available: compiled.available, admitted: compiled.admitted } })
      appliedMemory.set(compiled.def.id, {
        group: compiled.def.group,
        executor: compiled.persistedExecutor,
        available: compiled.available === true,
        admitted: compiled.admitted === true,
        skills: [...compiled.skills],
      })
      registered.push(compiled.def.id)
      types.push(durableType(compiled))
    } catch {
      errors.push({ index, id: compiled.def.id, error: 'bad-node-type', detail: `Node type "${compiled.def.id}" could not be registered.` })
    }
  })
  return { registered, errors, types }
}

export function restoreOrchestrationNodeTypes(list, options) {
  const validation = validateOrchestrationNodeTypes(list, options)
  if (!Array.isArray(list)) return { registered: [], errors: validation.errors, types: [] }
  const errors = [...validation.errors]
  const rejected = new Set(errors.map((item) => item.index))
  const blockedIds = new Set(errors.map((item) => item.id).filter(Boolean))
  const registered = []
  const types = list.map((item, index) => {
    const id = typeof item?.id === 'string' ? item.id : ''
    if (rejected.has(index) || blockedIds.has(id)) return copyDeclared(item)
    const applied = applyOrchestrationNodeTypes([item], { ...options, atomic: true })
    if (applied.errors.length) {
      errors.push(...applied.errors.map((error) => ({ ...error, index })))
      return copyDeclared(item)
    }
    registered.push(...applied.registered)
    return applied.types[0]
  })
  return { registered, errors, types }
}

function durableType(compiled) {
  const def = compiled.def
  const appearance = copyStoredAppearance(def.appearance)
  return {
    id: def.id,
    group: def.group,
    ...(compiled.title ? { title: compiled.title } : {}),
    ...(def.labelKey ? { labelKey: def.labelKey } : {}),
    menu: { fields: [...def.menu.fields], actions: [...def.menu.actions] },
    ...(def.defaults && typeof def.defaults === 'object' && Object.keys(def.defaults).length ? { defaults: def.defaults } : {}),
    ...(compiled.persistedExecutor ? { executor: compiled.persistedExecutor } : {}),
    ...(compiled.admitted === true ? { admitted: true } : {}),
    autoRun: compiled.declaredAutoRun === true,
    ...(compiled.configFields.length ? { configFields: compiled.configFields.map((field) => ({ ...field })) } : {}),
    ...(appearance ? { appearance } : {}),
    ...(compiled.skills.length ? { skills: [...compiled.skills] } : {}),
    ...(def.behavior ? { behavior: structuredClone(def.behavior) } : {}),
    ...(def.script ? { script: structuredClone(def.script) } : {}),
    ...(def.card ? { card: structuredClone(def.card) } : {}),
  }
}

function copyDeclared(item) {
  try {
    const copy = pureJson(item, 0, true)
    if (copy !== undefined) return copy
  } catch {}
  const id = item && typeof item === 'object' ? Object.getOwnPropertyDescriptor(item, 'id')?.value : ''
  return { id: typeof id === 'string' ? id : '', invalid: true }
}

export function exportableNodeTypes(project) {
  const list = []
  const seen = new Set()
  for (const item of Array.isArray(project?.nodeTypes) ? project.nodeTypes : []) {
    const copy = copyDeclared(item)
    if (typeof copy?.id === 'string') seen.add(copy.id)
    list.push(readNodeTypeReference(copy)?.reference || copy)
  }
  for (const node of project?.nodes || []) {
    const id = node?.type
    if (typeof id !== 'string' || seen.has(id) || !resolveNodeType(id, project)) continue
    const reference = getNodeTypeReference(id)
    if (!reference) continue
    seen.add(id)
    list.push(reference)
  }
  return list
}
