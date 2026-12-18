import assert from 'node:assert/strict'
import test from 'node:test'
import { layoutNodes, normalizeProject, placeAt, placeGeneratedNode } from '../src/logic.js'

test('new nodes land to the right of their source and move down when that spot is taken', () => {
  const source = { id: 'source', type: 'record', x: 80, y: 80 }
  const first = placeGeneratedNode([source], 'source')
  assert.deepEqual(first, { x: 392, y: 80 })
  const second = placeGeneratedNode([source, { id: 'taken', type: 'record', ...first }], 'source')
  assert.deepEqual(second, { x: 392, y: 352 })
  assert.deepEqual(placeAt([source], 80, 80), placeGeneratedNode([source], '', { x: 80, y: 80 }))
  assert.deepEqual(placeAt([], 140, 60), { x: 140, y: 60 })
})

test('layout follows wires from left to right and keeps folders on the top row', () => {
  const nodes = [
    { id: 'folder-1', type: 'folder', x: 900, y: 900 },
    { id: 'script', type: 'record', x: 500, y: 20 },
    { id: 'worker', type: 'record', x: 10, y: 400 },
  ]
  const laid = layoutNodes(nodes, [{ from: 'script', to: 'worker' }])
  const byId = new Map(laid.map((node) => [node.id, node]))
  assert.equal(byId.get('folder-1').y, 80)
  assert.ok(byId.get('worker').x > byId.get('script').x)
  assert.equal(byId.get('script').y, byId.get('worker').y)
  assert.ok(byId.get('script').y > byId.get('folder-1').y)
})

test('a folder only keeps members that point at a real folder', () => {
  const project = normalizeProject({
    id: 'project01',
    title: '文件夹',
    nodes: [
      { id: 'folder-1', type: 'folder', title: '第一集', collapsed: true },
      { id: 'script01', type: 'record', folderId: 'folder-1', prompt: '正文' },
      { id: 'script02', type: 'record', folderId: 'missing1' },
      { id: 'folder-2', type: 'folder', folderId: 'folder-1' },
    ],
  })
  const byId = new Map(project.nodes.map((node) => [node.id, node]))
  assert.equal(byId.get('folder-1').collapsed, true)
  assert.equal(byId.get('script01').folderId, 'folder-1')
  assert.equal(byId.get('script02').folderId, '')
  assert.equal(byId.get('folder-2').folderId, '')
})
