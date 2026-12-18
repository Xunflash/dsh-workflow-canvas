import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as espree from 'espree'
import { absolute, root, sourceFiles } from './quality-files.mjs'

const LAYER_RULES = [
  {
    name: 'kernel-primitives-no-service',
    match: (rel) => rel === 'src/node-types.js' || rel.startsWith('src/logic/'),
    forbid: (target) => ['src/service.js', 'index.js', 'src/store.js'].includes(target)
      || target.startsWith('src/service/')
      || target.startsWith('packs/'),
  },
  {
    name: 'canvas-workflow-no-service',
    match: (rel) => rel.startsWith('src/canvas/') || rel.startsWith('src/workflow/'),
    forbid: (target) => ['src/service.js', 'index.js'].includes(target)
      || target.startsWith('src/service/'),
  },
  {
    name: 'pack-scripts-no-kernel',
    match: (rel) => /^packs\/[^/]+\/scripts\//.test(rel),
    forbid: (target) => ['src/service.js', 'index.js', 'src/logic.js', 'src/store.js', 'src/node-types.js'].includes(target)
      || target.startsWith('src/service/')
      || target.startsWith('src/logic/'),
  },
]

function posix(value) {
  return value.split(path.sep).join('/')
}

function parseRelativeSpecifiers(code) {
  const specs = []
  let ast
  try {
    ast = espree.parse(code, { ecmaVersion: 'latest', sourceType: 'module' })
  } catch {
    return specs
  }
  for (const node of ast.body || []) {
    const raw = (node.type === 'ImportDeclaration'
      || node.type === 'ExportNamedDeclaration'
      || node.type === 'ExportAllDeclaration') && node.source?.type === 'Literal'
      ? String(node.source.value || '')
      : ''
    if (!raw.startsWith('.')) continue
    specs.push(raw)
  }
  return specs
}

function resolveImport(rootDir, fromRel, specifier, known) {
  const resolved = path.resolve(path.dirname(path.join(rootDir, fromRel)), specifier)
  const rel = posix(path.relative(rootDir, resolved))
  if (known.has(rel)) return rel
  for (const ext of ['.js', '.mjs', '/index.js']) {
    if (known.has(rel + ext)) return rel + ext
  }
  return rel
}

export async function checkImportGraph(rootDir = root, explicitFiles = null) {
  const files = (explicitFiles || sourceFiles(/\.(?:js|mjs)$/))
    .map(posix)
    .filter((rel) => !rel.startsWith('test/') && !rel.startsWith('src/client/'))
    .sort()
  const known = new Set(files)
  const edges = new Map()
  const layerViolations = []

  for (const rel of files) {
    const code = await readFile(path.join(rootDir, rel), 'utf8')
    const specs = parseRelativeSpecifiers(code)
    const targets = []
    for (const spec of specs) {
      const target = resolveImport(rootDir, rel, spec, known)
      if (known.has(target)) targets.push(target)
      for (const rule of LAYER_RULES) {
        if (rule.match(rel) && rule.forbid(target)) {
          layerViolations.push({ rule: rule.name, from: rel, to: target })
        }
      }
    }
    edges.set(rel, [...new Set(targets)].sort())
  }

  const state = new Map()
  const stack = []
  const cycles = []
  const seenCycleKeys = new Set()

  function dfs(node) {
    state.set(node, 1)
    stack.push(node)
    for (const next of edges.get(node) || []) {
      const mark = state.get(next) || 0
      if (mark === 1) {
        const start = stack.indexOf(next)
        const chain = [...stack.slice(start), next]
        const key = [...chain.slice(0, -1)].sort().join('->')
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key)
          cycles.push(chain)
        }
      } else if (mark === 0) {
        dfs(next)
      }
    }
    stack.pop()
    state.set(node, 2)
  }

  for (const rel of files) {
    if (!state.get(rel)) dfs(rel)
  }

  return {
    ok: cycles.length === 0 && layerViolations.length === 0,
    files: files.length,
    cycles,
    layerViolations,
  }
}

export function formatImportGraphReport(result) {
  if (result.ok) return `import-graph: ${result.files} modules, 0 cycles, 0 layer violations`
  return [
    ...result.cycles.map((chain) => `cycle: ${chain.join(' -> ')}`),
    ...result.layerViolations.map((item) => `layer(${item.rule}): ${item.from} -> ${item.to}`),
  ].join('\n')
}

function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(path.resolve(entry)).href
}

if (invokedDirectly()) {
  const result = await checkImportGraph(absolute('.'))
  console.log(formatImportGraphReport(result))
  process.exitCode = result.ok ? 0 : 1
}
