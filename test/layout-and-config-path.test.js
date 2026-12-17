import assert from 'node:assert/strict'
import test from 'node:test'
import { validateDeclarativeConfig } from '../src/canvas/declarative-node.js'
import { layoutGraph, nodeSize } from '../src/canvas/layout.js'

function overlaps(left, right) {
  return left.x < right.x + right.width && right.x < left.x + left.width && left.y < right.y + right.height && right.y < left.y + left.height
}

function boxes(nodes, definitions = []) {
  return nodes.filter((node) => !node.templateId).map((node) => ({ ...node, ...nodeSize(node, definitions) }))
}

function span(nodes, definitions = []) {
  const placed = boxes(nodes, definitions)
  const minX = Math.min(...placed.map((node) => node.x))
  const maxX = Math.max(...placed.map((node) => node.x + node.width))
  const minY = Math.min(...placed.map((node) => node.y))
  const maxY = Math.max(...placed.map((node) => node.y + node.height))
  return { minX, maxX, minY, maxY, spanX: maxX - minX, spanY: maxY - minY }
}

function potetoGraph() {
  const folders = Array.from({ length: 5 }, (_, index) => ({ id: `folder-${index + 1}`, type: 'folder', title: `Folder ${index + 1}` }))
  const stages = []
  const nodes = [...folders]
  const edges = []
  const counts = [4, 3, 3]
  for (let stage = 0; stage < 15; stage += 1) {
    const folderId = folders[Math.floor(stage / 3)].id
    const column = []
    for (let slot = 0; slot < counts[stage % 3]; slot += 1) {
      const type = slot === 1 ? 'agent' : 'record'
      const node = { id: `s${stage}n${slot}`, type, folderId, title: `${stage}-${slot}` }
      column.push(node)
      nodes.push(node)
    }
    stages.push(column)
  }
  for (let stage = 0; stage < stages.length - 1; stage += 1) {
    for (const source of stages[stage]) for (const target of stages[stage + 1]) edges.push({ from: source.id, to: target.id, role: 'source' })
  }
  for (let stage = 1; stage < stages.length; stage += 1) {
    for (const source of stages[stage]) edges.push({ from: source.id, to: stages[stage - 1][0].id, role: 'feedback' })
  }
  for (const source of stages[0]) edges.push({ from: source.id, to: stages[14][0].id, role: 'feedback' })
  return { nodes, edges, stages }
}

test('config validation names the nested field path and keeps top-level messages', () => {
  const definition = {
    configFields: [
      { key: 'stageState', label: 'Stage', kind: 'enum', values: ['draft', 'ready'] },
      { key: 'commands', label: 'Commands', kind: 'list', maxItems: 4, items: { kind: 'string', maxLength: 8 } },
      { key: 'checkpoint', label: 'Checkpoint', kind: 'object', fields: [{ key: 'round', label: 'Round', kind: 'number', min: 0, max: 9 }] },
      { key: 'shots', label: 'Shots', kind: 'list', maxItems: 4, items: { kind: 'object', fields: [{ key: 'take', label: 'Take', kind: 'number', min: 1, max: 8 }] } },
    ],
  }
  assert.equal(validateDeclarativeConfig(definition, { stageState: 'ready', commands: ['go'], checkpoint: { round: 1 }, shots: [{ take: 2 }] }).ok, true)
  assert.equal(validateDeclarativeConfig(definition, { stageState: 'nope' }).detail, 'Invalid enum value for stageState: "nope" (allowed: draft, ready).')
  assert.equal(validateDeclarativeConfig(definition, { commands: [1] }).detail, 'Invalid string value for commands[0].')
  assert.equal(validateDeclarativeConfig(definition, { commands: ['123456789'] }).detail, 'Invalid string value for commands[0]: length 9 exceeds maxLength 8.')
  assert.equal(validateDeclarativeConfig(definition, { commands: 'nope' }).detail, 'List value for "commands" exceeds maxItems 4 or is not an array.')
  assert.equal(validateDeclarativeConfig(definition, { checkpoint: { round: 'x' } }).detail, 'Invalid number value for checkpoint.round.')
  assert.equal(validateDeclarativeConfig(definition, { checkpoint: { round: 12 } }).detail, 'Invalid number value for checkpoint.round: 12 is outside [0, 9].')
  assert.equal(validateDeclarativeConfig(definition, { shots: [{ take: 'a' }] }).detail, 'Invalid number value for shots[0].take.')
})

test('shallow graphs keep a single left-to-right row', () => {
  const laid = layoutGraph([
    { id: 'folder-1', type: 'folder', x: 900, y: 900 },
    { id: 'script', type: 'record', x: 500, y: 20 },
    { id: 'image', type: 'record', x: 10, y: 400 },
  ], [{ from: 'script', to: 'image' }])
  assert.deepEqual(laid.map(({ id, x, y }) => ({ id, x, y })), [
    { id: 'folder-1', x: 80, y: 80 },
    { id: 'script', x: 80, y: 276 },
    { id: 'image', x: 480, y: 276 },
  ])
  for (const count of [6, 7]) {
    const nodes = Array.from({ length: count }, (_, index) => ({ id: `n${index}`, type: 'record' }))
    const edges = Array.from({ length: count - 1 }, (_, index) => ({ from: `n${index}`, to: `n${index + 1}` }))
    const chain = layoutGraph(nodes, edges)
    assert.deepEqual(chain.map(({ x, y }) => ({ x, y })), nodes.map((_, index) => ({ x: 80 + index * 400, y: 80 })))
  }
  const wide = Array.from({ length: 8 }, (_, column) => Array.from({ length: 5 }, (_, row) => ({ id: `c${column}r${row}`, type: 'record' }))).flat()
  const links = []
  for (let column = 0; column < 7; column += 1) for (let row = 0; row < 5; row += 1) links.push({ from: `c${column}r${row}`, to: `c${column + 1}r${row}` })
  const compact = layoutGraph(wide, links)
  assert.equal(compact.find((node) => node.id === 'c7r0').x, 2880)
  assert.equal(new Set(compact.map((node) => node.y)).size, 5)
})

test('a 15-stage 5-folder canvas wraps into compact non-overlapping bands', () => {
  const { nodes, edges, stages } = potetoGraph()
  assert.equal(nodes.length, 55)
  assert.equal(nodes.filter((node) => node.type === 'folder').length, 5)
  assert.equal(stages.length, 15)
  assert.equal(edges.length, 203)
  const laid = layoutGraph(nodes, edges)
  const again = layoutGraph(laid, edges)
  assert.deepEqual(again.map(({ id, x, y }) => ({ id, x, y })), laid.map(({ id, x, y }) => ({ id, x, y })))
  const placed = boxes(laid)
  for (let index = 0; index < placed.length; index += 1) {
    for (const other of placed.slice(index + 1)) assert.equal(overlaps(placed[index], other), false, `${placed[index].id} overlaps ${other.id}`)
  }
  const bounds = span(laid)
  assert.ok(bounds.spanX / bounds.spanY < 3.5, `aspect ${bounds.spanX}/${bounds.spanY}`)
  assert.equal(bounds.minX, 80)
  assert.equal(Math.max(...laid.filter((node) => node.type !== 'folder').map((node) => node.x)), 2080)
  const byId = new Map(laid.map((node) => [node.id, node]))
  for (const folder of laid.filter((node) => node.type === 'folder')) {
    const members = laid.filter((node) => node.folderId === folder.id)
    const memberBottom = Math.max(...members.map((node) => node.y + nodeSize(node).height))
    const nextFolderY = Math.min(...laid.filter((node) => node.type === 'folder' && node.y > folder.y).map((node) => node.y), Infinity)
    assert.equal(folder.x, Math.min(...members.map((node) => node.x)))
    assert.ok(folder.y + nodeSize(folder).height <= Math.min(...members.map((node) => node.y)))
    assert.equal(new Set(members.map((node) => node.x)).size, 3)
    if (Number.isFinite(nextFolderY)) assert.ok(nextFolderY - memberBottom >= 140)
  }
  assert.equal(byId.get('folder-1').y, 80)
  assert.equal(byId.get('folder-1').y, byId.get('folder-2').y)
  assert.equal(byId.get('folder-3').y, byId.get('folder-4').y)
  assert.ok(byId.get('folder-3').y > byId.get('folder-2').y + nodeSize(byId.get('folder-2')).height)
  assert.ok(byId.get('folder-5').y > byId.get('folder-4').y)
  assert.ok(byId.get('s6n0').y > byId.get('s0n0').y)
  assert.ok(byId.get('s14n0').y > byId.get('s6n0').y)
  assert.equal(byId.get('s0n0').x, 80)
  assert.equal(byId.get('s14n0').x, 880)
})
