import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { removeTree } from './remove-tree.js'

test('removeTree deletes a nested .ai-theater directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-remove-tree-'))
  const file = path.join(root, '.ai-theater', 'projects', 'x.txt')
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, 'temp')
  await removeTree(root)
  await assert.rejects(access(root), { code: 'ENOENT' })
})

test('removeTree does not throw when the path is already missing', async () => {
  const root = path.join(tmpdir(), `canvas-remove-tree-missing-${process.pid}-${Date.now()}`)
  await removeTree(root)
  await assert.rejects(access(root), { code: 'ENOENT' })
})
