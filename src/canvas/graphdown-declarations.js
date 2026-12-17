import { getAgentRole } from '../../node-types.js'
import { STRUCTURAL_CONFIG_KEYS } from './declarative-node.js'
import { validSkillSelector } from './type-skills.js'
import {
  ARTIFACTS,
  BASES,
  CARD_ROOTS,
  DISPLAYS,
  EDGE_ROLES,
  FORBIDDEN,
  GROUPS,
  ID,
  LAYOUTS,
  MAX_STRING,
  PACK_ID,
  RESERVED_HINT,
  THINKING,
  TYPE_ID,
  isPlain,
  problem,
  recordDiagnostic,
  suggestCamel,
  suggestKebab,
  titleCase,
} from './graphdown-shared.js'

function camel(key) {
  return String(key).replace(/_([a-zA-Z0-9])/g, (_, char) => char.toUpperCase())
}

export function assertSafe(value, line, col, depth = 0) {
  if (depth > 12 || !value || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    value.forEach((item) => assertSafe(item, line, col, depth + 1))
    return value
  }
  const copy = {}
  for (const key of Object.keys(value)) {
    if (FORBIDDEN.has(key)) throw problem(line, col, `Unsafe key ${JSON.stringify(key)}.`)
    copy[key] = assertSafe(value[key], line, col, depth + 1)
  }
  return copy
}

export function parseJson(text, line, col) {
  let value
  try {
    value = JSON.parse(text, (key, item) => {
      if (FORBIDDEN.has(key)) throw problem(line, col, `Unsafe key ${JSON.stringify(key)}.`)
      return item
    })
  } catch (error) {
    if (error.graphdown) throw error
    throw problem(line, col, `Invalid JSON (${error.message}).`)
  }
  return assertSafe(value, line, col)
}

export function bounded(value, label, line, col) {
  if (typeof value === 'string' && value.length > MAX_STRING) throw problem(line, col, `${label} exceeds ${MAX_STRING} characters.`)
  return value
}

function unquote(text, line, col) {
  if (text.startsWith('"')) return parseJson(text, line, col)
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2) return text.slice(1, -1).replace(/''/g, "'")
  throw problem(line, col, `Invalid quoted string ${text.slice(0, 40)}.`)
}

function parseScalar(raw, line, col) {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null' || text === '~') return null
  if (/^-?\d+$/.test(text)) return Number(text)
  if (text.startsWith('"') || text.startsWith("'")) return unquote(text, line, col)
  if (text.startsWith('[')) return parseInlineList(text, line, col)
  if (text.startsWith('{')) return parseJson(text, line, col)
  return text
}

function splitTop(text) {
  const parts = []
  let start = 0
  let depth = 0
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index).trim())
      start = index + 1
    }
  }
  const last = text.slice(start).trim()
  if (last) parts.push(last)
  return parts
}

export function parseInlineList(text, line, col) {
  const body = text.trim()
  if (!body.startsWith('[') || !body.endsWith(']')) throw problem(line, col, 'Expected a list.')
  const inner = body.slice(1, -1).trim()
  if (!inner) return []
  return splitTop(inner).map((item) => parseScalar(item, line, col))
}

function indentWidth(text, line) {
  if (/^\t/.test(text)) throw problem(line, 0, 'Indent Graphdown frontmatter with spaces.')
  return /^( *)/.exec(text)[1].length
}

function parseBlockList(rows, index, indent) {
  const items = []
  let cursor = index
  while (cursor < rows.length) {
    const row = rows[cursor]
    if (!row.text.trim()) { cursor += 1; continue }
    const width = indentWidth(row.text, row.line)
    if (width < indent) break
    if (width > indent) throw problem(row.line, width, 'Unexpected indentation in frontmatter.')
    const match = /^-(?:\s+(.*))?$/.exec(row.text.trim())
    if (!match) break
    const raw = String(match[1] ?? '').trim()
    if (!raw) throw problem(row.line, width, 'Expected a list item value after "-".')
    items.push(parseScalar(raw, row.line, width + 2))
    cursor += 1
  }
  return { value: items, next: cursor }
}

function parseMapping(rows, index, indent) {
  const value = {}
  let cursor = index
  while (cursor < rows.length) {
    const row = rows[cursor]
    if (!row.text.trim()) { cursor += 1; continue }
    const width = indentWidth(row.text, row.line)
    if (width < indent) break
    if (width > indent) throw problem(row.line, width, 'Unexpected indentation in frontmatter.')
    const split = /^(.*):\s*(.*)$/.exec(row.text.trim())
    if (!split) throw problem(row.line, width, `Expected key: value, received ${JSON.stringify(row.text.trim().slice(0, 80))}.`)
    const key = split[1].trim()
    if (FORBIDDEN.has(key)) throw problem(row.line, width, `Unsafe key ${JSON.stringify(key)}.`)
    if (Object.hasOwn(value, key)) throw problem(row.line, width, `Duplicate frontmatter key ${JSON.stringify(key)}.`)
    if (!split[2].trim()) {
      const next = rows.slice(cursor + 1).find((item) => item.text.trim())
      const nextIndent = next ? indentWidth(next.text, next.line) : -1
      const nextIsList = Boolean(next && /^-(?:\s|$)/.test(next.text.trim()))
      if (next && (nextIndent > width || (nextIndent === width && nextIsList))) {
        const nested = nextIsList
          ? parseBlockList(rows, cursor + 1, nextIndent)
          : parseMapping(rows, cursor + 1, nextIndent)
        value[key] = { value: nested.value, line: row.line, col: width }
        cursor = nested.next
        continue
      }
      value[key] = { value: null, line: row.line, col: width }
      cursor += 1
      continue
    }
    value[key] = { value: parseScalar(split[2], row.line, width), line: row.line, col: width }
    cursor += 1
  }
  return { value, next: cursor }
}

function unwrap(entry) {
  if (entry && typeof entry === 'object' && !Array.isArray(entry) && Object.hasOwn(entry, 'value') && Object.hasOwn(entry, 'line')) return entry.value
  return entry
}

export function needText(value, label, line, col) {
  if (typeof value !== 'string') throw problem(line, col, `${label} must be text.`)
  return bounded(value, label, line, col)
}

function skillNames(value, selector, line, col) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(item))) {
    throw problem(line, col, `Skills for ${JSON.stringify(selector)} must be a list of skill names.`)
  }
  if (value.length > 8) throw problem(line, col, `Selector ${JSON.stringify(selector)} lists ${value.length} skills; the limit is 8.`)
  return [...value]
}

export function readFrontmatter(rows) {
  const parsed = parseMapping(rows, 0, 0)
  const front = { title: '', packs: [], provider: '', model: '', thinking: '', lightProvider: '', lightModel: '', lightThinking: '', loop: 0, autoRun: undefined, skills: null, review: null }
  for (const [key, entry] of Object.entries(parsed.value)) {
    const value = unwrap(entry)
    const line = entry.line
    const col = entry.col
    if (key === 'canvas' || key === 'title') front.title = needText(value, 'canvas', line, col)
    else if (key === 'packs') {
      if (!Array.isArray(value) || value.length > 16 || value.some((item) => typeof item !== 'string' || !PACK_ID.test(item.trim()))) {
        throw problem(line, col, 'packs must be a list of up to 16 skill-pack ids.')
      }
      front.packs = [...new Set(value.map((item) => item.trim()))]
    } else if (key === 'provider') front.provider = needText(value, 'provider', line, col)
    else if (key === 'model') front.model = needText(value, 'model', line, col)
    else if (key === 'thinking') {
      if (typeof value !== 'string' || !THINKING.has(value)) throw problem(line, col, 'thinking must be "", low, medium, high, xhigh, or max.')
      front.thinking = value
    } else if (key === 'light_provider' || key === 'lightProvider') front.lightProvider = needText(value, 'light_provider', line, col)
    else if (key === 'light_model' || key === 'lightModel') front.lightModel = needText(value, 'light_model', line, col)
    else if (key === 'light_thinking' || key === 'lightThinking') {
      if (typeof value !== 'string' || !THINKING.has(value)) throw problem(line, col, 'light_thinking must be "", low, medium, high, xhigh, or max.')
      front.lightThinking = value
    } else if (key === 'loop') {
      if (!Number.isInteger(value) || value < 1 || value > 99) throw problem(line, col, 'loop must be an integer from 1 to 99.')
      front.loop = value
    } else if (key === 'auto_run' || key === 'autoRun') {
      if (typeof value !== 'boolean') throw problem(line, col, 'auto_run must be true or false.')
      front.autoRun = value
    } else if (key === 'skills') {
      if (Array.isArray(value) || !isPlain(value)) throw problem(line, col, 'skills must be a mapping of selectors to skill-name lists, not a list.')
      const map = {}
      for (const selector of Object.keys(value)) {
        const item = value[selector]
        const at = item && item.line ? item : { line, col }
        if (!validSkillSelector(selector)) throw problem(at.line, at.col, `Invalid skill selector ${JSON.stringify(selector)}. Expected a node type, group:<group>, role:<role>, or team:<id>.`)
        map[selector] = skillNames(unwrap(item), selector, at.line, at.col)
      }
      front.skills = Object.keys(map).length ? map : null
    } else if (key === 'review_loop' || key === 'reviewLoop') {
      if (!isPlain(value)) throw problem(line, col, 'review_loop must be a mapping with max_rounds, workers, reviews, record, and require_acceptance.')
      const review = { maxRounds: 0, workers: null, reviews: null, record: '', requireAcceptance: false, line, col }
      for (const [name, item] of Object.entries(value)) {
        const listed = unwrap(item)
        const at = item && item.line ? item : { line, col }
        if (name === 'max_rounds' || name === 'maxRounds') {
          if (!Number.isInteger(listed) || listed < 1 || listed > 99) throw problem(at.line, at.col, 'review_loop max_rounds must be an integer from 1 to 99.')
          review.maxRounds = listed
        } else if (name === 'workers' || name === 'reviews') {
          if (!Array.isArray(listed) || listed.some((id) => typeof id !== 'string' || !ID.test(id))) throw problem(at.line, at.col, `review_loop ${name} must be a list of node ids.`)
          review[name] = [...listed]
        } else if (name === 'record') review.record = needText(listed, 'record', at.line, at.col)
        else if (name === 'require_acceptance' || name === 'requireAcceptance') {
          if (typeof listed !== 'boolean') throw problem(at.line, at.col, 'require_acceptance must be true or false.')
          review.requireAcceptance = listed
        } else throw problem(at.line, at.col, `Unknown review_loop key ${JSON.stringify(name)}.`)
      }
      if (!review.maxRounds || !review.workers || !review.reviews || !review.record) throw problem(line, col, 'review_loop requires max_rounds, workers, reviews, and record.')
      front.review = review
    } else throw problem(line, col, `Unknown frontmatter key ${JSON.stringify(key)}.`)
  }
  if (front.loop && front.review) throw problem(front.review.line, front.review.col, 'Use either loop or review_loop, not both.')
  return front
}

export function tokenize(text, line) {
  const tokens = []
  let index = 0
  const push = (kind, value, col) => tokens.push({ kind, value, line, col })
  while (index < text.length) {
    const char = text[index]
    if (char === ' ' || char === '\t') { index += 1; continue }
    const col = index
    if (text.startsWith('-.feedback.->', index)) { push('arrow', { op: 'feedback' }, col); index += '-.feedback.->'.length; continue }
    if (text.startsWith('-.->', index)) { push('arrow', { op: 'feedback' }, col); index += 4; continue }
    if (text.startsWith('=>', index)) { push('arrow', { op: 'target' }, col); index += 2; continue }
    const typed = /^--([A-Za-z_][A-Za-z0-9_-]*)-->/.exec(text.slice(index))
    if (typed) { push('arrow', { op: 'typed', name: typed[1] }, col); index += typed[0].length; continue }
    if (text.startsWith('->', index)) { push('arrow', { op: 'source' }, col); index += 2; continue }
    if (text.startsWith('..', index)) { push('..', '..', col); index += 2; continue }
    if (char === '"') {
      let cursor = index + 1
      while (cursor < text.length) {
        if (text[cursor] === '\\') { cursor += 2; continue }
        if (text[cursor] === '"') break
        cursor += 1
      }
      if (text[cursor] !== '"') throw problem(line, col, 'Unclosed string.')
      push('string', parseJson(text.slice(index, cursor + 1), line, col), col)
      index = cursor + 1
      continue
    }
    if (char === '#') {
      const color = /^#[0-9A-Fa-f]{6}(?![0-9A-Fa-f])/.exec(text.slice(index))
      if (!color) throw problem(line, col, 'Expected a #RRGGBB color.')
      push('color', color[0], col)
      index += color[0].length
      continue
    }
    if (char === '{') {
      let depth = 0
      let cursor = index
      let quote = ''
      while (cursor < text.length) {
        const next = text[cursor]
        if (quote) {
          if (next === '\\') { cursor += 2; continue }
          if (next === quote) quote = ''
          cursor += 1
          continue
        }
        if (next === '"' || next === "'") quote = next
        else if (next === '{') depth += 1
        else if (next === '}') {
          depth -= 1
          if (depth === 0) { cursor += 1; break }
        }
        cursor += 1
      }
      if (depth !== 0) throw problem(line, col, 'Unclosed JSON object.')
      push('json', parseJson(text.slice(index, cursor), line, col), col)
      index = cursor
      continue
    }
    if (/\d/.test(char)) {
      const leadingId = /^[0-9][A-Za-z0-9_-]*[A-Za-z][A-Za-z0-9_-]*/.exec(text.slice(index))
      if (leadingId) { push('ident', leadingId[0], col); index += leadingId[0].length; continue }
    }
    const number = /^[+-]?\d+(?:\.\d+)?/.exec(text.slice(index))
    if (number && (char === '+' || char === '-' || /\d/.test(char))) { push('number', Number(number[0]), col); index += number[0].length; continue }
    const ident = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(text.slice(index))
    if (ident) { push('ident', ident[0], col); index += ident[0].length; continue }
    const unicodeMark = /^[\p{L}\p{N}_][\p{L}\p{N}_-]*/u.exec(text.slice(index))
    if (unicodeMark) { push('mark', unicodeMark[0], col); index += unicodeMark[0].length; continue }
    if ('()[]{}:,+=.'.includes(char)) { push(char, char, col); index += 1; continue }
    throw problem(line, col, `Unexpected character ${JSON.stringify(char)}.`)
  }
  return tokens
}

export function matching(tokens, index, open, close, line) {
  let depth = 0
  for (let cursor = index; cursor < tokens.length; cursor += 1) {
    if (tokens[cursor].kind === open) depth += 1
    else if (tokens[cursor].kind === close) {
      depth -= 1
      if (depth === 0) return cursor
    }
  }
  throw problem(line, tokens[index]?.col || 0, `Unclosed ${open}${close}.`)
}

export function parseValue(tokens, index, line) {
  const token = tokens[index]
  if (!token) throw problem(line, 0, 'Expected a value.')
  if (token.kind === 'number' && tokens[index + 1]?.kind === '..' && tokens[index + 2]?.kind === 'number') {
    return { value: `${token.value}..${tokens[index + 2].value}`, index: index + 3 }
  }
  if (token.kind === 'string' || token.kind === 'number' || token.kind === 'color' || token.kind === 'json') return { value: token.value, index: index + 1 }
  if (token.kind === 'ident') {
    if (token.value === 'true') return { value: true, index: index + 1 }
    if (token.value === 'false') return { value: false, index: index + 1 }
    if (token.value === 'null') return { value: null, index: index + 1 }
    if (tokens[index + 1]?.kind === '..' && (tokens[index + 2]?.kind === 'number' || tokens[index + 2]?.kind === 'ident')) {
      return { value: `${token.value}..${tokens[index + 2].value}`, index: index + 3 }
    }
    return { value: token.value, index: index + 1 }
  }
  if (token.kind === '[') {
    const values = []
    let cursor = index + 1
    while (tokens[cursor] && tokens[cursor].kind !== ']') {
      if (tokens[cursor].kind === ',') { cursor += 1; continue }
      const item = parseValue(tokens, cursor, line)
      values.push(item.value)
      cursor = item.index
      if (tokens[cursor]?.kind === ',') cursor += 1
    }
    if (tokens[cursor]?.kind !== ']') throw problem(line, token.col, 'Unclosed list.')
    return { value: values, index: cursor + 1 }
  }
  throw problem(line, token.col, `Unexpected ${token.kind}.`)
}

function parseOptionTokens(tokens, line) {
  const flags = []
  const values = {}
  let index = 0
  while (index < tokens.length) {
    if (tokens[index].kind === ',') { index += 1; continue }
    const key = tokens[index]
    if (key?.kind !== 'ident') throw problem(line, key?.col || 0, 'Expected an option name.')
    if (tokens[index + 1]?.kind === '=' || tokens[index + 1]?.kind === ':') {
      const parsed = parseValue(tokens, index + 2, line)
      values[camel(key.value)] = parsed.value
      index = parsed.index
    } else {
      flags.push(key.value)
      index += 1
    }
  }
  return { flags, values }
}

export function parseParen(tokens, index, line) {
  const end = matching(tokens, index, '(', ')', line)
  return { ...parseOptionTokens(tokens.slice(index + 1, end), line), index: end + 1 }
}

export function integerOption(value, min, max, label, line, col) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw problem(line, col, `${label} must be an integer from ${min} to ${max}.`)
  return value
}

function fieldLabel(value, key, line, col) {
  const label = typeof value === 'string' && value ? value : titleCase(key)
  if (!label.trim() || label.length > 80 || /[\u0000-\u001f]/.test(label)) throw problem(line, col, `Invalid label for config field ${JSON.stringify(key)}.`)
  return label.trim()
}

function takeWrapped(text) {
  if (!text.startsWith('(')) return null
  let depth = 0
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return { inner: text.slice(1, index), rest: text.slice(index + 1).trim() }
    }
  }
  return null
}

function parseSchema(text, line, col, depth, budget) {
  const source = text.trim()
  if (!source) throw problem(line, col, 'Expected a field schema.')
  if (depth > 2 || ++budget.fields > 80) throw problem(line, col, 'Config schema exceeds its bounds.')
  const name = /^(string|number|boolean|bool|enum|list|object)\b/.exec(source)
  if (!name) throw problem(line, col, `Invalid field schema ${JSON.stringify(source)}.`)
  const rest = source.slice(name[1].length).trim()
  if (name[1] === 'string') {
    if (!rest) return { kind: 'string' }
    const wrapped = takeWrapped(rest)
    if (!wrapped || wrapped.rest || !/^\d+$/.test(wrapped.inner.trim())) throw problem(line, col, 'string schema is string or string(maxLength).')
    return { kind: 'string', maxLength: integerOption(Number(wrapped.inner.trim()), 1, 65536, 'maxLength', line, col) }
  }
  if (name[1] === 'number') {
    if (!rest) return { kind: 'number' }
    const wrapped = takeWrapped(rest)
    if (!wrapped || wrapped.rest) throw problem(line, col, 'number schema is number or number(min..max).')
    const match = /^([+-]?\d+(?:\.\d+)?)?\.\.([+-]?\d+(?:\.\d+)?)?$/.exec(wrapped.inner.trim())
    if (!match || (match[1] == null && match[2] == null)) throw problem(line, col, 'number bounds must look like 0..100, 0.., or ..100.')
    const schema = { kind: 'number' }
    if (match[1] != null) schema.min = Number(match[1])
    if (match[2] != null) schema.max = Number(match[2])
    if (schema.min != null && schema.max != null && schema.min > schema.max) throw problem(line, col, 'Minimum exceeds maximum.')
    return schema
  }
  if (name[1] === 'boolean' || name[1] === 'bool') {
    if (rest) throw problem(line, col, 'boolean schema does not take arguments.')
    return { kind: 'boolean' }
  }
  if (name[1] === 'enum') {
    const wrapped = takeWrapped(rest)
    if (!wrapped || wrapped.rest) throw problem(line, col, 'enum schema is enum(a, b, c).')
    const values = splitTop(wrapped.inner).map((item) => {
      const value = parseScalar(item, line, col)
      if (typeof value !== 'string' || !value.trim() || value.length > 40 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) throw problem(line, col, `Invalid enum value ${JSON.stringify(value)}.`)
      return value.trim()
    })
    if (values.length < 1 || values.length > 12) throw problem(line, col, 'Enum fields need 1–12 values.')
    if (new Set(values).size !== values.length) throw problem(line, col, 'Duplicate enum value.')
    return { kind: 'enum', values }
  }
  if (name[1] === 'list') {
    const wrapped = takeWrapped(rest)
    if (!wrapped || wrapped.rest) throw problem(line, col, 'list schema is list(item) or list(item, max=32).')
    const parts = splitTop(wrapped.inner)
    if (!parts.length || parts.length > 2) throw problem(line, col, 'list schema accepts an item schema and an optional max.')
    const items = parseSchema(parts[0], line, col, depth + 1, budget)
    let maxItems = 32
    if (parts[1] != null) {
      const max = /^(?:max\s*[:=]\s*)?(\d+)$/.exec(parts[1].trim())
      if (!max) throw problem(line, col, 'list max must be max=N or an integer.')
      maxItems = integerOption(Number(max[1]), 1, 128, 'maxItems', line, col)
    }
    return { kind: 'list', items, maxItems }
  }
  const wrapped = takeWrapped(rest)
  if (!wrapped || wrapped.rest) throw problem(line, col, 'object schema is object(key: schema, ...).')
  const fields = splitTop(wrapped.inner).map((part) => parseSchemaField(part, line, col, depth + 1, budget))
  if (fields.length > 40) throw problem(line, col, 'Expected at most 40 config fields.')
  if (new Set(fields.map((field) => field.key)).size !== fields.length) throw problem(line, col, 'Duplicate field key.')
  return { kind: 'object', fields }
}

function parseKeyHead(text, line, col) {
  let index = 0
  const segments = []
  const source = text.trim()
  while (index < source.length) {
    const match = /^[A-Za-z_][A-Za-z0-9_]{0,40}/.exec(source.slice(index))
    if (!match) break
    const key = match[0]
    index += key.length
    let label = ''
    const quoted = /^\s*("(?:\\.|[^"])*"|'(?:\\.|[^'])*')/.exec(source.slice(index))
    if (quoted) { label = unquote(quoted[1], line, col); index += quoted[0].length }
    segments.push({ key, label })
    const dot = /^\s*\./.exec(source.slice(index))
    if (!dot) break
    index += dot[0].length
  }
  if (!segments.length) throw problem(line, col, `Expected a field key in ${JSON.stringify(source.slice(0, 80))}.`)
  return { segments, rest: source.slice(index).trim() }
}

function parseSchemaField(text, line, col, depth, budget) {
  const path = parseKeyHead(text, line, col)
  if (path.segments.length !== 1 || !path.rest.startsWith(':')) throw problem(line, col, `Object fields use key: schema, not ${JSON.stringify(text)}.`)
  const segment = path.segments[0]
  if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(segment.key) || FORBIDDEN.has(segment.key)) throw problem(line, col, `Invalid config field key ${JSON.stringify(segment.key)}.`)
  return { key: segment.key, label: fieldLabel(segment.label, segment.key, line, col), ...parseSchema(path.rest.slice(1), line, col, depth, budget) }
}

function splitView(text) {
  let depth = 0
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
    else if (depth === 0 && text.startsWith('->', index)) return { left: text.slice(0, index).trim(), right: text.slice(index + 2).trim() }
  }
  return { left: text.trim(), right: '' }
}

function colonAt(text) {
  let depth = 0
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(' || char === '[') depth += 1
    else if (char === ')' || char === ']') depth -= 1
    else if (char === ':' && depth === 0) return index
  }
  return -1
}

function parseViewTail(text, fallback, line, col) {
  const match = /^([A-Za-z]+)\s*(.*)$/.exec(text.trim())
  if (!match || !DISPLAYS.has(match[1])) throw problem(line, col, `Unknown card display ${JSON.stringify(match?.[1] || text)}.`)
  const raw = match[2].trim()
  const label = raw ? unquote(raw, line, col) : fallback
  if (typeof label !== 'string' || !label.trim() || label.length > 80 || /[\u0000-\u001f]/.test(label)) throw problem(line, col, 'Card labels must be visible text of at most 80 characters.')
  return { display: match[1], label: label.trim() }
}

function addCard(type, path, display, label, line, col) {
  const key = `${path.join('.')}:${display}`
  if (type.seenCards.has(key)) return
  if (display === 'kv' && type.seenKv.has(path.join('.'))) return
  if (type.cards.length >= 8) {
    if (!type.cardLimitReported) {
      type.cardLimitReported = true
      throw problem(line, col, `A card accepts at most 8 views (type ${JSON.stringify(type.id)}; omit "-> display" on data-only fields or bind a parent object with "data.<group> -> kv").`)
    }
    return
  }
  if (display === 'kv') type.seenKv.add(path.join('.'))
  type.cards.push({ label, path, display })
  type.seenCards.add(key)
}

function placeField(fields, segments, schema, line, col) {
  let list = fields
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index]
    if (FORBIDDEN.has(segment.key)) throw problem(line, col, `Unsafe or invalid config field key ${JSON.stringify(segment.key)} (cannot use __proto__, prototype, or constructor).`)
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(segment.key)) throw problem(line, col, `Invalid config field key ${JSON.stringify(segment.key)} (use camelCase or snake_case like ${JSON.stringify(suggestCamel(segment.key))}; letters, digits, and underscores only).`)
    let parent = list.find((field) => field.key === segment.key)
    if (!parent) {
      parent = { key: segment.key, label: fieldLabel(segment.label, segment.key, line, col), kind: 'object', fields: [] }
      list.push(parent)
    }
    if (parent.kind !== 'object') throw problem(line, col, `Field ${JSON.stringify(segment.key)} is not an object.`)
    if (segment.label) parent.label = fieldLabel(segment.label, segment.key, line, col)
    list = parent.fields
  }
  const leaf = segments.at(-1)
  if (FORBIDDEN.has(leaf.key)) throw problem(line, col, `Unsafe or invalid config field key ${JSON.stringify(leaf.key)} (cannot use __proto__, prototype, or constructor).`)
  if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(leaf.key)) throw problem(line, col, `Unsafe or invalid config field key ${JSON.stringify(leaf.key)} (use camelCase or snake_case like ${JSON.stringify(suggestCamel(leaf.key))}; letters, digits, and underscores only).`)
  if (segments.length === 1 && STRUCTURAL_CONFIG_KEYS.has(leaf.key)) throw problem(line, col, `Config field key ${JSON.stringify(leaf.key)} is reserved at the top level. ${RESERVED_HINT}`)
  if (list.some((field) => field.key === leaf.key)) throw problem(line, col, `Duplicate field key ${JSON.stringify(leaf.key)}.`)
  list.push({ key: leaf.key, label: fieldLabel(leaf.label, leaf.key, line, col), ...schema })
}

function parseTypeLine(type, text, line, col, budget) {
  const trimmed = text.trim()
  if (!trimmed) return
  const viewed = splitView(trimmed)
  const colon = colonAt(viewed.left)
  if (colon < 0) {
    if (!viewed.right) throw problem(line, col, `Expected a schema or a card view, received ${JSON.stringify(trimmed)}.`)
    const path = viewed.left.split('.').map((part) => part.trim()).filter(Boolean)
    if (path.length < 1 || path.length > 5 || !CARD_ROOTS.has(path[0]) || path.some((part) => !/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(part) || FORBIDDEN.has(part))) {
      throw problem(line, col, `Invalid card path ${JSON.stringify(viewed.left)}.`)
    }
    const view = parseViewTail(viewed.right, titleCase(path.at(-1)), line, col)
    addCard(type, path, view.display, view.label, line, col)
    return
  }
  const head = parseKeyHead(viewed.left.slice(0, colon), line, col)
  if (head.rest) throw problem(line, col, `Unexpected ${JSON.stringify(head.rest)} after field key.`)
  const body = viewed.left.slice(colon + 1).trim()
  if (head.segments.length === 1 && head.segments[0].key === 'defaults' && body.startsWith('{')) {
    const defaults = parseJson(body, line, col)
    if (!isPlain(defaults)) throw problem(line, col, 'defaults must be a JSON object.')
    type.defaults = defaults
    return
  }
  const schema = parseSchema(body, line, col, head.segments.length > 1 ? 1 : 0, budget)
  placeField(type.fields, head.segments, schema, line, col)
  if (!viewed.right) return
  const cardPath = viewed.right.trim().startsWith('kv') && head.segments.length > 1
    ? ['data', ...head.segments.slice(0, -1).map((segment) => segment.key)]
    : ['data', ...head.segments.map((segment) => segment.key)]
  if (cardPath.length > 5) throw problem(line, col, 'Card paths can contain at most 5 segments.')
  const view = parseViewTail(viewed.right, titleCase(cardPath.at(-1)), line, col)
  addCard(type, cardPath, view.display, view.label, line, col)
}

function parseTypeHeader(header, line) {
  const tokens = tokenize(header.replace(/^\-\s*/, '').replace(/:\s*$/, ''), line)
  if (tokens[0]?.kind !== 'ident') throw problem(line, tokens[0]?.col || 0, `Invalid node type id ${JSON.stringify(tokens[0]?.value)}.`)
  if (!TYPE_ID.test(tokens[0].value)) throw problem(line, tokens[0].col, `Invalid node type id ${JSON.stringify(tokens[0].value)}: must be lowercase kebab-case (a-z, 0-9, -), e.g. ${JSON.stringify(suggestKebab(tokens[0].value))}.`)
  if (ARTIFACTS.has(tokens[0].value) || tokens[0].value === 'agent' || tokens[0].value === 'lead') throw problem(line, tokens[0].col, `Node type ${JSON.stringify(tokens[0].value)} is reserved by a built-in type.`)
  const type = { id: tokens[0].value, group: 'text', title: titleCase(tokens[0].value), fields: [], cards: [], seenCards: new Set(), seenKv: new Set(), line, col: tokens[0].col }
  let index = 1
  if (tokens[index]?.kind === '[') {
    const end = matching(tokens, index, '[', ']', line)
    let group = ''
    for (const token of tokens.slice(index + 1, end)) {
      if (token.kind === ',') continue
      if (token.kind === 'color') {
        if (type.accent) throw problem(line, token.col, 'Only one accent color is allowed.')
        type.accent = token.value
      } else if (token.kind === 'ident' && GROUPS.has(token.value) && !group) group = token.value
      else if (token.kind === 'ident' || token.kind === 'string' || token.kind === 'mark') {
        const mark = String(token.value).trim()
        if (!mark || mark.length > 8 || /[\u0000-\u001f\u007f-\u009f]/.test(mark)) throw problem(line, token.col, 'appearance.mark must be 1–8 visible characters.')
        if (type.mark) throw problem(line, token.col, 'Only one mark is allowed.')
        type.mark = mark
      } else throw problem(line, token.col, 'Type brackets accept group, #RRGGBB, and a mark.')
    }
    if (group) type.group = group
    index = end + 1
  }
  if (tokens[index]?.kind === 'string') { type.title = bounded(tokens[index].value, 'title', line, tokens[index].col); index += 1 }
  if (tokens[index]?.kind === '(') {
    const parsed = parseParen(tokens, index, line)
    index = parsed.index
    for (const [key, value] of Object.entries(parsed.values)) {
      if (key === 'layout') {
        if (!LAYOUTS.has(value)) throw problem(line, 0, 'layout must be stack, grid, or conversation.')
        type.layout = value
      } else if (key === 'autoRun') {
        if (typeof value !== 'boolean') throw problem(line, 0, 'auto_run must be true or false.')
        type.autoRun = value
      } else if (key === 'executor') {
        if (typeof value !== 'string' || !TYPE_ID.test(value)) throw problem(line, 0, `Invalid executor ${JSON.stringify(value)}.`)
        type.executor = value
      } else if (key === 'script') {
        if (!isPlain(value)) throw problem(line, 0, 'script must be a JSON object.')
        type.script = assertSafe(value, line, 0)
      } else if (key === 'skills') type.skills = skillNames(value, type.id, line, 0)
      else if (key === 'defaults') {
        if (!isPlain(value)) throw problem(line, 0, 'defaults must be a JSON object.')
        type.defaults = assertSafe(value, line, 0)
      } else throw problem(line, 0, `Unknown type option ${JSON.stringify(key)}.`)
    }
  }
  if (index < tokens.length) throw problem(line, tokens[index].col, 'Unexpected token in type header.')
  return type
}

function finishType(state, type) {
  if (state.nodeTypes.some((item) => item.id === type.id)) throw problem(type.line, type.col, `Duplicate node type ${JSON.stringify(type.id)}.`)
  const item = { id: type.id, group: type.group, title: fieldLabel(type.title, type.id, type.line, type.col) }
  if (typeof type.autoRun === 'boolean') item.autoRun = type.autoRun
  if (type.executor) item.executor = type.executor
  if (type.script) item.script = type.script
  if (type.accent || type.mark) item.appearance = { ...(type.accent ? { accent: type.accent } : {}), ...(type.mark ? { mark: type.mark } : {}) }
  if (type.skills) item.skills = type.skills
  if (type.defaults) item.defaults = type.defaults
  if (type.fields.length) item.configFields = type.fields
  if (type.cards.length || type.layout === 'conversation') item.card = { version: 1, layout: type.layout || 'stack', fields: type.cards.map(({ label, path, display }) => ({ label, path, display })) }
  else if (type.layout && type.layout !== 'stack') throw problem(type.line, type.col, `Card layout ${JSON.stringify(type.layout)} needs 1–8 views.`)
  state.nodeTypes.push(item)
  state.origins.set(type.id, { line: type.line, col: type.col })
}

export function readEntries(rows) {
  const entries = []
  let index = 0
  while (index < rows.length) {
    if (!rows[index].text.trim()) { index += 1; continue }
    if (!/^\s*-\s+/.test(rows[index].text)) throw problem(rows[index].line, 0, 'Expected a "- id" declaration.')
    const entry = { header: rows[index].text.trim(), line: rows[index].line, col: Math.max(0, rows[index].text.indexOf('-')), body: [] }
    index += 1
    while (index < rows.length) {
      if (!rows[index].text.trim()) { entry.body.push(rows[index]); index += 1; continue }
      if (!/^\s/.test(rows[index].text)) break
      entry.body.push(rows[index])
      index += 1
    }
    while (entry.body.length && !entry.body.at(-1).text.trim()) entry.body.pop()
    entries.push(entry)
  }
  return entries
}

function dedent(rows) {
  const lines = rows.map((row) => row.text)
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines.at(-1).trim()) lines.pop()
  if (!lines.length) return ''
  const width = Math.min(...lines.filter((item) => item.trim()).map((item) => /^( *)/.exec(item)[1].length))
  return lines.map((item) => item.slice(width)).join('\n')
}

export function parseEdgeEntry(state, entry) {
  const match = /^([A-Za-z0-9_-]+)\s*:\s*([A-Za-z0-9_-]+)([\s\S]*)$/.exec(entry.header.replace(/^\-\s*/, ''))
  if (!match) throw problem(entry.line, entry.col, 'Edge types look like "- id: role [#RRGGBB, solid] \\"Label\\"."')
  const [, id, role, rest] = match
  if (!TYPE_ID.test(id)) throw problem(entry.line, entry.col, `Edge type id ${JSON.stringify(id)} must be lowercase kebab-case (a-z, 0-9, -), e.g. ${JSON.stringify(suggestKebab(id))}.`)
  if (EDGE_ROLES.has(id)) throw problem(entry.line, entry.col, `Edge type ${JSON.stringify(id)} uses a reserved role id.`)
  if (!EDGE_ROLES.has(role)) throw problem(entry.line, entry.col, `Edge role ${JSON.stringify(role)} must be one of ${[...EDGE_ROLES].join(', ')}.`)
  const tokens = tokenize(rest, entry.line)
  let label = titleCase(id)
  let accent = ''
  let pattern = ''
  let index = 0
  if (tokens[index]?.kind === '[') {
    const end = matching(tokens, index, '[', ']', entry.line)
    for (const token of tokens.slice(index + 1, end)) {
      if (token.kind === ',') continue
      if (token.kind === 'color') accent = token.value
      else if (token.kind === 'ident' && ['solid', 'dashed', 'dotted'].includes(token.value)) pattern = token.value
      else throw problem(entry.line, token.col, 'Edge brackets accept #RRGGBB and solid, dashed, or dotted.')
    }
    index = end + 1
  }
  if (tokens[index]?.kind === 'string') { label = tokens[index].value; index += 1 }
  if (index < tokens.length) throw problem(entry.line, tokens[index].col, 'Unexpected token in edge type.')
  if (entry.body.some((row) => row.text.trim())) throw problem(entry.line, entry.col, 'Edge types do not take a body.')
  if (state.edgeTypes.some((item) => item.id === id)) throw problem(entry.line, entry.col, `Duplicate edge type ${JSON.stringify(id)}.`)
  const item = { id, label: fieldLabel(label, id, entry.line, entry.col), role }
  if (accent) item.accent = accent
  if (pattern) item.pattern = pattern
  state.edgeTypes.push(item)
  state.origins.set(id, { line: entry.line, col: entry.col })
}

export function parseRoleEntry(state, entry) {
  const match = /^([A-Za-z0-9_-]+)\s*<\s*([A-Za-z0-9_-]+)([\s\S]*)$/.exec(entry.header.replace(/^\-\s*/, '').replace(/:\s*$/, ''))
  if (!match) throw problem(entry.line, entry.col, 'Roles look like "- id < base [tool, tool] \\"Label\\":".')
  const [, id, base, rest] = match
  if (!TYPE_ID.test(id)) throw problem(entry.line, entry.col, `Agent role id ${JSON.stringify(id)} must be lowercase kebab-case (a-z, 0-9, -), e.g. ${JSON.stringify(suggestKebab(id))}.`)
  if (BASES.has(id)) throw problem(entry.line, entry.col, `Agent role ${JSON.stringify(id)} uses a reserved base id.`)
  if (!BASES.has(base)) throw problem(entry.line, entry.col, `Agent role base ${JSON.stringify(base)} must be writer, planner, reviewer, runner, or developer.`)
  const tokens = tokenize(rest, entry.line)
  let label = titleCase(id)
  let tools
  let mcpTools
  let index = 0
  if (tokens[index]?.kind === '[') {
    const end = matching(tokens, index, '[', ']', entry.line)
    tools = []
    for (const token of tokens.slice(index + 1, end)) {
      if (token.kind === ',') continue
      if (token.kind !== 'ident' && token.kind !== 'string') throw problem(entry.line, token.col, 'Role tools must be names.')
      tools.push(String(token.value))
    }
    const allowed = getAgentRole(base)?.tools || []
    const rejected = tools.filter((tool) => !allowed.includes(tool))
    if (rejected.length) throw problem(entry.line, entry.col, `Tool ${JSON.stringify(rejected[0])} is not allowed by base role ${JSON.stringify(base)} (allowed: ${allowed.join(', ')}${rejected.includes('team_post') ? '; team_post is granted automatically to @team members' : ''}).`)
    index = end + 1
  }
  if (tokens[index]?.kind === '(') {
    const parsed = parseParen(tokens, index, entry.line)
    const rawMcp = parsed.values.mcp ?? parsed.values.mcpTools
    if (rawMcp !== undefined) {
      if (!Array.isArray(rawMcp) || rawMcp.some((item) => typeof item !== 'string')) throw problem(entry.line, entry.col, 'Role mcp must be a list of tool names.')
      mcpTools = rawMcp.map((item) => String(item))
    }
    index = parsed.index
  }
  if (tokens[index]?.kind === 'string') { label = tokens[index].value; index += 1 }
  if (index < tokens.length) throw problem(entry.line, tokens[index].col, 'Unexpected token in agent role.')
  if (state.agentRoles.some((item) => item.id === id)) throw problem(entry.line, entry.col, `Duplicate agent role ${JSON.stringify(id)}.`)
  const instructions = bounded(dedent(entry.body), 'instructions', entry.line, entry.col)
  if (instructions.length > 8000) throw problem(entry.line, entry.col, 'Role instructions exceed 8000 characters.')
  const item = { id, label: fieldLabel(label, id, entry.line, entry.col), base, instructions }
  if (tools) item.tools = tools
  if (mcpTools?.length) item.mcpTools = mcpTools
  state.agentRoles.push(item)
  state.origins.set(id, { line: entry.line, col: entry.col })
}

export function parseTypes(state, rows) {
  let entries
  try { entries = readEntries(rows) }
  catch (error) { recordDiagnostic(state, error); return }
  for (const entry of entries) {
    let type
    try { type = parseTypeHeader(entry.header, entry.line) }
    catch (error) { recordDiagnostic(state, error); continue }
    const budget = { fields: 0 }
    for (const row of entry.body) {
      if (!row.text.trim()) continue
      try { parseTypeLine(type, row.text, row.line, Math.max(0, row.text.search(/\S/)), budget) }
      catch (error) { recordDiagnostic(state, error) }
    }
    try { finishType(state, type) }
    catch (error) { recordDiagnostic(state, error) }
  }
}
