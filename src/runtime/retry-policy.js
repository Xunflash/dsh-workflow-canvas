export function retryLimit(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.round(number))) : null
}

export function attemptCount(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(number))) : 0
}

export function nextAttempt(value) {
  return Math.min(Number.MAX_SAFE_INTEGER, attemptCount(value) + 1)
}

export function retryAllowed(attempts, limit) {
  const cap = retryLimit(limit)
  return cap === null || cap > 0 && attemptCount(attempts) <= cap
}

export function retryDelay(attempts) {
  return Math.min(60000, 2000 * 2 ** Math.min(5, Math.max(0, attemptCount(attempts) - 1)))
}

export function retryDeadline(attempts, now = Date.now()) {
  return new Date(now + retryDelay(attempts)).toISOString()
}

export function retryBlocked(node) {
  if (!node?.error) return false
  return classifyNodeError(node.error, node).tier !== 'transient'
}

export function retryPending(node, limit = null) {
  return node?.status === 'error' && !node.frozen && !node.paused && !retryBlocked(node) && retryAllowed(node.attempts, limit)
}

export function retryDue(node, now = Date.now()) {
  const deadline = Date.parse(node?.resumeAt || '')
  return !Number.isFinite(deadline) || deadline <= now
}

export function cleanSchedulerRetry(value) {
  const deadline = Date.parse(value?.resumeAt || '')
  return { attempts: attemptCount(value?.attempts), resumeAt: Number.isFinite(deadline) ? new Date(deadline).toISOString() : '', error: typeof value?.error === 'string' ? value.error.slice(0, 800) : '' }
}

const FATAL_CODES = new Set(['no-key', 'no-model', 'no-llm', 'agent-runtime-required', 'workspace-required', 'unknown-node-type', 'cycle'])
const SETTINGS_CODES = new Set(['no-key', 'no-model', 'no-llm'])
const BLOCKED_CODES = new Set(['bad-url', 'need-prompt', 'need-image', 'need-video', 'frame-count', 'frame-not-ready', 'frame-writer-unsupported', 'reserved', 'not-executable', 'executor-required', 'writer-unavailable', 'no-node-context', 'bad-config', 'declarative-reference', 'declarative-source-required', 'declarative-limit', 'review-evidence-required', 'checks-not-completed', 'no-workspace-changes', 'agent-role-unavailable', 'no-target', 'media-unplayable'])

function failureText(error) {
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') return String(error.message || error.detail || '')
  return ''
}

function failureStatus(error) {
  if (!error || typeof error !== 'object') return 0
  const status = Number(error.status ?? error.statusCode)
  return Number.isFinite(status) ? status : 0
}

function failureCode(error, node) {
  if (typeof error === 'string' && error.length <= 80 && !/\s/.test(error)) return error
  if (error && typeof error === 'object' && typeof error.code === 'string' && error.code && error.code !== 'gateway') return error.code
  if (typeof node?.error === 'string' && node.error.length <= 80 && !/\s/.test(node.error)) return node.error
  return ''
}

function creditText(error) {
  const text = typeof error === 'string' ? error : failureText(error)
  if (!text.includes('402')) return false
  return /credit/i.test(text) || text.includes('额度')
}

function classified(tier, code, action) {
  return { tier, code, haltCanvas: tier === 'fatal', retryable: tier === 'transient', action }
}

export function classifyNodeError(error, node = null) {
  const text = failureText(error) || (typeof node?.error === 'string' ? node.error : '')
  const code = failureCode(error, node)
  if (creditText(text) || creditText(code)) return classified('transient', code || '402', 'resume')
  if (code === 'media-unplayable' || node?.error === 'media-unplayable') {
    return classified('blocked', 'media-unplayable', 'inspect')
  }
  const status = failureStatus(error)
  const auth = status === 401 || status === 403 || /(?:^|[^0-9])(?:401|403)(?:[^0-9]|$)|invalid api key|unauthorized|authentication failed/i.test(text)
  const missingModel = /model[ _-]?not[ _-]?found|provider[ _-]?not[ _-]?configured|unknown model/i.test(text)
  if (FATAL_CODES.has(code) || text.trim() === 'no-key' || auth || missingModel) {
    const fatalCode = FATAL_CODES.has(code) ? code : text.trim() === 'no-key' ? 'no-key' : auth && !missingModel ? 'unauthorized' : code || 'no-model'
    const action = SETTINGS_CODES.has(fatalCode) || fatalCode === 'unauthorized' || auth || missingModel ? 'settings' : 'inspect'
    return classified('fatal', fatalCode, action)
  }
  if (BLOCKED_CODES.has(code)) return classified('blocked', code, 'inspect')
  return classified('transient', code || 'transient', 'resume')
}
