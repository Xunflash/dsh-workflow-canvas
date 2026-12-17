import { readFile, stat } from 'node:fs/promises'
import { agentTimeoutMs, leadProductionWrite } from '../../logic.js'
import { sniffMedia } from '../runtime/upload.js'
import { resolveWorkspacePath } from '../runtime/worker-tools.js'

export function publicSettings(settings, skills = []) {
  return {
    skillMode: settings.skillMode === 'preset' ? 'preset' : 'free',
    runMode: settings.runMode === 'manual' ? 'manual' : 'auto',
    planInterview: settings.planInterview !== false,
    agentTimeoutMs: agentTimeoutMs(settings),
    skillAssignments: settings.skillAssignments || {},
    skills: skills.map((skill) => ({ name: skill.name, description: skill.description })),
  }
}

export function fail(error, detail = '') {
  const result = { ok: false, error }
  if (detail) result.detail = String(detail).slice(0, 800)
  return result
}

const ARTIFACT_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const ARTIFACT_MEDIA_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4'])
const ARTIFACT_IMAGE_BYTES = 20 * 1024 * 1024
const ARTIFACT_MEDIA_BYTES = 512 * 1024 * 1024
const SAFE_ARTIFACT_IMAGE = [/^https?:\/\/[^\s]+$/, /^\/ai-theater\/media\/[A-Za-z0-9._-]+$/, /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/]
const SAFE_ARTIFACT_MEDIA = [/^https?:\/\/[^\s]+$/, /^\/ai-theater\/media\/[A-Za-z0-9._-]+(?:#(?:image|video|audio))?$/, /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/]
export const MODEL_INHERITANCE_HINT = 'Omit provider and model on agent nodes to inherit sessionModel; when overriding, use exact provider and model from capabilities.models.'

export function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function cloneJson(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => cloneJson(item))
  const copy = {}
  for (const key of Object.keys(value)) copy[key] = cloneJson(value[key])
  return copy
}

function jsonProblem(value, depth) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return ''
  if (typeof value === 'number') return Number.isFinite(value) ? '' : 'non-finite number'
  if (typeof value !== 'object') return 'non-JSON value'
  if (depth > 8) return 'nesting exceeds 8'
  if (Array.isArray(value)) {
    for (const item of value) {
      const problem = jsonProblem(item, depth + 1)
      if (problem) return problem
    }
    return ''
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return 'not a plain object'
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') return 'unsafe key'
    const problem = jsonProblem(value[key], depth + 1)
    if (problem) return problem
  }
  return ''
}

function boundedRecord(value, error) {
  if (!isPlainRecord(value)) return fail(error, 'must be a plain object')
  const problem = jsonProblem(value, 0)
  if (problem) return fail(error, problem)
  try {
    if (Buffer.byteLength(JSON.stringify(value)) > 65536) return fail(error, 'exceeds 65536 bytes')
  } catch {
    return fail(error, 'not JSON')
  }
  return { ok: true, value: cloneJson(value) }
}

export function boundedStructured(args) {
  const fields = {}
  if (args && Object.hasOwn(args, 'data')) {
    const checked = boundedRecord(args.data, 'bad-data')
    if (!checked.ok) return checked
    fields.data = checked.value
  }
  if (args && Object.hasOwn(args, 'output')) {
    const checked = boundedRecord(args.output, 'bad-output')
    if (!checked.ok) return checked
    fields.output = checked.value
  }
  return { ok: true, fields }
}

function ownedValue(root, parts) {
  let current = root
  for (const part of parts) {
    if (!isPlainRecord(current) || !Object.hasOwn(current, part)) return { found: false }
    current = current[part]
  }
  return { found: true, value: current }
}

function ownedWrite(root, parts, value) {
  let current = root
  for (const part of parts.slice(0, -1)) current = current[part]
  current[parts[parts.length - 1]] = value
}

function safeArtifactImage(value) {
  return typeof value === 'string' && SAFE_ARTIFACT_IMAGE.some((pattern) => pattern.test(value))
}

async function publishImageEntry(store, value, root) {
  if (value === '' || safeArtifactImage(value)) return { ok: true, value }
  if (typeof value !== 'string' || !value.trim()) return fail('bad-artifact-image', 'image field must be a string or an array of strings')
  const resolved = await resolveWorkspacePath(root, value)
  if (!resolved) return fail('bad-artifact-image', 'image path is outside the workspace')
  let buffer
  try {
    const info = await stat(resolved)
    if (!info.isFile() || info.size <= 0 || info.size > ARTIFACT_IMAGE_BYTES) return fail('bad-artifact-image', 'image file is missing or too large')
    buffer = await readFile(resolved)
  } catch {
    return fail('bad-artifact-image', 'image file is missing')
  }
  if (!buffer.length || buffer.length > ARTIFACT_IMAGE_BYTES) return fail('bad-artifact-image', 'image file is missing or too large')
  const mime = sniffMedia(buffer)
  if (!ARTIFACT_IMAGE_MIME.has(mime)) return fail('bad-artifact-image', 'image file is not a supported image')
  const saved = await store.saveBuffer(buffer, mime, 'image').catch(() => null)
  if (!saved?.id) return fail('bad-artifact-image', 'image file could not be published')
  return { ok: true, value: `/ai-theater/media/${saved.id}`, media: { id: saved.id, kind: 'image', mime, remoteUrl: '' } }
}

async function publishImageValue(store, value, root) {
  if (Array.isArray(value)) {
    if (value.length > 8 || value.some((item) => typeof item !== 'string')) return fail('bad-artifact-image', 'image field must be a string or an array of at most 8 strings')
    const next = []
    let media = null
    for (const item of value) {
      const published = await publishImageEntry(store, item, root)
      if (!published.ok) return published
      if (!media && published.media) media = published.media
      next.push(published.value)
    }
    return { ok: true, value: next, media }
  }
  if (typeof value !== 'string') return fail('bad-artifact-image', 'image field must be a string or an array of strings')
  return publishImageEntry(store, value, root)
}

function safeArtifactMedia(value) {
  return typeof value === 'string' && SAFE_ARTIFACT_MEDIA.some((pattern) => pattern.test(value))
}

export async function publishMediaEntry(store, value, root) {
  if (value === '' || safeArtifactMedia(value)) return { ok: true, value }
  if (typeof value !== 'string' || !value.trim()) return fail('bad-artifact-media', 'media field must be a string or an array of strings')
  const resolved = await resolveWorkspacePath(root, value)
  if (!resolved) return fail('bad-artifact-media', 'media path is outside the workspace')
  let buffer
  try {
    const info = await stat(resolved)
    if (!info.isFile() || info.size <= 0 || info.size > ARTIFACT_MEDIA_BYTES) return fail('bad-artifact-media', 'media file is missing or too large')
    buffer = await readFile(resolved)
  } catch {
    return fail('bad-artifact-media', 'media file is missing')
  }
  if (!buffer.length || buffer.length > ARTIFACT_MEDIA_BYTES) return fail('bad-artifact-media', 'media file is missing or too large')
  const mime = sniffMedia(buffer)
  if (!ARTIFACT_MEDIA_MIME.has(mime)) return fail('bad-artifact-media', 'media file is not a supported image, video, or audio format')
  const kind = mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'image'
  if (kind === 'image' && buffer.length > ARTIFACT_IMAGE_BYTES) return fail('bad-artifact-media', 'image file is too large')
  const saved = await store.saveBuffer(buffer, mime, kind).catch(() => null)
  if (!saved?.id) return fail('bad-artifact-media', 'media file could not be published')
  return { ok: true, value: kind === 'image' ? `/ai-theater/media/${saved.id}` : `/ai-theater/media/${saved.id}#${kind}`, media: { id: saved.id, kind, mime, remoteUrl: '' } }
}

async function publishMediaValue(store, value, root) {
  if (Array.isArray(value)) {
    if (value.length > 8 || value.some((item) => typeof item !== 'string')) return fail('bad-artifact-media', 'media field must be a string or an array of at most 8 strings')
    const next = []
    let media = null
    for (const item of value) {
      const published = await publishMediaEntry(store, item, root)
      if (!published.ok) return published
      if (!media && published.media) media = published.media
      next.push(published.value)
    }
    return { ok: true, value: next, media }
  }
  if (typeof value !== 'string') return fail('bad-artifact-media', 'media field must be a string or an array of strings')
  return publishMediaEntry(store, value, root)
}

export async function publishDeclaredMedia(store, definition, data, output, root) {
  const next = { data, output }
  let primaryMedia = null
  for (const field of Array.isArray(definition?.card?.fields) ? definition.card.fields : []) {
    if ((field?.display !== 'image' && field?.display !== 'media') || !Array.isArray(field.path) || (field.path[0] !== 'data' && field.path[0] !== 'output')) continue
    const side = field.path[0]
    const parts = field.path.slice(1).filter((part) => typeof part === 'string' && part)
    if (!isPlainRecord(next[side]) || !parts.length) continue
    const located = ownedValue(next[side], parts)
    if (!located.found) continue
    const published = field.display === 'media'
      ? await publishMediaValue(store, located.value, root)
      : await publishImageValue(store, located.value, root)
    if (!published.ok) return published
    if (!primaryMedia && published.media) primaryMedia = published.media
    ownedWrite(next[side], parts, published.value)
  }
  return { ok: true, data: next.data, output: next.output, media: primaryMedia }
}

export function stampSavedText(node, sessionId) {
  if (typeof sessionId === 'string' && sessionId.length > 0) node.writer = { source: 'child', sessionId }
  else node.writer = { source: 'model', sessionId: '' }
}

export function leadWriteFailure(project, patches) {
  const list = Array.isArray(patches) ? patches : [patches]
  if (list.some((patch) => leadProductionWrite(project, patch))) return fail('lead-write')
  return null
}

function abortedByTimeout(signal) {
  return signal?.aborted === true && signal.reason?.name === 'TimeoutError'
}

export function executionAbortMessage(signal) {
  return abortedByTimeout(signal) ? signal.reason.message : 'aborted'
}

export function pickProject(data, projectId) {
  if (typeof projectId !== 'string' || projectId.trim() === '') return data.projects[data.activeProjectId] || null
  return data.projects[projectId] || null
}
