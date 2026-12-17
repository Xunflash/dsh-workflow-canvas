import { spawn } from 'node:child_process'
import path from 'node:path'
import { resolveSkillScript } from '../../workspace.js'
import { resolvePackScript } from '../canvas/skill-packs.js'
import { normalizeDeclarativeSpec, validateDeclarativeConfig } from '../canvas/declarative-node.js'
import { currentInputEdge } from '../workflow/round-feedback.js'

const MAX_STDOUT_BYTES = 1024 * 1024
const MAX_STDERR_BYTES = 32768
const DEFAULT_TIMEOUT_SEC = 90
const MIN_TIMEOUT_SEC = 5
const MAX_TIMEOUT_SEC = 1800

function scriptInterpreter(file) {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.mjs' || ext === '.js' || ext === '.cjs') return { file: process.execPath, prefix: [] }
  if (ext === '.py') return { file: 'python3', prefix: [] }
  if (ext === '.sh') return { file: '/bin/sh', prefix: [] }
  return null
}

function collectUpstreamPacket(project, node, context) {
  const allowed = new Set((context?.manifest?.sources || []).map((item) => item.id))
  const byId = new Map((project?.nodes || []).map((item) => [item.id, item]))
  const inputs = []
  for (const edge of project?.edges || []) {
    if (edge.to !== node.id) continue
    const role = edge.role || 'source'
    if (role !== 'source' || !currentInputEdge(edge)) continue
    if (allowed.size && !allowed.has(edge.from)) continue
    const source = byId.get(edge.from)
    if (!source) continue
    inputs.push({
      id: source.id,
      type: source.type,
      title: source.title || '',
      role,
      ...(edge.type ? { edgeType: edge.type } : {}),
      body: typeof source.body === 'string' ? source.body : '',
      prompt: typeof source.prompt === 'string' ? source.prompt : '',
      data: source.data && typeof source.data === 'object' ? source.data : {},
      output: source.output ?? null,
      media: source.media ?? null,
    })
  }
  return inputs
}

function runScriptWithStdin(file, argv, cwd, stdinText, timeoutMs, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, error: 'aborted', code: 1, stdout: '', stderr: '' })
      return
    }
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C' }
    for (const key of Object.keys(env)) if (key.startsWith('NODE_TEST_')) delete env[key]
    const child = spawn(file, argv, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      detached: process.platform !== 'win32',
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let settled = false
    const killTree = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {}
    }
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => { aborted = true; killTree() }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => { timedOut = true; killTree() }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_STDOUT_BYTES) stdout = (stdout + chunk.toString('utf8')).slice(0, MAX_STDOUT_BYTES)
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_STDERR_BYTES) stderr = (stderr + chunk.toString('utf8')).slice(0, MAX_STDERR_BYTES)
    })
    child.on('error', (error) => finish({ ok: false, error: 'spawn-error', detail: String(error?.message || error), code: 1, stdout, stderr }))
    child.on('close', (code) => {
      if (aborted) return finish({ ok: false, error: 'aborted', code: 1, stdout, stderr })
      if (timedOut) return finish({ ok: false, error: 'timeout', detail: `Skill script timed out after ${Math.round(timeoutMs / 1000)}s`, code: 124, stdout, stderr })
      finish({ ok: code === 0, code: Number.isInteger(code) ? code : 1, stdout, stderr })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdinText)
  })
}

function parseScriptJson(raw) {
  const text = String(raw || '').trim()
  if (!text) return null
  try { return JSON.parse(text) } catch {}
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (!lines[index].startsWith('{')) continue
    try { return JSON.parse(lines[index]) } catch {}
  }
  return null
}

export async function executeSkillScriptNode(definition, { node, project, context, cwd, signal }) {
  const normalized = normalizeDeclarativeSpec(definition)
  if (!normalized.ok) return normalized
  const script = normalized.value.script
  if (!script) return { ok: false, error: 'bad-script', detail: 'No skill script declared for this node type.' }
  const config = validateDeclarativeConfig(definition, node.data, { applyDefaults: true })
  if (!config.ok) return config
  if (!cwd) return { ok: false, error: 'workspace-required', detail: 'A workspace directory is required to execute a skill-script node.' }
  const resolved = resolvePackScript(cwd, script.skill, script.name) || resolveSkillScript(cwd, script.skill, script.name)
  if (!resolved?.file) {
    return { ok: false, error: 'skill-script-unavailable', detail: `Skill script "${script.skill}/${script.name}" is not installed.` }
  }
  const interpreter = scriptInterpreter(resolved.file)
  if (!interpreter) return { ok: false, error: 'unsupported-script', detail: `Unsupported script extension for "${script.name}".` }
  const payload = {
    cwd,
    node: {
      id: node.id,
      type: node.type,
      title: node.title || '',
      body: typeof node.body === 'string' ? node.body : '',
      prompt: typeof node.prompt === 'string' ? node.prompt : '',
      data: config.value,
      media: node.media ?? null,
    },
    inputs: collectUpstreamPacket(project, node, context),
  }
  const timeoutSec = Number.isFinite(script.timeoutSec)
    ? Math.min(MAX_TIMEOUT_SEC, Math.max(MIN_TIMEOUT_SEC, Math.floor(script.timeoutSec)))
    : DEFAULT_TIMEOUT_SEC
  const rawArgs = Array.isArray(script.args) ? script.args : []
  const run = await runScriptWithStdin(
    interpreter.file,
    [...interpreter.prefix, resolved.file, ...rawArgs],
    cwd,
    JSON.stringify(payload),
    timeoutSec * 1000,
    signal,
  )
  if (!run.ok) {
    return { ok: false, error: run.error || 'skill-script-failed', detail: (run.detail || run.stderr || run.stdout || `exit ${run.code}`).slice(0, 800) }
  }
  const parsed = parseScriptJson(run.stdout)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: true, body: run.stdout.trim().slice(0, 65536), data: config.value }
  }
  if (parsed.ok === false) {
    return { ok: false, error: typeof parsed.error === 'string' && parsed.error ? parsed.error : 'skill-script-rejected', detail: String(parsed.detail || parsed.message || '').slice(0, 800) }
  }
  let nextData = config.value
  if (parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
    const merged = { ...config.value, ...parsed.data }
    const checked = validateDeclarativeConfig(definition, merged, { applyDefaults: false })
    if (!checked.ok) return checked
    nextData = checked.value
  }
  const body = typeof parsed.body === 'string' ? parsed.body.slice(0, 65536) : (typeof node.body === 'string' ? node.body : '')
  return {
    ok: true,
    body,
    data: nextData,
    ...(parsed.output && typeof parsed.output === 'object' && !Array.isArray(parsed.output) ? { output: parsed.output } : {}),
    ...(parsed.media && typeof parsed.media === 'object' && !Array.isArray(parsed.media) ? { media: parsed.media } : {}),
  }
}
