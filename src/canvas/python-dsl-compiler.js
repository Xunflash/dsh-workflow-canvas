import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { validateGraphTopology } from '../workflow/graph-admission.js'
import { readOrchestration } from '../workflow/orchestration.js'
import { validateProjectConfig } from '../workflow/project-config.js'
import { resolveSkillPacksSync } from './skill-packs.js'
import {
  AGENTS,
  ARTIFACTS,
  CALLS,
  CARD_DISPLAYS,
  CARD_LAYOUTS,
  FIELD_KINDS,
  FORBIDDEN_KEYS,
  ID,
  MAX_EDGES,
  MAX_LIST,
  MAX_NODES,
  MAX_STEPS,
  MAX_STRING,
  PACK_ID,
  PARSER_LIMIT,
  ROLES,
  SOURCE_LIMIT,
  WRAPPERS,
  camelKey,
  isPlain,
  plainClone,
  problem,
  rejected,
  slug,
} from './python-dsl-shared.js'

import {
  endpointLabel,
  buildField,
  buildCard,
  buildView,
  normalizeSkills,
  addNodeType,
  addEdgeType,
  addAgentRole,
  buildSpec,
  buildAgent,
  edgeWrap,
  collaborate,
  link,
  materializeValue,
  materializeSpec,
  rejectUnknown,
  needString,
  needThinking,
  needRound,
  truthy,
} from './python-dsl-declarations.js'

const PARSER = fileURLToPath(new URL('./python_ast_parse.py', import.meta.url))

class OrchestrationCompiler {
  constructor(options = {}) {
    this.cwd = typeof options?.cwd === 'string' ? options.cwd : ''
    this.title = ''
    this.autoRun = undefined
    this.nodes = []
    this.edges = []
    this.edgeKeys = new Set()
    this.ids = new Set()
    this.env = new Map()
    this.nodeTypes = []
    this.edgeTypes = []
    this.agentRoles = []
    this.skillAssignments = null
    this.workflow = null
    this.baseRoute = {}
    this.routeStack = []
    this.folderStack = []
    this.teamGroupStack = []
    this.loopDepth = 0
    this.forDepth = 0
    this.stepCount = 0
    this.pending = []
    this.review = null
    this.declLines = new Map()
    this.headerLine = 1
    this.lastAgentId = ''
    this.collaborateTarget = null
    this.collaborateIndex = null
    this.collaborateCount = 0
    this.collaborateLoopLimit = null
  }

  run(ast) {
    if (ast?.kind !== 'Module' || !Array.isArray(ast.body)) throw problem(1, 0, 'Python DSL requires a module.')
    for (const stmt of ast.body) this.evalStmt(stmt)
  }

  finish() {
    if (this.pending.length) this.resolvePending()
    const orchestration = this.toJSON()
    const read = readOrchestration(orchestration)
    if (!read.ok) throw problem(this.headerLine, 0, `${read.error}: ${read.detail}`)
    const topology = validateGraphTopology(orchestration)
    if (!topology.ok) {
      const origin = this.originForTopology(topology.detail)
      throw problem(origin.line, origin.col, `${topology.error}: ${topology.detail}`)
    }
    const config = validateProjectConfig(structuredClone(orchestration))
    if (!config.ok) {
      const origin = this.originForDetail(`${config.error || ''} ${config.detail || ''}`)
      throw problem(origin.line, origin.col, `${config.error}: ${config.detail}`)
    }
    return orchestration
  }

  toJSON() {
    const orchestration = {
      kind: 'theater-orchestration',
      version: 1,
      title: this.title || '',
      nodes: this.nodes.map((node) => ({ ...node })),
      edges: this.edges.map(({ line, col, ...edge }) => edge),
    }
    if (this.nodeTypes.length) orchestration.nodeTypes = this.nodeTypes.map((item) => plainClone(item, 1, 0))
    if (this.edgeTypes.length) orchestration.edgeTypes = this.edgeTypes.map((item) => ({ ...item }))
    if (this.agentRoles.length) orchestration.agentRoles = this.agentRoles.map((item) => ({ ...item, ...(item.tools ? { tools: [...item.tools] } : {}) }))
    if (this.skillAssignments) orchestration.skillAssignments = this.skillAssignments
    if (this.workflow) orchestration.workflow = { ...this.workflow, ...(this.workflow.workerIds ? { workerIds: [...this.workflow.workerIds], reviewIds: [...this.workflow.reviewIds] } : {}) }
    if (typeof this.autoRun === 'boolean') orchestration.autoRun = this.autoRun
    return orchestration
  }

  originForTopology(detail) {
    let best = null
    for (const edge of this.edges) {
      if (!this.mentions(detail, edge.from) && !this.mentions(detail, edge.to)) continue
      if (!best || edge.line > best.line || (edge.line === best.line && edge.col >= best.col)) best = edge
    }
    return best || { line: this.headerLine, col: 0 }
  }

  originForDetail(detail) {
    for (const [id, origin] of this.declLines) if (this.mentions(detail, id)) return origin
    return { line: this.headerLine || 1, col: 0 }
  }

  mentions(detail, id) {
    if (!id) return false
    const escaped = String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[^A-Za-z0-9_-])${escaped}(?:$|[^A-Za-z0-9_-])`).test(detail)
  }

  evalStmt(node) {
    if (!node?.kind) throw problem(1, 0, 'Invalid statement.')
    if (this.forDepth > 0) this.charge(node.line, node.col)
    const blocked = rejected(node.kind, node.line, node.col)
    if (blocked) throw blocked
    if (node.kind === 'Pass') return
    if (node.kind === 'Import') return this.evalImport(node, false)
    if (node.kind === 'ImportFrom') return this.evalImport(node, true)
    if (node.kind === 'Expr') {
      const value = this.evalExpr(node.value)
      materializeValue(this, value)
      return
    }
    if (node.kind === 'Assign') {
      if (node.targets?.length !== 1) throw problem(node.line, node.col, 'Chained assignment is not allowed.')
      const hint = this.assignHint(node.targets[0])
      const value = this.evalExpr(node.value, hint)
      this.bind(node.targets[0], value)
      return
    }
    if (node.kind === 'AnnAssign') {
      if (!node.value) throw problem(node.line, node.col, 'Annotated assignment requires a value.')
      const hint = this.assignHint(node.target)
      this.bind(node.target, this.evalExpr(node.value, hint))
      return
    }
    if (node.kind === 'AugAssign') return this.evalAug(node)
    if (node.kind === 'For') return this.evalFor(node)
    if (node.kind === 'If') {
      const branch = truthy(this.evalExpr(node.test)) ? node.body : node.orelse
      for (const stmt of branch || []) this.evalStmt(stmt)
      return
    }
    if (node.kind === 'With') return this.evalWith(node)
    throw problem(node.line, node.col, `Unsupported syntax ${node.kind}.`)
  }

  evalImport(node, fromImport) {
    if (fromImport && node.level) throw problem(node.line, node.col, 'Relative imports are not allowed.')
    const modules = fromImport ? [node.module] : (node.names || []).map((alias) => alias.name)
    for (const name of modules) {
      if (name !== 'theater' && name !== 'ai_theater' && !String(name || '').startsWith('theater.') && !String(name || '').startsWith('ai_theater.')) {
        throw problem(node.line, node.col, `Import of ${name || 'module'} is not allowed.`)
      }
    }
  }

  evalFor(node) {
    const values = this.evalExpr(node.iter)
    if (!Array.isArray(values)) throw problem(node.line, node.col, 'for loops require a list or range().')
    if (values.length > 50) throw problem(node.line, node.col, `for loop expands to ${values.length} items; the limit is 50.`)
    this.forDepth += 1
    try {
    for (const value of values) {
      this.bind(node.target, value)
      for (const stmt of node.body || []) this.evalStmt(stmt)
    }
    for (const stmt of node.orelse || []) this.evalStmt(stmt)
    } finally {
      this.forDepth -= 1
    }
  }

  evalAug(node) {
    if (node.target?.kind !== 'Name') throw problem(node.line, node.col, 'Only simple names can be updated.')
    const current = this.lookup(node.target)
    const next = this.applyBin(node.op?.kind, current, this.evalExpr(node.value), node.line, node.col)
    this.env.set(node.target.id, next)
  }

  evalWith(node) {
    const frames = []
    try {
      for (const item of node.items || []) frames.push(this.enter(item))
      for (const stmt of node.body || []) this.evalStmt(stmt)
    } finally {
      for (const frame of frames.reverse()) this.leave(frame)
    }
  }

  enter(item) {
    const expr = item?.context_expr
    const line = expr?.line || item?.line || 1
    const col = expr?.col || 0
    if (expr?.kind !== 'Call' || expr.func?.kind !== 'Name') throw problem(line, col, 'Unsupported with statement.')
    const name = expr.func.id
    if (name === 'canvas') {
      const { args, kwargs } = this.argumentsOf(expr)
      this.applyCanvas(args, kwargs, line, col, true)
      return { type: 'canvas' }
    }
    if (name === 'folder') {
      const ref = materializeValue(this, this.evalCall(expr))
      if (this.nodeById(ref?.id)?.type !== 'folder') throw problem(line, col, 'folder() must create a folder.')
      this.folderStack.push(ref.id)
      if (item.optional_vars) this.bind(item.optional_vars, ref)
      return { type: 'folder' }
    }
    if (name === 'loop') {
      if (this.loopDepth) throw problem(line, col, 'Nested with loop(...) is not allowed.')
      if (this.workflow) throw problem(line, col, 'with loop(...) can only be used once.')
      const { args, kwargs } = this.argumentsOf(expr)
      rejectUnknown(kwargs, ['maxRounds'], line, col)
      const maxRounds = needRound(kwargs.maxRounds ?? args[0], line, col)
      this.loopDepth = 1
      this.workflow = { enabled: true, mode: 'loop', maxRounds }
      this.headerLine = this.headerLine || line
      return { type: 'loop' }
    }
    if (name === 'review_loop') {
      if (this.loopDepth || this.workflow) throw problem(line, col, 'Nested workflow blocks are not allowed.')
      const { args, kwargs } = this.argumentsOf(expr)
      rejectUnknown(kwargs, ['maxRounds', 'workers', 'reviews', 'record', 'requireAcceptance'], line, col)
      const maxRounds = needRound(kwargs.maxRounds ?? args[0], line, col)
      if (!Array.isArray(kwargs.workers) || !Array.isArray(kwargs.reviews) || kwargs.record == null) {
        throw problem(line, col, 'review_loop() requires workers, reviews, and record.')
      }
      if (kwargs.requireAcceptance != null && typeof kwargs.requireAcceptance !== 'boolean') {
        throw problem(line, col, 'require_acceptance must be a boolean.')
      }
      this.review = { maxRounds, workers: kwargs.workers, reviews: kwargs.reviews, record: kwargs.record, requireAcceptance: kwargs.requireAcceptance === true, line, col }
      this.workflow = { enabled: true, maxRounds, requireAcceptance: kwargs.requireAcceptance === true }
      return { type: 'review' }
    }
    if (name === 'team_group') return this.enterTeamGroup(expr, item, line, col)
    throw problem(line, col, `Unsupported with statement ${name}.`)
  }

  leave(frame) {
    if (!frame) return
    if (frame.type === 'canvas') this.routeStack.pop()
    if (frame.type === 'folder') this.folderStack.pop()
    if (frame.type === 'team-group') {
      this.teamGroupStack.pop()
      if (frame.folder) this.folderStack.pop()
    }
    if (frame.type === 'loop') {
      this.resolvePending()
      this.loopDepth = 0
    }
    if (frame.type === 'review') this.finishReview()
  }

  enterTeamGroup(expr, item, line, col) {
    const { args, kwargs } = this.argumentsOf(expr)
    rejectUnknown(kwargs, ['title', 'id', 'inputs', 'folder'], line, col)
    const title = args[0] ?? kwargs.title
    if (typeof title !== 'string' || !title.trim()) throw problem(line, col, 'team_group() requires a title.')
    if (kwargs.id != null && typeof kwargs.id !== 'string') throw problem(line, col, 'id must be a string.')
    if (kwargs.folder != null && typeof kwargs.folder !== 'boolean') throw problem(line, col, 'folder must be a boolean.')
    const rawInputs = kwargs.inputs ?? []
    if (!Array.isArray(rawInputs)) throw problem(line, col, 'inputs must be a list.')
    let openedFolder = false
    if (kwargs.folder === true) {
      const folderRef = materializeSpec(this, {
        kind: 'spec', nodeType: 'folder', title, fields: {}, inputs: [], explicitId: '', preferredId: `${slug(title, 'group')}_folder`, line, col,
      })
      this.folderStack.push(folderRef.id)
      openedFolder = true
    }
    const teamRef = materializeSpec(this, {
      kind: 'spec',
      nodeType: 'team',
      title,
      fields: {},
      inputs: [],
      explicitId: typeof kwargs.id === 'string' ? kwargs.id : '',
      preferredId: slug(title, 'team'),
      line,
      col,
    })
    const inputs = rawInputs.map((entry) => entry?.kind === 'wrap' ? entry : materializeValue(this, entry))
    this.teamGroupStack.push({ teamRef, inputs })
    if (item.optional_vars) this.bind(item.optional_vars, teamRef)
    return { type: 'team-group', folder: openedFolder }
  }

  charge(line, col) {
    this.stepCount += 1
    if (this.stepCount > MAX_STEPS) throw problem(line || 1, col || 0, 'Static execution exceeds 4000 steps.')
  }

  finishReview() {
    const review = this.review
    if (!review) return
    this.workflow = {
      enabled: true,
      maxRounds: review.maxRounds,
      workerIds: [...new Set(review.workers.flatMap((item) => this.asAgentIds(item, review.line, review.col)))],
      reviewIds: [...new Set(review.reviews.flatMap((item) => this.asReviewIds(item, review.line, review.col)))],
      recordId: this.asRecordId(review.record, review.line, review.col),
      requireAcceptance: review.requireAcceptance,
    }
    this.review = null
  }

  applyCanvas(args, kwargs, line, col, scoped) {
    rejectUnknown(kwargs, ['title', 'packs', 'model', 'provider', 'thinking', 'skills', 'autoRun'], line, col)
    const title = args[0] ?? kwargs.title
    if (typeof title !== 'string') throw problem(line, col, 'canvas() requires a title.')
    this.title = title
    this.headerLine = line
    if (kwargs.packs != null) {
      if (!Array.isArray(kwargs.packs) || kwargs.packs.length > 16 || kwargs.packs.some((item) => typeof item !== 'string' || !PACK_ID.test(item.trim()))) {
        throw problem(line, col, 'packs must be a list of up to 16 skill-pack ids.')
      }
      const loaded = resolveSkillPacksSync(this.cwd, kwargs.packs)
      if (!loaded.ok) throw problem(line, col, loaded.detail || loaded.error)
      for (const item of loaded.nodeTypes) if (!this.nodeTypes.some((existing) => existing.id === item.id)) this.nodeTypes.push(item)
      for (const item of loaded.edgeTypes) if (!this.edgeTypes.some((existing) => existing.id === item.id)) this.edgeTypes.push(item)
      for (const item of loaded.agentRoles) if (!this.agentRoles.some((existing) => existing.id === item.id)) this.agentRoles.push(item)
    }
    if (kwargs.skills != null) this.skillAssignments = normalizeSkills(kwargs.skills, line, col)
    if (kwargs.autoRun != null) {
      if (typeof kwargs.autoRun !== 'boolean') throw problem(line, col, 'auto_run must be a boolean.')
      this.autoRun = kwargs.autoRun
    }
    const route = {}
    if (kwargs.provider != null) route.provider = needString(kwargs.provider, 'provider', line, col)
    if (kwargs.model != null) route.model = needString(kwargs.model, 'model', line, col)
    if (kwargs.thinking != null) route.thinking = needThinking(kwargs.thinking, line, col)
    if (scoped) this.routeStack.push(route)
    else Object.assign(this.baseRoute, route)
  }

  evalExpr(node, hint = null) {
    if (!node?.kind) throw problem(1, 0, 'Invalid expression.')
    const blocked = rejected(node.kind, node.line, node.col)
    if (blocked) throw blocked
    if (node.kind === 'Call') return this.evalCall(node, hint)
    if (node.kind === 'Name') return this.lookup(node)
    if (node.kind === 'Constant') {
      if (node.value !== null && typeof node.value === 'object') throw problem(node.line, node.col, 'Unsupported literal.')
      return node.value
    }
    if (node.kind === 'List' || node.kind === 'Tuple') return this.evalSequence(node)
    if (node.kind === 'Dict') return this.evalDict(node)
    if (node.kind === 'JoinedStr') return this.evalJoined(node)
    if (node.kind === 'FormattedValue') return this.formatValue(node)
    if (node.kind === 'BinOp') return this.applyBin(node.op?.kind, this.evalExpr(node.left), this.evalExpr(node.right), node.line, node.col)
    if (node.kind === 'UnaryOp') return this.applyUnary(node.op?.kind, this.evalExpr(node.operand), node.line, node.col)
    if (node.kind === 'BoolOp') return this.evalBool(node)
    if (node.kind === 'Compare') return this.evalCompare(node)
    if (node.kind === 'IfExp') return truthy(this.evalExpr(node.test)) ? this.evalExpr(node.body) : this.evalExpr(node.orelse)
    if (node.kind === 'Subscript') return this.evalSubscript(node)
    if (node.kind === 'Attribute') {
      if (String(node.attr || '').startsWith('__')) throw problem(node.line, node.col, 'Dunder attribute access is not allowed.')
      throw problem(node.line, node.col, 'Attribute access is not allowed.')
    }
    if (node.kind === 'Starred') throw problem(node.line, node.col, 'Starred expressions are only allowed inside lists and calls.')
    throw problem(node.line, node.col, `Unsupported syntax ${node.kind}.`)
  }

  evalSequence(node) {
    const values = []
    for (const elt of node.elts || []) {
      if (elt.kind === 'Starred') {
        const spread = this.evalExpr(elt.value)
        if (!Array.isArray(spread)) throw problem(elt.line, elt.col, 'Starred values must be lists.')
        if (values.length + spread.length > MAX_LIST) throw problem(elt.line, elt.col, 'List exceeds 200 items.')
        values.push(...spread)
      } else {
        if (values.length >= MAX_LIST) throw problem(elt.line || node.line, elt.col || node.col, 'List exceeds 200 items.')
        values.push(this.evalExpr(elt))
      }
    }
    return values
  }

  evalDict(node) {
    const out = {}
    const keys = node.keys || []
    const values = node.values || []
    for (let index = 0; index < values.length; index += 1) {
      if (keys[index] == null) {
        const spread = this.evalExpr(values[index])
        if (!isPlain(spread)) throw problem(node.line, node.col, 'Dictionary spread requires a dictionary.')
        for (const [key, value] of Object.entries(spread)) {
          if (FORBIDDEN_KEYS.has(key)) throw problem(node.line, node.col, `Unsafe key ${JSON.stringify(key)}.`)
          out[key] = value
        }
        continue
      }
      const key = this.evalExpr(keys[index])
      if (typeof key !== 'string' || FORBIDDEN_KEYS.has(key)) throw problem(keys[index].line, keys[index].col, 'Dictionary keys must be strings.')
      out[key] = this.evalExpr(values[index])
    }
    return out
  }

  evalJoined(node) {
    const text = (node.values || []).map((part) => {
      if (part.kind === 'Constant') return String(part.value ?? '')
      if (part.kind === 'FormattedValue') return this.formatValue(part)
      throw problem(part.line || node.line, part.col || node.col, 'Unsupported f-string part.')
    }).join('')
    if (text.length > MAX_STRING) throw problem(node.line, node.col, 'String exceeds the static limit.')
    return text
  }

  formatValue(node) {
    const value = this.evalExpr(node.value)
    if (node.format_spec) throw problem(node.line, node.col, 'Format specs are not allowed in f-strings.')
    if (node.conversion != null && node.conversion !== -1 && node.conversion !== 115) {
      throw problem(node.line, node.col, 'Only plain f-string interpolation is allowed.')
    }
    if (value == null) return 'None'
    if (typeof value === 'boolean') return value ? 'True' : 'False'
    if (typeof value === 'string' || typeof value === 'number') return String(value)
    throw problem(node.line, node.col, 'f-strings can interpolate text, numbers, and booleans.')
  }

  evalBool(node) {
    const op = node.op?.kind
    let current = false
    for (const item of node.values || []) {
      current = truthy(this.evalExpr(item))
      if (op === 'And' && !current) return false
      if (op === 'Or' && current) return true
    }
    return current
  }

  evalCompare(node) {
    let left = this.evalExpr(node.left)
    const ops = node.ops || []
    const comparators = node.comparators || []
    for (let index = 0; index < ops.length; index += 1) {
      const right = this.evalExpr(comparators[index])
      if (!this.compare(ops[index]?.kind, left, right, node.line, node.col)) return false
      left = right
    }
    return true
  }

  compare(op, left, right, line, col) {
    if (op === 'Eq') return JSON.stringify(left) === JSON.stringify(right)
    if (op === 'NotEq') return JSON.stringify(left) !== JSON.stringify(right)
    if (op === 'Is') return left === right
    if (op === 'IsNot') return left !== right
    if (op === 'In' || op === 'NotIn') {
      let found = false
      if (typeof right === 'string' && typeof left === 'string') found = right.includes(left)
      else if (Array.isArray(right)) found = right.some((item) => JSON.stringify(item) === JSON.stringify(left))
      else throw problem(line, col, 'in requires a string or a list.')
      return op === 'In' ? found : !found
    }
    if (typeof left === 'number' && typeof right === 'number') {
      if (op === 'Lt') return left < right
      if (op === 'LtE') return left <= right
      if (op === 'Gt') return left > right
      if (op === 'GtE') return left >= right
    }
    if (typeof left === 'string' && typeof right === 'string') {
      if (op === 'Lt') return left < right
      if (op === 'LtE') return left <= right
      if (op === 'Gt') return left > right
      if (op === 'GtE') return left >= right
    }
    throw problem(line, col, `Unsupported comparison ${op || ''}.`)
  }

  applyUnary(op, value, line, col) {
    if (op === 'Not') return !truthy(value)
    if (op === 'UAdd' || op === 'USub') {
      if (typeof value !== 'number') throw problem(line, col, 'Unary plus and minus require a number.')
      return op === 'USub' ? -value : value
    }
    throw problem(line, col, `Unsupported unary operator ${op || ''}.`)
  }

  applyBin(op, left, right, line, col) {
    if (op === 'Add') {
      if (typeof left === 'string' && typeof right === 'string') {
        if (left.length + right.length > MAX_STRING) throw problem(line, col, 'String exceeds the static limit.')
        return left + right
      }
      if (typeof left === 'number' && typeof right === 'number') return left + right
      if (Array.isArray(left) && Array.isArray(right)) {
        if (left.length + right.length > MAX_LIST) throw problem(line, col, 'List exceeds 200 items.')
        return [...left, ...right]
      }
      throw problem(line, col, 'Addition supports numbers, strings, and lists.')
    }
    if (op === 'Mult') {
      if (typeof left === 'string' && Number.isInteger(right)) return this.repeatText(left, right, line, col)
      if (typeof right === 'string' && Number.isInteger(left)) return this.repeatText(right, left, line, col)
      if (Array.isArray(left) && Number.isInteger(right)) return this.repeatList(left, right, line, col)
      if (typeof left === 'number' && typeof right === 'number') return left * right
      throw problem(line, col, 'Multiplication supports numbers and bounded repeats.')
    }
    if (typeof left !== 'number' || typeof right !== 'number') throw problem(line, col, 'Arithmetic requires numbers.')
    if (op === 'Sub') return left - right
    if (op === 'Div' || op === 'FloorDiv' || op === 'Mod') {
      if (right === 0) throw problem(line, col, 'Division by zero.')
      if (op === 'Div') return left / right
      if (op === 'FloorDiv') return Math.floor(left / right)
      return left % right
    }
    if (op === 'Pow') {
      if (Math.abs(right) > 12) throw problem(line, col, 'Exponent is too large.')
      const value = left ** right
      if (!Number.isFinite(value)) throw problem(line, col, 'Power result is not finite.')
      return value
    }
    throw problem(line, col, `Unsupported operator ${op || ''}.`)
  }

  repeatText(text, count, line, col) {
    if (count < 0 || count > 50 || text.length * count > 10000) throw problem(line, col, 'String repetition exceeds the static limit.')
    return text.repeat(count)
  }

  repeatList(list, count, line, col) {
    if (count < 0 || list.length * count > 50) throw problem(line, col, 'List repetition exceeds 50 items.')
    const out = []
    for (let index = 0; index < count; index += 1) out.push(...list)
    return out
  }

  evalSubscript(node) {
    if (node.slice?.kind === 'Slice') throw problem(node.line, node.col, 'Slices are not allowed.')
    const owner = this.evalExpr(node.value)
    const index = this.evalExpr(node.slice)
    if (typeof owner === 'string' || Array.isArray(owner)) {
      if (typeof index !== 'number' || !Number.isInteger(index)) throw problem(node.line, node.col, 'Index must be an integer.')
      const at = index < 0 ? owner.length + index : index
      if (at < 0 || at >= owner.length) throw problem(node.line, node.col, 'Index is out of range.')
      return owner[at]
    }
    if (isPlain(owner)) {
      if (typeof index !== 'string' || !Object.prototype.hasOwnProperty.call(owner, index)) throw problem(node.line, node.col, 'Dictionary key was not found.')
      return owner[index]
    }
    throw problem(node.line, node.col, 'Subscript requires a list, string, or dictionary.')
  }

  evalCall(node, hint = null) {
    const line = node.line || 1
    const col = node.col || 0
    if (node.func?.kind === 'Attribute') return this.evalNamespace(node)
    if (node.func?.kind !== 'Name') throw problem(line, col, 'Unsupported call target.')
    const name = node.func.id
    if (String(name).startsWith('__')) throw problem(line, col, 'Dunder names are not allowed.')
    if (!CALLS.has(name)) {
      const envValue = this.env.has(name) ? this.env.get(name) : null
      const declaredId = typeof envValue === 'string' && this.nodeTypes.some((item) => item.id === envValue)
        ? envValue
        : this.nodeTypes.some((item) => item.id === name || item.id.replace(/-/g, '_') === name)
          ? this.nodeTypes.find((item) => item.id === name || item.id.replace(/-/g, '_') === name).id
          : ''
      if (declaredId) {
        throw problem(line, col, `Call to ${name} is not allowed. To create a node of declared type ${JSON.stringify(declaredId)}, call artifact("Title", id="...", type=${typeof envValue === 'string' ? name : JSON.stringify(declaredId)}, ...).`)
      }
      throw problem(line, col, `Call to ${name} is not allowed. Valid builders: artifact, input_node, record, team, skill, folder, agent_node, agent, writer, planner, developer, runner, reviewer, split_writer, collaborate, node_type, edge_type, agent_role, parallel, link, edge, typed, source, feedback.`)
    }
    if (name === 'edge') return edgeWrap(this, node)
    if (name === 'collaborate') return collaborate(this, node, hint)
    if (WRAPPERS.has(name)) return this.wrapCall(WRAPPERS.get(name), node, '')
    if (name === 'typed') return this.typedCall(node)
    const { args, kwargs } = this.argumentsOf(node)
    return this.dispatch(name, args, kwargs, hint, line, col)
  }

  evalNamespace(node) {
    const line = node.line || 1
    const col = node.col || 0
    const attr = node.func?.attr
    const owner = node.func?.value
    if (String(attr || '').startsWith('__') || (owner?.kind === 'Name' && String(owner.id || '').startsWith('__'))) {
      throw problem(line, col, 'Dunder attribute access is not allowed.')
    }
    if (owner?.kind !== 'Name' || !['field', 'card', 'view'].includes(owner.id)) return this.evalMethod(node)
    const { args, kwargs } = this.argumentsOf(node)
    if (owner.id === 'field') {
      if (!FIELD_KINDS.has(attr)) throw problem(line, col, `Unknown field builder ${attr}.`)
      return buildField(attr, args, kwargs, line, col)
    }
    if (owner.id === 'card') {
      if (!CARD_LAYOUTS.has(attr)) throw problem(line, col, `Unknown card layout ${attr}.`)
      if (Object.keys(kwargs).length) throw problem(line, col, 'Card builders do not accept keywords.')
      return buildCard(attr, args, line, col)
    }
    if (!CARD_DISPLAYS.includes(attr)) throw problem(line, col, `Unknown view ${attr}.`)
    rejectUnknown(kwargs, ['label', 'path'], line, col)
    return buildView(attr, args, kwargs, line, col)
  }

  evalMethod(node) {
    const line = node.line || 1
    const col = node.col || 0
    const attr = node.func?.attr
    if (String(attr || '').startsWith('__')) throw problem(line, col, 'Dunder attribute access is not allowed.')
    const owner = this.evalExpr(node.func.value)
    if (attr !== 'append' && attr !== 'extend') throw problem(line, col, 'Attribute access is not allowed.')
    if (!Array.isArray(owner)) throw problem(line, col, `${attr}() requires a list.`)
    if (node.keywords?.length) throw problem(line, col, `${attr}() does not accept keywords.`)
    if (attr === 'append') {
      if (node.args?.length !== 1) throw problem(line, col, 'append() requires one value.')
      if (owner.length >= MAX_LIST) throw problem(line, col, 'List exceeds 200 items.')
      owner.push(materializeValue(this, this.evalExpr(node.args[0])))
      return null
    }
    if (node.args?.length !== 1) throw problem(line, col, 'extend() requires one list.')
    const extra = this.evalExpr(node.args[0])
    if (!Array.isArray(extra)) throw problem(line, col, 'extend() requires a list.')
    if (owner.length + extra.length > MAX_LIST) throw problem(line, col, 'List exceeds 200 items.')
    owner.push(...extra.map((item) => materializeValue(this, item)))
    return null
  }

  wrapCall(role, node, edgeType) {
    const line = node.line || 1
    const col = node.col || 0
    if (node.keywords?.length) throw problem(line, col, `${role}() does not accept keywords.`)
    if (node.args?.length !== 1) throw problem(line, col, `${role}() requires one reference.`)
    if (role === 'feedback' && !this.loopDepth) throw problem(line, col, 'feedback() is only allowed inside with loop(...).')
    return { kind: 'wrap', role, edgeType, target: this.captureEndpoint(node.args[0]), line, col }
  }

  typedCall(node) {
    const line = node.line || 1
    const col = node.col || 0
    if (node.keywords?.length || node.args?.length !== 2) throw problem(line, col, 'typed(reference, type) requires two arguments.')
    const type = this.evalExpr(node.args[1])
    if (typeof type !== 'string') throw problem(line, col, 'Edge type must be a string.')
    const declared = this.edgeTypes.find((item) => item.id === type)
    if (!declared) throw problem(line, col, `Unknown edge type ${JSON.stringify(type)}.`)
    return { kind: 'wrap', role: declared.role, edgeType: type, target: this.captureEndpoint(node.args[0]), line, col }
  }

  captureEndpoint(node) {
    if (node.kind === 'Name') {
      if (String(node.id).startsWith('__')) throw problem(node.line, node.col, 'Dunder names are not allowed.')
      if (this.env.has(node.id)) return { kind: 'resolved', value: this.env.get(node.id), line: node.line, col: node.col }
      return { kind: 'name', name: node.id, line: node.line, col: node.col }
    }
    if (node.kind === 'Constant' && typeof node.value === 'string') return { kind: 'string', text: node.value, line: node.line, col: node.col }
    return { kind: 'resolved', value: materializeValue(this, this.evalExpr(node)), line: node.line || 1, col: node.col || 0 }
  }

  argumentsOf(node) {
    const args = []
    for (const arg of node.args || []) {
      if (arg.kind === 'Starred') {
        const spread = this.evalExpr(arg.value)
        if (!Array.isArray(spread)) throw problem(arg.line, arg.col, 'Starred call arguments must be a list.')
        args.push(...spread)
      } else args.push(this.evalExpr(arg))
    }
    const kwargs = {}
    for (const keyword of node.keywords || []) {
      if (!keyword.arg) {
        const spread = this.evalExpr(keyword.value)
        if (!isPlain(spread)) throw problem(keyword.line || node.line, keyword.col || node.col, 'Keyword spread requires a dictionary.')
        for (const [key, value] of Object.entries(spread)) kwargs[camelKey(key)] = value
        continue
      }
      kwargs[camelKey(keyword.arg)] = this.evalExpr(keyword.value)
    }
    return { args, kwargs }
  }

  dispatch(name, args, kwargs, hint, line, col) {
    if (name === 'canvas') {
      this.applyCanvas(args, kwargs, line, col, false)
      return null
    }
    if (name === 'node_type') return addNodeType(this, args, kwargs, line, col)
    if (name === 'edge_type') return addEdgeType(this, args, kwargs, line, col)
    if (name === 'agent_role') return addAgentRole(this, args, kwargs, line, col)
    if (name === 'parallel') return args.map((item) => materializeValue(this, item))
    if (name === 'link' || name === 'connect') return link(this, args, kwargs, line, col)
    if (name === 'range') return this.rangeValues(args, line, col)
    if (name === 'len') return this.builtinLen(args, line, col)
    if (name === 'str') return this.builtinText(args, line, col)
    if (name === 'int') return this.builtinInt(args, line, col)
    if (name === 'bool') return args.length === 1 ? truthy(args[0]) : this.badArity(name, line, col)
    if (name === 'abs') return this.builtinAbs(args, line, col)
    if (name === 'min' || name === 'max' || name === 'round') return this.builtinMath(name, args, line, col)
    if (name === 'list' || name === 'tuple') return this.builtinList(name, args, line, col)
    if (AGENTS.has(name)) return buildAgent(this, name, args, kwargs, hint, line, col)
    if (ARTIFACTS.has(name)) return buildSpec(name, args, kwargs, line, col)
    throw problem(line, col, `Call to ${name} is not allowed.`)
  }

  badArity(name, line, col) {
    throw problem(line, col, `${name}() has the wrong number of arguments.`)
  }

  builtinLen(args, line, col) {
    if (args.length !== 1) return this.badArity('len', line, col)
    if (typeof args[0] === 'string' || Array.isArray(args[0])) return args[0].length
    if (isPlain(args[0])) return Object.keys(args[0]).length
    throw problem(line, col, 'len() requires text, a list, or a dictionary.')
  }

  builtinText(args, line, col) {
    if (args.length !== 1) return this.badArity('str', line, col)
    if (args[0] == null) return 'None'
    if (typeof args[0] === 'boolean') return args[0] ? 'True' : 'False'
    if (typeof args[0] === 'string' || typeof args[0] === 'number') return String(args[0])
    throw problem(line, col, 'str() requires text, a number, or a boolean.')
  }

  builtinInt(args, line, col) {
    if (args.length !== 1) return this.badArity('int', line, col)
    const value = typeof args[0] === 'string' ? Number(args[0]) : args[0]
    if (typeof value !== 'number' || !Number.isFinite(value)) throw problem(line, col, 'int() requires a number.')
    return Math.trunc(value)
  }

  builtinAbs(args, line, col) {
    if (args.length !== 1 || typeof args[0] !== 'number') throw problem(line, col, 'abs() requires a number.')
    return Math.abs(args[0])
  }

  builtinMath(name, args, line, col) {
    if (name === 'round') {
      if (args.length !== 1 || typeof args[0] !== 'number') throw problem(line, col, 'round() requires a number.')
      return Math.round(args[0])
    }
    if (!args.length || args.some((item) => typeof item !== 'number')) throw problem(line, col, `${name}() requires numbers.`)
    return name === 'min' ? Math.min(...args) : Math.max(...args)
  }

  builtinList(name, args, line, col) {
    if (args.length !== 1 || !Array.isArray(args[0])) return this.badArity(name, line, col)
    return [...args[0]]
  }

  rangeValues(args, line, col) {
    if (args.length < 1 || args.length > 3) throw problem(line, col, 'range() accepts 1 to 3 integers.')
    if (args.some((item) => typeof item !== 'number' || !Number.isInteger(item))) throw problem(line, col, 'range() arguments must be integers.')
    let start = 0
    let stop = args[0]
    let step = 1
    if (args.length >= 2) {
      start = args[0]
      stop = args[1]
    }
    if (args.length === 3) step = args[2]
    if (step === 0) throw problem(line, col, 'range() step cannot be zero.')
    const count = step > 0 ? Math.max(0, Math.ceil((stop - start) / step)) : Math.max(0, Math.ceil((start - stop) / -step))
    if (count > 50) throw problem(line, col, `range() expands to ${count} items; the limit is 50.`)
    const values = []
    if (step > 0) for (let value = start; value < stop; value += step) values.push(value)
    else for (let value = start; value > stop; value += step) values.push(value)
    return values
  }

  resolvePending() {
    const pending = this.pending
    this.pending = []
    for (const item of pending) {
      const from = this.tryResolve(item.target)
      if (!from) throw problem(item.line, item.col, `Unresolved feedback reference ${JSON.stringify(endpointLabel(item.target))}.`)
      if (item.skipExisting && this.hasEdge(from, item.to, item.role || 'feedback', item.type || '')) continue
      this.addEdge(from, item.to, item.role || 'feedback', { type: item.type }, item.line, item.col)
    }
  }

  tryResolve(target) {
    if (!target) return ''
    if (target.kind === 'name') {
      if (!this.env.has(target.name)) return ''
      return this.idFromValue(this.env.get(target.name), target.line, target.col, true)
    }
    if (target.kind === 'string') return this.idByIdOrTitle(target.text, target.line, target.col, true)
    if (target.kind === 'resolved') return this.idFromValue(target.value, target.line, target.col, true)
    if (target.kind === 'ref') return target.id
    return ''
  }

  idFromValue(value, line, col, allowMissing) {
    if (value?.kind === 'ref') return value.id
    if (typeof value === 'string') return this.idByIdOrTitle(value, line, col, allowMissing)
    if (allowMissing) return ''
    throw problem(line, col, 'Expected a node reference.')
  }

  idByIdOrTitle(text, line, col, allowMissing) {
    if (this.nodeById(text)) return text
    const matches = this.nodes.filter((node) => node.title === text)
    if (matches.length === 1) return matches[0].id
    if (matches.length > 1) throw problem(line, col, `Ambiguous node title ${JSON.stringify(text)}.`)
    if (allowMissing) return ''
    throw problem(line, col, `Unresolved reference ${JSON.stringify(text)}.`)
  }

  asAgentIds(value, line, col) {
    const id = this.idFromValue(value, line, col, false)
    const node = this.nodeById(id)
    if (node?.type === 'agent') return [id]
    const writers = this.edges.filter((edge) => edge.role === 'target' && edge.to === id && this.nodeById(edge.from)?.type === 'agent').map((edge) => edge.from)
    if (writers.length >= 1) return writers
    throw problem(line, col, `workers entry ${JSON.stringify(id)} does not resolve to an agent.`)
  }

  asReviewIds(value, line, col) {
    const id = this.idFromValue(value, line, col, false)
    const node = this.nodeById(id)
    if (node?.type !== 'agent') return [id]
    const targets = this.edges.filter((edge) => edge.role === 'target' && edge.from === id).map((edge) => edge.to)
    if (!targets.length) throw problem(line, col, `reviews agent ${JSON.stringify(id)} has no output.`)
    return targets
  }

  asRecordId(value, line, col) {
    const id = this.idFromValue(value, line, col, false)
    const node = this.nodeById(id)
    if (node?.type === 'record') return id
    if (node?.type === 'agent') {
      const target = this.edges.map((edge) => edge.role === 'target' && edge.from === id ? this.nodeById(edge.to) : null).find((item) => item?.type === 'record')
      if (target) return target.id
    }
    throw problem(line, col, `record ${JSON.stringify(id)} must be a record node.`)
  }

  addEdge(from, to, role, extra, line, col) {
    if (!from || !to) throw problem(line, col, 'Edge is missing an endpoint.')
    if (!ROLES.has(role)) throw problem(line, col, `Invalid edge role ${JSON.stringify(role)}.`)
    if (extra?.type) {
      const declared = this.edgeTypes.find((item) => item.id === extra.type)
      if (!declared) throw problem(line, col, `Unknown edge type ${JSON.stringify(extra.type)}.`)
      if (declared.role !== role) throw problem(line, col, `Edge type ${JSON.stringify(extra.type)} has role ${declared.role}, not ${role}.`)
    }
    if (from === to) throw problem(line, col, `Node ${from} links to itself.`)
    if (this.edges.length >= MAX_EDGES) throw problem(line, col, 'Graph exceeds 12000 edges.')
    const key = this.edgeKey(from, to, role, extra?.type || '')
    if (this.edgeKeys.has(key)) throw problem(line, col, `Duplicate edge ${from} -> ${to} (${role}).`)
    this.edgeKeys.add(key)
    const edge = { from, to, role, line, col }
    if (extra?.type) edge.type = extra.type
    if (role === 'target' && extra?.priority != null) edge.priority = extra.priority
    if (role === 'target' && extra?.loopLimit != null) edge.loopLimit = extra.loopLimit
    this.edges.push(edge)
  }

  edgeKey(from, to, role, type) {
    return `${from}->${to}:${role}:${type || ''}`
  }

  hasEdge(from, to, role, type = '') {
    return this.edgeKeys.has(this.edgeKey(from, to, role, type))
  }

  pushNode(node, line, col) {
    if (this.nodes.length >= MAX_NODES) throw problem(line, col, 'Graph exceeds 2000 nodes.')
    this.nodes.push(node)
  }

  currentRoute() {
    return this.routeStack.reduce((route, frame) => ({ ...route, ...frame }), { ...this.baseRoute })
  }

  allocate(base) {
    let stem = slug(base, 'node')
    if (!ID.test(stem)) stem = 'node'
    stem = stem.slice(0, 80)
    let candidate = stem
    let index = 2
    while (this.ids.has(candidate)) {
      const suffix = `_${index}`
      candidate = `${stem.slice(0, Math.max(1, 80 - suffix.length))}${suffix}`
      index += 1
    }
    this.ids.add(candidate)
    return candidate
  }

  claim(id, line, col) {
    if (typeof id !== 'string' || !ID.test(id)) throw problem(line, col, `Invalid node id ${JSON.stringify(id)}.`)
    if (this.ids.has(id)) throw problem(line, col, `Duplicate node id ${JSON.stringify(id)}.`)
    this.ids.add(id)
    return id
  }

  nodeById(id) {
    return this.nodes.find((node) => node.id === id)
  }

  refOf(ref) {
    const node = this.nodeById(ref.id)
    return { id: ref.id, nodeType: node?.type || ref.nodeType, title: node?.title || ref.title || '' }
  }

  lookup(node) {
    if (String(node.id).startsWith('__')) throw problem(node.line, node.col, 'Dunder names are not allowed.')
    if (!this.env.has(node.id)) throw problem(node.line, node.col, `Undefined name ${node.id}.`)
    return this.env.get(node.id)
  }

  assignHint(target) {
    if (!target) return null
    if (target.kind === 'Name') return { names: [target.id] }
    if (target.kind === 'Tuple' || target.kind === 'List') {
      const names = []
      for (const elt of target.elts || []) {
        if (elt.kind === 'Starred' && elt.value?.kind === 'Name') names.push(elt.value.id)
        else if (elt.kind === 'Name') names.push(elt.id)
        else return null
      }
      return { names }
    }
    return null
  }

  bind(target, value) {
    if (!target?.kind) throw problem(1, 0, 'Invalid assignment target.')
    if (String(target.id || '').startsWith('__') || String(target.attr || '').startsWith('__')) {
      throw problem(target.line, target.col, 'Dunder assignment is not allowed.')
    }
    if (target.kind === 'Name') {
      this.env.set(target.id, materializeValue(this, value, target.id))
      return
    }
    if (target.kind === 'Tuple' || target.kind === 'List') {
      if (!Array.isArray(value)) throw problem(target.line, target.col, 'Cannot unpack a non-list.')
      const slots = this.distribute(target.elts || [], value, target.line, target.col)
      for (let index = 0; index < target.elts.length; index += 1) {
        const elt = target.elts[index]
        if (elt.kind === 'Starred') this.bind(elt.value, slots[index])
        else this.bind(elt, slots[index])
      }
      return
    }
    throw problem(target.line, target.col, `Unsupported assignment target ${target.kind}.`)
  }

  distribute(elts, values, line, col) {
    const star = elts.findIndex((elt) => elt.kind === 'Starred')
    if (star === -1) {
      if (elts.length !== values.length) throw problem(line, col, `Expected ${elts.length} values to unpack, received ${values.length}.`)
      return values
    }
    if (elts.filter((elt) => elt.kind === 'Starred').length > 1) throw problem(line, col, 'Only one starred assignment target is allowed.')
    const head = values.slice(0, star)
    const tailCount = elts.length - star - 1
    if (values.length < elts.length - 1) throw problem(line, col, 'Not enough values to unpack.')
    const middle = values.slice(star, values.length - tailCount)
    const tail = values.slice(values.length - tailCount)
    return [...head, middle, ...tail]
  }
}

async function parsePython(source, filename) {
  if (typeof source !== 'string') throw problem(1, 0, 'Python DSL source must be text.')
  if (Buffer.byteLength(source) > SOURCE_LIMIT) throw problem(1, 0, 'Python DSL source exceeds 256KB.')
  let stdout = ''
  let stderr = ''
  try {
    const result = await new Promise((resolve, reject) => {
      const child = execFile('python3', ['-I', '-S', PARSER], {
        timeout: 5000,
        maxBuffer: PARSER_LIMIT,
        encoding: 'utf8',
      }, (error, out, err) => {
        stdout = out || ''
        stderr = err || ''
        if (error) reject(Object.assign(error, { stdout, stderr }))
        else resolve({ stdout, stderr })
      })
      child.stdin?.end(source)
    })
    stdout = result.stdout
    stderr = result.stderr
  } catch (error) {
    const where = filename ? ` for ${filename}` : ''
    throw problem(1, 0, `Python parser failed${where}: ${error.stderr || error.message || 'parser failed'}`)
  }
  let payload
  try {
    payload = JSON.parse(stdout)
  } catch {
    const where = filename ? ` for ${filename}` : ''
    throw problem(1, 0, `Python parser returned invalid JSON${where}.`)
  }
  if (!payload?.ok) throw problem(payload?.line, payload?.col, payload?.detail || 'syntax-error')
  return payload.ast
}

export async function compilePythonToOrchestration(source, options = {}) {
  const filename = typeof options?.filename === 'string' ? options.filename : ''
  try {
    const ast = await parsePython(source, filename)
    const compiler = new OrchestrationCompiler({ cwd: options?.cwd })
    compiler.run(ast)
    return { ok: true, orchestration: compiler.finish() }
  } catch (error) {
    return {
      ok: false,
      error: 'python-dsl-error',
      line: error?.line || 1,
      col: error?.col || 0,
      detail: error?.message || 'python-dsl-error',
    }
  }
}
