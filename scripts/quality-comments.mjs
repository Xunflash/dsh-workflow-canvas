import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'espree'
import postcss from 'postcss'
import tokenize from 'postcss/lib/tokenize'
import { parseFragment } from 'parse5'
import { absolute, sourceFiles } from './quality-files.mjs'

function javascript(source, filename) {
  return parse(source, { ecmaVersion: 'latest', sourceType: /^(?:src\/client\/.+|client(?:\.[^.]+)?)\.js$/.test(filename) ? 'script' : 'module', comment: true, tokens: true, range: true, loc: true })
}

function semanticAST(ast) {
  return JSON.stringify(ast, (key, value) => ['comments', 'tokens', 'range', 'loc', 'start', 'end'].includes(key) ? undefined : value)
}

function replaceRanges(source, edits) {
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.replacement + source.slice(edit.end)
  return source
}

function cssTokens(source) {
  const lexer = tokenize(postcss.parse(source, { from: undefined }).source.input)
  const tokens = []
  while (!lexer.endOfFile()) tokens.push(lexer.nextToken())
  return tokens
}

function cssMeaning(tokens) {
  const kept = []
  for (const [type, value] of tokens) {
    if (type === 'comment') continue
    if (type === 'space' && kept.at(-1)?.[0] === 'space') kept.at(-1)[1] += value
    else kept.push([type, value])
  }
  return kept
}

function cleanCSS(source) {
  const tokens = cssTokens(source)
  const findings = tokens.filter(([type]) => type === 'comment').map(([, , start, end]) => ({ start, end: end + 1, kind: 'CSS comment', replacement: '' }))
  const code = replaceRanges(source, findings)
  if (findings.length) assert.deepEqual(cssMeaning(cssTokens(code)), cssMeaning(tokens), 'CSS comment removal changes token boundaries; review this asset manually')
  return { code, findings, unsupported: [] }
}

function cleanHandler(source) {
  const prefix = 'function handler(event) {\n'
  const suffix = '\n}'
  const result = cleanJavaScript(prefix + source + suffix, 'client.js')
  return { code: result.code.slice(prefix.length, -suffix.length), findings: result.findings }
}

function cleanHTMLAttribute(attribute, location, source) {
  const cleaned = attribute.name === 'style' ? cleanCSS(attribute.value) : cleanHandler(attribute.value)
  if (!cleaned.findings.length) return null
  const raw = source.slice(location.startOffset, location.endOffset)
  const match = /^([^\s=]+\s*=\s*)(["']?)/.exec(raw)
  assert.ok(match, 'Cannot locate the HTML attribute value safely')
  const quote = match[2] || '"'
  const escaped = cleaned.code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(quote === '"' ? /"/g : /'/g, quote === '"' ? '&quot;' : '&#39;')
  return { start: location.startOffset, end: location.endOffset, kind: `HTML ${attribute.name} attribute (${cleaned.findings.length} comments)`, replacement: match[1] + quote + escaped + quote }
}

function cleanHTML(source) {
  const findings = []
  const unsupported = []
  function visit(node) {
    const location = node.sourceCodeLocation
    if (node.nodeName === '#comment' && location) findings.push({ start: location.startOffset, end: location.endOffset, kind: 'HTML comment', replacement: '' })
    for (const attribute of node.attrs || []) {
      const attributeLocation = location?.attrs?.[attribute.name]
      if (!attributeLocation || !['style', 'onclick'].includes(attribute.name)) continue
      const finding = cleanHTMLAttribute(attribute, attributeLocation, source)
      if (finding) findings.push(finding)
    }
    if (['style', 'script'].includes(node.tagName) && location?.startTag && location?.endTag) {
      const start = location.startTag.endOffset
      const end = location.endTag.startOffset
      const type = node.attrs.find((attr) => attr.name === 'type')?.value || ''
      if (node.tagName === 'style' || ['', 'module', 'text/javascript', 'application/javascript'].includes(type)) {
        const content = source.slice(start, end)
        const result = node.tagName === 'style' ? cleanCSS(content) : cleanSource(content, type === 'module' ? 'inline.mjs' : 'client.js')
        for (const finding of result.findings) findings.push({ ...finding, start: start + finding.start, end: start + finding.end })
        for (const item of result.unsupported) unsupported.push({ ...item, start: start + item.start, end: start + item.end })
      }
    }
    for (const child of node.childNodes || []) visit(child)
    if (node.content) visit(node.content)
  }
  visit(parseFragment(source, { sourceCodeLocationInfo: true }))
  return { code: replaceRanges(source, findings), findings, unsupported }
}

function staticKey(key, computed) {
  if (!computed && key?.type === 'Identifier') return key.name
  if (key?.type === 'Literal' && typeof key.value === 'string') return key.value
  if (key?.type === 'TemplateLiteral' && !key.expressions.length) return key.quasis[0].value.cooked || ''
  return ''
}

function assetKind(node, parent) {
  let name = ''
  if (parent?.type === 'VariableDeclarator' && parent.init === node) name = parent.id.name || ''
  if (parent?.type === 'AssignmentExpression' && parent.right === node) name = parent.left.type === 'Identifier' ? parent.left.name : staticKey(parent.left.property, parent.left.computed)
  if (parent?.type === 'Property' && parent.value === node) name = staticKey(parent.key, parent.computed)
  if (/^(?:css|styles?)$/i.test(name)) return 'css'
  if (/^(?:html|markup|innerHTML|outerHTML|__html)$/i.test(name)) return 'html'
  return ''
}

function embeddedAssets(ast) {
  const assets = []
  const unsupported = []
  function visit(node, parent) {
    if (!node || typeof node !== 'object') return
    const kind = assetKind(node, parent)
    if (kind && (node.type === 'Literal' && typeof node.value === 'string' || node.type === 'TemplateLiteral' && !node.expressions.length)) {
      assets.push({ node, kind, value: node.type === 'Literal' ? node.value : node.quasis[0].value.cooked })
      return
    }
    if (kind && ['TemplateLiteral', 'TaggedTemplateExpression'].includes(node.type)) unsupported.push({ start: node.range[0], end: node.range[1], kind: `unsupported ${kind.toUpperCase()} asset: interpolated or tagged template; runtime text is not analyzed or rewritten` })
    for (const [key, value] of Object.entries(node)) {
      if (['comments', 'tokens', 'loc', 'range'].includes(key)) continue
      if (Array.isArray(value)) value.forEach((child) => visit(child, node))
      else if (value && typeof value === 'object') visit(value, node)
    }
  }
  visit(ast)
  return { assets, unsupported }
}

function cleanJavaScript(source, filename) {
  const ast = javascript(source, filename)
  const findings = ast.comments.filter((comment) => comment.type !== 'Hashbang').map((comment) => {
    const text = source.slice(comment.range[0], comment.range[1])
    const replacement = text.replace(/[^\r\n\u2028\u2029]/g, '') || ' '
    return { start: comment.range[0], end: comment.range[1], kind: 'JavaScript comment', replacement }
  })
  const code = replaceRanges(source, findings)
  assert.equal(semanticAST(javascript(code, filename)), semanticAST(ast), 'JavaScript comment removal changed the program AST')
  return { code, findings }
}

export function cleanSource(source, filename = 'source.mjs') {
  if (filename.endsWith('.css')) return cleanCSS(source)
  if (filename.endsWith('.html')) return cleanHTML(source)
  const result = cleanJavaScript(source, filename)
  const edits = []
  const { assets, unsupported } = embeddedAssets(javascript(source, filename))
  for (const asset of assets) {
    const cleaned = asset.kind === 'css' ? cleanCSS(asset.value) : cleanHTML(asset.value)
    for (const item of cleaned.unsupported) unsupported.push({ ...item, start: asset.node.range[0], end: asset.node.range[1], kind: `embedded ${asset.kind.toUpperCase()}: ${item.kind}` })
    if (!cleaned.findings.length) continue
    const replacement = asset.node.type === 'Literal'
      ? JSON.stringify(cleaned.code)
      : '`' + cleaned.code.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`'
    edits.push({ start: asset.node.range[0], end: asset.node.range[1], kind: `embedded ${asset.kind.toUpperCase()} (${cleaned.findings.length} comments)`, replacement })
  }
  const findings = [...result.findings, ...edits]
  const code = replaceRanges(source, findings)
  javascript(code, filename)
  return { code, findings, unsupported }
}

export function normalizeCommentWhitespace(source, filename = 'source.mjs') {
  const ast = javascript(source, filename)
  const ranges = [...ast.tokens, ...ast.comments].map((item) => item.range).sort((a, b) => a[0] - b[0])
  const edits = []
  let start = 0
  for (const [end, next] of [...ranges, [source.length, source.length]]) {
    const gap = source.slice(start, end)
    if (/^[\s]*$/.test(gap)) {
      let replacement = gap.replace(/[\t ]+(?=\r\n|[\n\r\u2028\u2029])/g, '')
        .replace(/(?:\r\n|[\n\r\u2028\u2029]){3,}/g, (blank) => blank.match(/\r\n|[\n\r\u2028\u2029]/g).slice(0, 2).join(''))
      if (!start) replacement = ''
      if (source[start - 1] === '{' && source[end] === '}' && /^[\t ]+$/.test(gap)) replacement = ''
      if (gap !== replacement) edits.push({ start, end, replacement })
    }
    start = next
  }
  const code = replaceRanges(source, edits)
  assert.equal(semanticAST(javascript(code, filename)), semanticAST(ast), 'Whitespace normalization changed the program AST')
  return code
}

export function sourcePatch(filename, source, code) {
  if (source === code) return ''
  const before = source.replace(/\n$/, '').split('\n')
  const after = code.replace(/\n$/, '').split('\n')
  return `*** Update File: ${filename}\n@@\n${before.map((line) => '-' + line).join('\n')}\n${after.map((line) => '+' + line).join('\n')}\n`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const emitPatch = process.argv.includes('--patch')
  const paths = process.argv.slice(2).filter((arg) => arg !== '--patch')
  const files = paths.length ? paths : sourceFiles()
  let count = 0
  let unsupportedCount = 0
  let patch = ''
  for (const file of files) {
    const source = readFileSync(absolute(file), 'utf8')
    const { code, findings, unsupported } = cleanSource(source, file)
    count += findings.length
    unsupportedCount += unsupported.length
    for (const item of unsupported) (emitPatch ? console.error : console.log)(`${file}:${source.slice(0, item.start).split('\n').length}: ${item.kind}`)
    if (emitPatch && findings.length) {
      const cleaned = /\.[cm]?js$/.test(file) ? normalizeCommentWhitespace(code, file) : code
      patch += sourcePatch(file, source, cleaned)
    } else for (const finding of findings) console.log(`${file}:${source.slice(0, finding.start).split('\n').length}: ${finding.kind}`)
  }
  if (emitPatch) {
    if (patch && !unsupportedCount) process.stdout.write(`*** Begin Patch\n${patch}*** End Patch\n`)
    console.error(`comments: ${files.length} files, ${count} comment regions, ${unsupportedCount} unsupported assets; ${unsupportedCount ? 'patch withheld' : 'emitted patch only'}`)
    process.exitCode = unsupportedCount ? 1 : 0
  } else {
    console.log(`comments: ${files.length} files, ${count} comment regions, ${unsupportedCount} unsupported assets`)
    console.log('Coverage: JS syntax; CSS/HTML files; static literals named css/style/styles/html/markup/innerHTML/outerHTML/__html; HTML script/style elements and style/onclick attributes.')
    console.log('Boundary: interpolated/tagged assets in those named sinks fail this check; other HTML event attributes, generated strings and alias/data-flow analysis are outside this scan.')
    process.exitCode = count || unsupportedCount ? 1 : 0
  }
}
