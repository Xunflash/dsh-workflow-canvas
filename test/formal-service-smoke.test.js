import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

test('real canvas SERVICE smoke imports, retries across restart, consumes, and round-trips without a gateway', { timeout: 60000 }, () => {
  const script = new URL('../verification/canvas-service-smoke.mjs', import.meta.url)
  const child = spawnSync(process.execPath, [script.pathname], { encoding: 'utf8', timeout: 50000, maxBuffer: 8 * 1024 * 1024 })
  const stdout = child.stdout || ''
  let result
  try {
    result = JSON.parse(stdout)
  } catch (error) {
    assert.fail(`service smoke did not return JSON (${error.message})\nstatus=${child.status} signal=${child.signal} error=${child.error?.message || ''}\nstdout:\n${stdout}\nstderr:\n${child.stderr || ''}`)
  }
  assert.equal(child.error, undefined, child.error?.message || '')
  assert.equal(child.signal, null)
  assert.equal(result.kind, 'real canvas SERVICE smoke')
  assert.equal(child.status, 0, JSON.stringify(result))
  assert.equal(result.status, 'PASS', JSON.stringify(result))
  assert.equal(result.networkCalls, 0)
  assert.equal(result.childAgentsCreated, 0)
  assert.equal(result.automaticExecutions, 5)
  assert.equal(result.injectedRecoverableFaults, 1)
  assert.equal(result.restarts, 1)
  assert.equal(result.persistedBackoffHonored, true)
  assert.equal(result.exactExportRoundTrip, true)
})
