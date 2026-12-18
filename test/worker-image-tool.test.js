import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readImageTool } from '../src/runtime/worker-image-tool.js'
import { prepareImageFile } from '../src/runtime/host-imports.js'
import { getAgentRole, registerAgentRoleScoped } from '../src/node-types.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
const LIMITS = { maxImageBytes: 1024, maxMessageImageBytes: 2048, maxImagesPerMessage: 2, maxImagePixels: 1000000, maxImageDimension: 1024, mediaTypes: ['image/png'] }

test('workspace image inspection returns a durable image block and enforces bounds and modality', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'canvas-image-read-'))
  const root = path.join(directory, 'workspace')
  await mkdir(root)
  const data = PNG
  let ref
  let saves = 0
  const services = { attachments: { imageLimits: LIMITS, async saveImage(input) {
    saves += 1
    assert.deepEqual(input.data, data)
    assert.equal(input.mediaType, 'image/png')
    const prepared = await prepareImageFile(input, LIMITS, { maxPixels: 1000000, maxDimension: 1024, maxBytes: 1024 })
    ref = prepared.ref
    assert.equal(ref.width, 1)
    assert.equal(ref.height, 1)
    return ref
  } }, llm: { async resolveModelInfo() { return { inputModalities: ['text', 'image'] } } }, route: { provider: 'mock', model: 'image-capable' } }
  try {
    await writeFile(path.join(root, 'screenshot.png'), data)
    await writeFile(path.join(root, 'large.png'), Buffer.alloc(1025))
    await writeFile(path.join(directory, 'outside.png'), data)
    await symlink(path.join(directory, 'outside.png'), path.join(root, 'escape.png'))
    const tool = readImageTool(root, services)
    const value = await tool.execute({ path: 'screenshot.png' })
    assert.equal(value.ok, true)
    assert.deepEqual(tool.output.render({}, value)[1], { type: 'image', attachment: ref })
    for (const file of ['../outside.png', 'escape.png', '.ai-theater/evidence.png', '.git/file.png', '/etc/image.png']) {
      assert.equal((await tool.execute({ path: file })).error, 'bad-path')
    }
    assert.equal((await tool.execute({ path: 'large.png' })).error, 'too-large')
    assert.equal((await tool.execute({ path: 'screenshot.svg' })).error, 'unsupported-image')
    assert.equal((await readImageTool(root).execute({ path: 'screenshot.png' })).error, 'attachment-runtime-required')
    const unavailable = await readImageTool(root, { ...services, llm: { async resolveModelInfo() { return { inputModalities: ['text'] } } } }).execute({ path: 'screenshot.png' })
    assert.equal(unavailable.error, 'image-input-unavailable')
    assert.equal(tool.output.render({}, unavailable).every((block) => block.type === 'text'), true)
    assert.equal(saves, 1)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('image inspection rejects a parent-directory symlink swapped during model resolution', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'canvas-image-race-'))
  const root = path.join(directory, 'workspace')
  const shots = path.join(root, 'shots')
  const outside = path.join(directory, 'outside')
  let saves = 0
  try {
    await mkdir(shots, { recursive: true })
    await mkdir(outside)
    await writeFile(path.join(shots, 'frame.png'), PNG)
    await writeFile(path.join(outside, 'frame.png'), PNG)
    const tool = readImageTool(root, { route: { provider: 'mock', model: 'vision' },
      attachments: { imageLimits: LIMITS, async saveImage() { saves += 1 } },
      llm: { async resolveModelInfo() {
        await rename(shots, path.join(root, 'original-shots'))
        await symlink(outside, shots)
        return { inputModalities: ['image'] }
      } } })
    assert.equal((await tool.execute({ path: 'shots/frame.png' })).error, 'bad-path')
    assert.equal(saves, 0)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('custom roles retain declared image inspection without acquiring file writes', () => {
  const remove = registerAgentRoleScoped({ id: 'picture-auditor', tools: ['read_file', 'read_image'] })
  try { assert.deepEqual(getAgentRole('picture-auditor').tools, ['edit_node', 'read_file', 'read_image']) } finally { remove() }
})
