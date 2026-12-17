import path from 'node:path'
import { cleanNodeData } from '../../node-types.js'

export const NODE_WIDTH = 280

export const NODE_HEIGHT = 240

const NODE_GAP = 32

export const THINKING = ['', 'low', 'medium', 'high', 'xhigh', 'max']

export const EDGE_ROLES = ['source', 'feedback', 'skill', 'target']

export function workPath(cwd, raw) {
  const root = path.resolve(String(cwd || ''))
  if (!root || root === path.parse(root).root) return ''
  const text = String(raw || '').trim().replace(/\\/g, '/')
  if (!text || text.startsWith('/') || text.includes('\0')) return ''
  const parts = text.split('/').filter((part) => part && part !== '.')
  if (!parts.length || parts.some((part) => part === '..' || part === '.git' || part === '.ai-theater' || part === 'node_modules')) return ''
  const target = path.resolve(root, ...parts)
  if (target !== root && !target.startsWith(root + path.sep)) return ''
  return target
}

function cleanChannel(value) {
  if (!Array.isArray(value)) return []
  return value.slice(-40).map((item) => ({
    from: clip(item?.from, 80),
    text: asText(item?.text),
    at: clip(item?.at, 40),
  })).filter((item) => item.text)
}

export function agentTimeoutMs(value) {
  const raw = value && typeof value === 'object' ? value.agentTimeoutMs : value
  const milliseconds = Number(raw)
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return 0
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(60000, Math.round(milliseconds)))
}

export function teamMemberName(name, id) {
  const given = String(name || '').trim()
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(given) && given !== 'lead' && given.length <= 64) return given
  const hex = String(id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)
  return `canvas-${hex || 'agent'}`
}

function cleanRuns(value) {
  if (!Array.isArray(value)) return []
  return value.slice(-200).map((run) => ({
    at: clip(run?.at, 40),
    targetId: clip(run?.targetId, 80),
    targetTitle: clip(run?.targetTitle, 120),
    effort: clip(run?.effort, 40),
    sessionId: clip(run?.sessionId, 80),
    workflowId: clip(run?.workflowId, 80),
    round: Number.isInteger(run?.round) && run.round > 0 ? clampInt(run.round, 1, Number.MAX_SAFE_INTEGER, 0) : 0,
    status: clip(run?.status, 40),
    error: clip(run?.error, 4000),
    ...(run?.recoveredFrom === 'child-fault' ? { recoveredFrom: 'child-fault' } : {}),
    contextManifest: cleanNodeData(run?.contextManifest),
    errors: Array.isArray(run?.errors) ? run.errors.slice(-16).map((error) => typeof error === 'string' ? clip(error, 4000) : { name: clip(error?.name, 80), message: clip(error?.message, 4000) }) : [],
    tools: Array.isArray(run?.tools) ? run.tools.slice(-1000).map((tool) => ({ name: clip(tool?.name, 80), ok: tool?.ok === true, truncated: tool?.truncated === true, error: clip(tool?.error, 4000), detail: clip(tool?.detail, 4000) })) : [],
    skills: Array.isArray(run?.skills) ? run.skills.map((name) => clip(name, 80)).filter(Boolean).slice(0, 32) : [],
    messages: Array.isArray(run?.messages) ? run.messages.slice(-16).map((message) => ({
      role: message?.role === 'user' ? 'user' : 'assistant',
      text: clip(message?.text, 16000),
    })).filter((message) => message.text) : [],
  })).filter((run) => run.messages.length || run.error || run.errors.length || run.tools.length || run.contextManifest || run.sessionId)
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function asText(value) {
  return typeof value === 'string' ? value : ''
}

function clip(value, max) {
  const text = typeof value === 'string' ? value : ''
  return text.length > max ? text.slice(0, max) : text
}

function cleanResumeAt(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) return ''
  return Number.isFinite(Date.parse(text)) ? text : ''
}

function cleanNames(value, max) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map((item) => clip(String(item), 80)).filter(Boolean))].slice(0, max)
}

function cleanCards(value) {
  const cards = value && typeof value === 'object' ? value : {}
  return {
    identity: asText(cards.identity),
    intent: asText(cards.intent),
    exit: asText(cards.exit),
  }
}

function cleanSlots(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const slots = []
  for (const slot of value) {
    const id = clip(slot?.id, 80)
    if (!id || seen.has(id)) continue
    seen.add(id)
    slots.push({ id, text: asText(slot?.text) })
    if (slots.length >= 80) break
  }
  return slots
}

function finite(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export {
  NODE_GAP,
  asText,
  clampInt,
  cleanCards,
  cleanChannel,
  cleanNames,
  cleanResumeAt,
  cleanRuns,
  cleanSlots,
  clip,
  finite,
}
