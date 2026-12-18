import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { createStore } from '../src/store.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function header(headers, name) {
  const key = Object.keys(headers || {}).find((item) => item.toLowerCase() === name)
  return key == null ? undefined : headers[key]
}

function bodyOf(body) {
  if (body == null) return Buffer.alloc(0)
  return Buffer.isBuffer(body) ? body : Buffer.from(body)
}

function call(handler, method, url, headers) {
  const res = {
    status: 0,
    headers: {},
    body: undefined,
    writeHead(status, next) {
      this.status = status
      this.headers = next || {}
    },
    end(body) {
      this.body = body
    },
  }
  return Promise.resolve(handler({ method, url, headers }, res)).then(() => res)
}

test('a bad media range and a missing file are not playable', async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'media-range-quiet-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = profile
  const registered = []
  const effects = []
  const ctx = {
    agents: { list: () => [], get: () => undefined },
    webServer: {
      register(route) {
        registered.push(route)
        return () => {}
      },
    },
    tools: { register: () => () => {}, guard: () => () => {} },
    effect(callback) {
      const dispose = callback()
      effects.push(dispose)
      return dispose
    },
    on: () => () => {},
    get(name) {
      if (name === 'agents') return { list: () => [], get: () => undefined }
      return undefined
    },
  }
  try {
    const saved = await createStore({}).saveBuffer(PNG, 'image/png', 'image')
    assert.equal(saved?.mime, 'image/png')
    apply(ctx, {})
    const route = registered.find((item) => item.path === '/ai-theater/media')
    assert.equal(route?.kind, 'prefix')
    const url = `/ai-theater/media/${saved.id}`

    const past = await call(route.handler, 'GET', url, { range: 'bytes=100-120' })
    assert.equal(past.status, 416)
    assert.equal(header(past.headers, 'content-range'), `bytes */${PNG.length}`)
    assert.equal(bodyOf(past.body).length, 0)

    const missing = await call(route.handler, 'GET', '/ai-theater/media/0123456789abcdef', {})
    assert.equal(missing.status, 404)

    const posted = await call(route.handler, 'POST', url, {})
    assert.equal(posted.status, 405)

    const full = await call(route.handler, 'GET', url, {})
    assert.equal(full.status, 200)
    assert.equal(header(full.headers, 'content-type'), 'image/png')
    assert.deepEqual(bodyOf(full.body), PNG)

    const first = await call(route.handler, 'GET', url, { range: 'bytes=0-0' })
    assert.equal(first.status, 206)
    const firstBody = bodyOf(first.body)
    assert.equal(firstBody.length, 1)
    assert.equal(firstBody[0], PNG[0])
  } finally {
    while (effects.length) await effects.pop()()
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(profile, { recursive: true, force: true })
  }
})
