import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as graphdown from '../src/canvas/graphdown.js'
import * as pythonDsl from '../src/canvas/python-dsl.js'

const canvas = fileURLToPath(new URL('../src/canvas/', import.meta.url))

const PYTHON_EXPORTS = [
  'PYTHON_DSL_GUIDE',
  'compilePythonToOrchestration',
  'decompileOrchestrationToPython',
]

const GRAPHDOWN_EXPORTS = [
  'AGENT_KINDS',
  'ARTIFACTS',
  'BASES',
  'CARD_ROOTS',
  'DISPLAYS',
  'EDGE_ROLES',
  'FLAGS',
  'FORBIDDEN',
  'GRAPHDOWN_GUIDE',
  'GROUPS',
  'ID',
  'LAYOUTS',
  'MAX_DIAGNOSTICS',
  'MAX_EDGES',
  'MAX_FOR_ITEMS',
  'MAX_NODES',
  'MAX_STEPS',
  'MAX_STRING',
  'PACK_ID',
  'RESERVED_HINT',
  'SOURCE_LIMIT',
  'THINKING',
  'TYPE_ID',
  'compileGraphdownToOrchestration',
  'decompileOrchestrationToGraphdown',
  'fenceCloses',
  'fenceMarker',
  'inlineList',
  'isPlain',
  'mentions',
  'problem',
  'recordDiagnostic',
  'suggestCamel',
  'suggestKebab',
  'titleCase',
  'yamlString',
]

const PYTHON_MODULES = [
  'python-dsl.js',
  'python-dsl-shared.js',
  'python-dsl-declarations.js',
  'python-dsl-compiler.js',
  'python-dsl-decompiler.js',
]

const GRAPHDOWN_MODULES = [
  'graphdown.js',
  'graphdown-shared.js',
  'graphdown-declarations.js',
  'graphdown-parser.js',
  'graphdown-decompiler.js',
]

function specifiers(source) {
  const found = []
  for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) found.push(match[1])
  for (const match of source.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) found.push(match[1])
  for (const match of source.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(match[1])
  return found
}

function localImports(filename) {
  const source = readFileSync(path.join(canvas, filename), 'utf8')
  return specifiers(source)
    .filter((specifier) => specifier.startsWith('.'))
    .map((specifier) => path.basename(specifier))
}

function assertAcyclic(files) {
  const allowed = new Set(files)
  const graph = new Map(files.map((filename) => [filename, localImports(filename).filter((item) => allowed.has(item))]))
  const state = new Map()
  const visit = (filename, stack) => {
    const mark = state.get(filename)
    if (mark === 'done') return
    assert.notEqual(mark, 'open', `cycle at ${[...stack, filename].join(' -> ')}`)
    state.set(filename, 'open')
    for (const next of graph.get(filename)) visit(next, [...stack, filename])
    state.set(filename, 'done')
  }
  for (const filename of files) visit(filename, [])
}

function shape(orchestration) {
  return {
    title: orchestration.title,
    nodes: orchestration.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      title: node.title,
      body: node.body || '',
    })),
    edges: orchestration.edges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      role: edge.role || '',
    })),
  }
}

test('python and graphdown facades keep their public exports', () => {
  assert.deepEqual(Object.keys(pythonDsl).sort(), [...PYTHON_EXPORTS].sort())
  assert.equal(typeof pythonDsl.PYTHON_DSL_GUIDE, 'string')
  assert.equal(typeof pythonDsl.compilePythonToOrchestration, 'function')
  assert.equal(typeof pythonDsl.decompileOrchestrationToPython, 'function')
  assert.match(pythonDsl.PYTHON_DSL_GUIDE, /compilePythonToOrchestration/)
  assert.deepEqual(Object.keys(graphdown).sort(), [...GRAPHDOWN_EXPORTS].sort())
  assert.equal(typeof graphdown.GRAPHDOWN_GUIDE, 'string')
  assert.equal(typeof graphdown.compileGraphdownToOrchestration, 'function')
  assert.equal(typeof graphdown.decompileOrchestrationToGraphdown, 'function')
  assert.match(graphdown.GRAPHDOWN_GUIDE, /compileGraphdownToOrchestration/)
})

test('dsl modules import each other as a directed acyclic graph', () => {
  for (const filename of ['python-dsl-shared.js', 'python-dsl-declarations.js', 'python-dsl-compiler.js', 'python-dsl-decompiler.js']) {
    assert.equal(localImports(filename).includes('python-dsl.js'), false, filename)
  }
  for (const filename of ['graphdown-shared.js', 'graphdown-declarations.js', 'graphdown-parser.js', 'graphdown-decompiler.js']) {
    assert.equal(localImports(filename).includes('graphdown.js'), false, filename)
  }
  assert.deepEqual(localImports('python-dsl-shared.js').filter((item) => item.startsWith('python-dsl')), [])
  assert.deepEqual(localImports('python-dsl-declarations.js').filter((item) => item.startsWith('python-dsl')), ['python-dsl-shared.js'])
  assert.deepEqual(localImports('python-dsl-compiler.js').filter((item) => item.startsWith('python-dsl')), ['python-dsl-shared.js', 'python-dsl-declarations.js'])
  assert.deepEqual(localImports('python-dsl-decompiler.js').filter((item) => item.startsWith('python-dsl')), ['python-dsl-shared.js'])
  assert.deepEqual(localImports('graphdown-shared.js').filter((item) => item.startsWith('graphdown')), [])
  assert.deepEqual(localImports('graphdown-declarations.js').filter((item) => item.startsWith('graphdown')), ['graphdown-shared.js'])
  assert.deepEqual(localImports('graphdown-parser.js').filter((item) => item.startsWith('graphdown')), ['graphdown-shared.js', 'graphdown-declarations.js'])
  assert.deepEqual(localImports('graphdown-decompiler.js').filter((item) => item.startsWith('graphdown')), ['graphdown-shared.js'])
  assert.deepEqual(localImports('python-dsl.js').filter((item) => item.startsWith('python-dsl')).sort(), [
    'python-dsl-compiler.js',
    'python-dsl-decompiler.js',
    'python-dsl-shared.js',
  ])
  assert.deepEqual(localImports('graphdown.js').filter((item) => item.startsWith('graphdown')).sort(), [
    'graphdown-decompiler.js',
    'graphdown-parser.js',
    'graphdown-shared.js',
  ])
  assertAcyclic(PYTHON_MODULES)
  assertAcyclic(GRAPHDOWN_MODULES)
})

test('graphdown and python dsl round-trip a one-node canvas', async () => {
  const graphdownSource = [
    '---',
    'canvas: Smoke',
    '---',
    '',
    '## graph',
    'note:record "Note"',
    '',
  ].join('\n')
  const graphdownCompiled = graphdown.compileGraphdownToOrchestration(graphdownSource, { filename: 'smoke.gd.md' })
  assert.equal(graphdownCompiled.ok, true, graphdownCompiled.detail)
  const graphdownText = graphdown.decompileOrchestrationToGraphdown(graphdownCompiled.orchestration)
  assert.match(graphdownText, /## graph/)
  const graphdownAgain = graphdown.compileGraphdownToOrchestration(graphdownText, { filename: 'smoke-round.gd.md' })
  assert.equal(graphdownAgain.ok, true, graphdownAgain.detail)
  assert.deepEqual(shape(graphdownAgain.orchestration), shape(graphdownCompiled.orchestration))

  const pythonSource = [
    'with canvas("Smoke"):',
    '    note = record("Note", id="note", body="hello")',
    '',
  ].join('\n')
  const pythonCompiled = await pythonDsl.compilePythonToOrchestration(pythonSource, { filename: 'smoke.py' })
  assert.equal(pythonCompiled.ok, true, pythonCompiled.detail)
  const pythonText = pythonDsl.decompileOrchestrationToPython(pythonCompiled.orchestration)
  assert.match(pythonText, /with canvas/)
  const pythonAgain = await pythonDsl.compilePythonToOrchestration(pythonText, { filename: 'smoke-round.py' })
  assert.equal(pythonAgain.ok, true, pythonAgain.detail)
  assert.deepEqual(shape(pythonAgain.orchestration), shape(pythonCompiled.orchestration))
})
