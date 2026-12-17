const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor'])
const ROOT_FIELDS = new Set(['status', 'body', 'prompt', 'data', 'output', 'error', 'title'])
const IDENT = /^[A-Za-z_][A-Za-z0-9_-]*$/
const MAX_LENGTH = 400
const MAX_TOKENS = 128
const MAX_DEPTH = 24

function tokenize(source) {
  const tokens = []
  let index = 0
  while (index < source.length) {
    const ch = source[index]
    if (/\s/.test(ch)) { index += 1; continue }
    if (tokens.length >= MAX_TOKENS) return { ok: false, error: 'condition-too-complex', detail: 'Condition expression exceeds token limit.' }
    const two = source.slice(index, index + 2)
    if (['&&', '||', '==', '!=', '>=', '<='].includes(two)) {
      tokens.push({ kind: 'op', value: two })
      index += 2
      continue
    }
    if ('!()<>,[].'.includes(ch)) {
      tokens.push({ kind: ch === '!' || ch === '<' || ch === '>' ? 'op' : ch, value: ch })
      index += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      let end = index + 1
      let text = ''
      let closed = false
      while (end < source.length) {
        if (source[end] === '\\' && end + 1 < source.length) {
          const esc = source[end + 1]
          text += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc
          end += 2
          continue
        }
        if (source[end] === ch) { closed = true; end += 1; break }
        text += source[end]
        end += 1
      }
      if (!closed) return { ok: false, error: 'condition-syntax', detail: 'Unterminated string literal in condition.' }
      tokens.push({ kind: 'string', value: text })
      index = end
      continue
    }
    const num = /^-?\d+(?:\.\d+)?/.exec(source.slice(index))
    if (num && (num[0][0] !== '-' || !tokens.length || ['op', '(', '[', ','].includes(tokens.at(-1).kind))) {
      tokens.push({ kind: 'number', value: Number(num[0]) })
      index += num[0].length
      continue
    }
    const word = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(source.slice(index))
    if (word) {
      const value = word[0]
      if (value === 'true' || value === 'false') tokens.push({ kind: 'boolean', value: value === 'true' })
      else if (value === 'null') tokens.push({ kind: 'null', value: null })
      else if (value === 'in' || value === 'not' || value === 'and' || value === 'or') tokens.push({ kind: 'kw', value })
      else tokens.push({ kind: 'ident', value })
      index += value.length
      continue
    }
    return { ok: false, error: 'condition-syntax', detail: `Unexpected character ${JSON.stringify(ch)} in condition.` }
  }
  return { ok: true, tokens }
}

export function parseCondition(expr) {
  if (typeof expr !== 'string' || !expr.trim()) return { ok: false, error: 'condition-empty', detail: 'Condition cannot be empty.' }
  if (expr.length > MAX_LENGTH) return { ok: false, error: 'condition-too-long', detail: `Condition exceeds ${MAX_LENGTH} characters.` }
  const lexed = tokenize(expr.trim())
  if (!lexed.ok) return lexed
  const tokens = lexed.tokens
  const refs = new Set()
  let pos = 0

  const peek = (offset = 0) => tokens[pos + offset]
  const fail = (detail) => ({ ok: false, error: 'condition-syntax', detail })

  function parseOr(depth) {
    if (depth > MAX_DEPTH) return fail('Condition nesting exceeds limit.')
    let left = parseAnd(depth + 1)
    if (!left.ok) return left
    while (peek()?.kind === 'op' && peek().value === '||' || peek()?.kind === 'kw' && peek().value === 'or') {
      pos += 1
      const right = parseAnd(depth + 1)
      if (!right.ok) return right
      left = { ok: true, node: { kind: 'or', left: left.node, right: right.node } }
    }
    return left
  }

  function parseAnd(depth) {
    if (depth > MAX_DEPTH) return fail('Condition nesting exceeds limit.')
    let left = parseNot(depth + 1)
    if (!left.ok) return left
    while (peek()?.kind === 'op' && peek().value === '&&' || peek()?.kind === 'kw' && peek().value === 'and') {
      pos += 1
      const right = parseNot(depth + 1)
      if (!right.ok) return right
      left = { ok: true, node: { kind: 'and', left: left.node, right: right.node } }
    }
    return left
  }

  function parseNot(depth) {
    if (depth > MAX_DEPTH) return fail('Condition nesting exceeds limit.')
    if (peek()?.kind === 'op' && peek().value === '!' || peek()?.kind === 'kw' && peek().value === 'not' && peek(1)?.value !== 'in') {
      pos += 1
      const inner = parseNot(depth + 1)
      if (!inner.ok) return inner
      return { ok: true, node: { kind: 'not', inner: inner.node } }
    }
    return parseCmp(depth + 1)
  }

  function parseCmp(depth) {
    const left = parsePrimary(depth + 1)
    if (!left.ok) return left
    const next = peek()
    if (next?.kind === 'op' && ['==', '!=', '>', '>=', '<', '<='].includes(next.value)) {
      pos += 1
      const right = parsePrimary(depth + 1)
      if (!right.ok) return right
      return { ok: true, node: { kind: 'cmp', op: next.value, left: left.node, right: right.node } }
    }
    if (next?.kind === 'kw' && next.value === 'in') {
      pos += 1
      const right = parsePrimary(depth + 1)
      if (!right.ok) return right
      return { ok: true, node: { kind: 'cmp', op: 'in', left: left.node, right: right.node } }
    }
    if (next?.kind === 'kw' && next.value === 'not' && peek(1)?.kind === 'kw' && peek(1).value === 'in') {
      pos += 2
      const right = parsePrimary(depth + 1)
      if (!right.ok) return right
      return { ok: true, node: { kind: 'cmp', op: 'not-in', left: left.node, right: right.node } }
    }
    return left
  }

  function parsePrimary(depth) {
    if (depth > MAX_DEPTH) return fail('Condition nesting exceeds limit.')
    const token = peek()
    if (!token) return fail('Unexpected end of condition.')
    if (token.kind === '(') {
      pos += 1
      const inner = parseOr(depth + 1)
      if (!inner.ok) return inner
      if (peek()?.kind !== ')') return fail('Missing closing ) in condition.')
      pos += 1
      return inner
    }
    if (token.kind === '[') {
      pos += 1
      const items = []
      while (peek() && peek().kind !== ']') {
        const item = parsePrimary(depth + 1)
        if (!item.ok) return item
        if (item.node.kind !== 'literal') return fail('Condition list items must be literals.')
        items.push(item.node.value)
        if (items.length > 32) return fail('Condition list exceeds 32 items.')
        if (peek()?.kind === ',') { pos += 1; continue }
        break
      }
      if (peek()?.kind !== ']') return fail('Missing closing ] in condition list.')
      pos += 1
      return { ok: true, node: { kind: 'list', items } }
    }
    if (['string', 'number', 'boolean', 'null'].includes(token.kind)) {
      pos += 1
      return { ok: true, node: { kind: 'literal', value: token.value } }
    }
    if (token.kind === 'ident') {
      const nodeId = token.value
      if (!IDENT.test(nodeId) || FORBIDDEN.has(nodeId)) return fail(`Unsafe node reference ${JSON.stringify(nodeId)}.`)
      pos += 1
      const segments = []
      while (peek()?.kind === '.') {
        pos += 1
        const seg = peek()
        if (!seg || !['ident', 'kw'].includes(seg.kind)) return fail('Expected field name after "." in condition.')
        if (FORBIDDEN.has(seg.value)) return fail(`Unsafe field ${JSON.stringify(seg.value)} in condition.`)
        segments.push(seg.value)
        pos += 1
      }
      if (!segments.length || !ROOT_FIELDS.has(segments[0])) {
        return fail(`Reference "${nodeId}${segments.length ? `.${segments.join('.')}` : ''}" must access one of: ${[...ROOT_FIELDS].join(', ')}.`)
      }
      refs.add(nodeId)
      return { ok: true, node: { kind: 'ref', nodeId, segments } }
    }
    return fail(`Unexpected token ${JSON.stringify(token.value)} in condition.`)
  }

  const parsed = parseOr(0)
  if (!parsed.ok) return parsed
  if (pos !== tokens.length) return fail(`Unexpected trailing token ${JSON.stringify(tokens[pos].value)} in condition.`)
  return { ok: true, ast: parsed.node, refs: [...refs] }
}

export function conditionRefs(expr) {
  if (typeof expr !== 'string' || !expr.trim()) return []
  const parsed = parseCondition(expr)
  return parsed.ok ? parsed.refs : []
}

export function validateCondition(expr, knownNodeIds = null, ownerId = '') {
  if (expr === undefined || expr === null || expr === '') return { ok: true, refs: [] }
  const parsed = parseCondition(expr)
  if (!parsed.ok) return parsed
  if (knownNodeIds) {
    const missing = parsed.refs.find((id) => !knownNodeIds.has(id))
    if (missing) return { ok: false, error: 'condition-missing-node', detail: `Condition references unknown node ${JSON.stringify(missing)}.` }
  }
  if (ownerId && parsed.refs.includes(ownerId)) {
    return { ok: false, error: 'condition-self-reference', detail: `Condition on "${ownerId}" cannot reference itself.` }
  }
  return { ok: true, refs: parsed.refs }
}

function readRef(project, nodeId, segments) {
  const node = (project?.nodes || []).find((item) => item.id === nodeId)
  if (!node) return undefined
  let current = node
  for (const segment of segments) {
    if (current == null || typeof current !== 'object' || !Object.hasOwn(current, segment)) return undefined
    current = current[segment]
  }
  return current
}

function evalNode(ast, project) {
  if (ast.kind === 'literal') return ast.value
  if (ast.kind === 'list') return ast.items
  if (ast.kind === 'ref') return readRef(project, ast.nodeId, ast.segments)
  if (ast.kind === 'not') return !evalNode(ast.inner, project)
  if (ast.kind === 'and') return Boolean(evalNode(ast.left, project)) && Boolean(evalNode(ast.right, project))
  if (ast.kind === 'or') return Boolean(evalNode(ast.left, project)) || Boolean(evalNode(ast.right, project))
  if (ast.kind === 'cmp') {
    const left = evalNode(ast.left, project)
    const right = evalNode(ast.right, project)
    if (ast.op === '==') return left === right
    if (ast.op === '!=') return left !== right
    if (ast.op === '>') return typeof left === 'number' && typeof right === 'number' && left > right
    if (ast.op === '>=') return typeof left === 'number' && typeof right === 'number' && left >= right
    if (ast.op === '<') return typeof left === 'number' && typeof right === 'number' && left < right
    if (ast.op === '<=') return typeof left === 'number' && typeof right === 'number' && left <= right
    if (ast.op === 'in') return Array.isArray(right) ? right.includes(left) : typeof right === 'string' && typeof left === 'string' && right.includes(left)
    if (ast.op === 'not-in') return Array.isArray(right) ? !right.includes(left) : typeof right === 'string' && typeof left === 'string' && !right.includes(left)
  }
  return false
}

export function evaluateCondition(expr, project) {
  if (typeof expr !== 'string' || !expr.trim()) return { ok: true, matched: true, refs: [] }
  const parsed = parseCondition(expr)
  if (!parsed.ok) return { ok: false, matched: false, error: parsed.error, detail: parsed.detail, refs: [] }
  return { ok: true, matched: Boolean(evalNode(parsed.ast, project)), refs: parsed.refs }
}
