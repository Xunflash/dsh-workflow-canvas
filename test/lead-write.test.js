import assert from 'node:assert/strict'
import test from 'node:test'
import { leadProductionWrite } from '../src/logic.js'

function project() {
  return {
    nodes: [
      { id: 'worker', type: 'agent', body: '', prompt: '' },
      { id: 'scene', type: 'record', title: '场', body: '旧正文', prompt: '旧提示' },
      { id: 'source', type: 'record', title: '素材', body: '素材正文', prompt: '' },
    ],
    edges: [
      { id: 'write', from: 'worker', to: 'scene', role: 'target' },
      { id: 'feed', from: 'source', to: 'worker', role: 'source' },
    ],
  }
}

test('a different non-empty body or prompt on a worker target is a lead write', () => {
  const canvas = project()
  assert.equal(leadProductionWrite(canvas, { id: 'scene', body: '雨停在巷口。' }), true)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', prompt: '夜，巷口' }), true)
})

test('a new id is not a lead write of a worker target', () => {
  assert.equal(leadProductionWrite(project(), { id: 'brand-new', body: '写成了' }), false)
})

test('a source outline with no target edge is not a lead write', () => {
  assert.equal(leadProductionWrite(project(), { id: 'source', body: '改过的素材' }), false)
})

test('a title-only patch is not a lead write', () => {
  assert.equal(leadProductionWrite(project(), { id: 'scene', title: '新标题' }), false)
})

test('an empty body is a lead write only when it erases finished text', () => {
  const canvas = project()
  assert.equal(leadProductionWrite(canvas, { id: 'scene', body: '' }), true)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', body: '   ' }), true)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', prompt: '' }), true)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', prompt: '   ' }), true)
  const scene = canvas.nodes.find((node) => node.id === 'scene')
  scene.body = ''
  scene.prompt = '   '
  assert.equal(leadProductionWrite(canvas, { id: 'scene', body: '' }), false)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', body: '   ' }), false)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', prompt: '' }), false)
  const worker = canvas.nodes.find((node) => node.id === 'worker')
  scene.body = '旧正文'
  worker.status = 'generating'
  assert.equal(leadProductionWrite(canvas, { id: 'scene', body: '' }), true)
  assert.equal(leadProductionWrite(canvas, { id: 'scene', prompt: '   ' }), false)
})

test('a patch that repeats the current body is not a lead write', () => {
  assert.equal(leadProductionWrite(project(), { id: 'scene', body: '旧正文' }), false)
})

test('the same changed body is a lead write while the owner is generating', () => {
  const canvas = project()
  const worker = canvas.nodes.find((node) => node.id === 'worker')
  const patch = { id: 'scene', body: '雨停在巷口。' }
  worker.status = 'generating'
  assert.equal(leadProductionWrite(canvas, patch), true)
  worker.status = 'idle'
  assert.equal(leadProductionWrite(canvas, patch), true)
})
