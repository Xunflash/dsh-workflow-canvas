import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../index.js'
import { createStore } from '../src/store.js'

function stubMp4() {
  const ftyp = Buffer.alloc(24)
  ftyp.writeUInt32BE(24, 0)
  ftyp.write('ftyp', 4, 'ascii')
  ftyp.write('isom', 8, 'ascii')
  ftyp.writeUInt32BE(0, 12)
  ftyp.write('isom', 16, 'ascii')
  const moov = Buffer.alloc(8)
  moov.writeUInt32BE(8, 0)
  moov.write('moov', 4, 'ascii')
  return Buffer.concat([ftyp, moov])
}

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

test('a stored video answers a byte range', async () => {
  const stub = stubMp4()
  assert.ok(stub.length < 64)
  assert.equal(stub.length, 32)
  assert.equal(stub.subarray(4, 8).toString('ascii'), 'ftyp')
  assert.equal(stub.readUInt32BE(24), 8)
  assert.equal(stub.subarray(28, 32).toString('ascii'), 'moov')

  const profile = await mkdtemp(path.join(os.tmpdir(), 'canvas-media-range-'))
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
    const saved = await createStore({}).saveBuffer(stub, 'video/mp4', 'video')
    assert.equal(saved?.mime, 'video/mp4')
    assert.equal(saved?.kind, 'video')
    apply(ctx, {})
    const route = registered.find((item) => item.path === '/ai-theater/media')
    assert.equal(route?.kind, 'prefix')
    const url = `/ai-theater/media/${saved.id}`

    const ranged = await call(route.handler, 'GET', url, { range: 'bytes=0-7' })
    assert.equal(ranged.status, 206)
    assert.equal(String(header(ranged.headers, 'accept-ranges')).toLowerCase(), 'bytes')
    assert.equal(header(ranged.headers, 'content-range'), `bytes 0-7/${stub.length}`)
    const rangedBody = bodyOf(ranged.body)
    assert.equal(rangedBody.length, 8)
    assert.deepEqual(rangedBody, stub.subarray(0, 8))

    const full = await call(route.handler, 'GET', url, {})
    assert.equal(full.status, 200)
    assert.deepEqual(bodyOf(full.body), stub)

    const head = await call(route.handler, 'HEAD', url, { range: 'bytes=0-7' })
    assert.equal(head.status, 206)
    assert.equal(bodyOf(head.body).length, 0)
  } finally {
    while (effects.length) await effects.pop()()
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(profile, { recursive: true, force: true })
  }
})
