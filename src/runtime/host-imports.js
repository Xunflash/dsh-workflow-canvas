import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const GLOBAL_DSH_ROOTS = [
  '/usr/lib/node_modules/@deepseek-ai/dsh',
  '/usr/local/lib/node_modules/@deepseek-ai/dsh',
]

function packageJson(root) {
  return path.join(root, 'package.json')
}

function tryResolve(origin, specifier) {
  try { return createRequire(origin).resolve(specifier) } catch { return '' }
}

export function resolveDshRoot(env = process.env) {
  const fromEnv = typeof env?.DSH_ROOT === 'string' ? env.DSH_ROOT.trim() : ''
  if (fromEnv && existsSync(fromEnv)) return path.resolve(fromEnv)
  const resolved = tryResolve(import.meta.url, '@deepseek-ai/dsh/package.json')
  if (resolved) return path.dirname(resolved)
  for (const candidate of GLOBAL_DSH_ROOTS) {
    if (existsSync(packageJson(candidate))) return candidate
  }
  return ''
}

export function createDshRequire(from = import.meta.url) {
  const root = resolveDshRoot()
  if (root && existsSync(packageJson(root))) return createRequire(pathToFileURL(packageJson(root)).href)
  return createRequire(from)
}

function hostOrigins(env, root) {
  const origins = []
  const selected = root === undefined ? resolveDshRoot(env) : root
  if (selected && existsSync(packageJson(selected))) origins.push(pathToFileURL(packageJson(selected)).href)
  origins.push(import.meta.url)
  for (const candidate of GLOBAL_DSH_ROOTS) {
    if (existsSync(packageJson(candidate))) origins.push(pathToFileURL(packageJson(candidate)).href)
    const nestedRoot = path.join(candidate, 'node_modules')
    if (existsSync(nestedRoot)) origins.push(pathToFileURL(path.join(nestedRoot, 'package.json')).href)
  }
  return [...new Set(origins)]
}

export function loadHostModule(packageName, options = {}) {
  const env = options.env || process.env
  const searchPaths = Array.isArray(options.searchPaths) ? options.searchPaths : null
  const origins = searchPaths
    ? searchPaths.filter((file) => typeof file === 'string' && file && existsSync(file)).map((file) => pathToFileURL(file).href)
    : hostOrigins(env, options.root)
  for (const origin of origins) {
    try { return createRequire(origin)(packageName) } catch {}
  }
  return null
}

export function loadHostExport(packageName, exportName, options = {}) {
  const loaded = loadHostModule(packageName, options)
  if (!loaded) return null
  if (loaded[exportName] != null) return loaded[exportName]
  if (loaded.default && loaded.default[exportName] != null) return loaded.default[exportName]
  return null
}

export function loadSchemastery() {
  const loaded = loadHostModule('@deepseek-ai/schemastery')
  if (!loaded) return null
  if (typeof loaded.object === 'function') return loaded
  if (loaded.default && typeof loaded.default.object === 'function') return loaded.default
  return loaded
}

export function fallbackCreateUserMessage(input) {
  const content = Array.isArray(input?.content) ? input.content.map((block) => ({ ...block })) : []
  const source = input?.source && typeof input.source === 'object' ? { ...input.source } : { kind: 'user' }
  return { role: 'user', content, source }
}

export function createUserMessage(input) {
  const factory = loadHostExport('@deepseek-ai/dsh-llm', 'createUserMessage')
  if (typeof factory === 'function') return factory(input)
  return fallbackCreateUserMessage(input)
}

export function prepareImageFile(...args) {
  const factory = loadHostExport('@deepseek-ai/dsh-attachment-local', 'prepareImageFile')
  if (typeof factory !== 'function') return Promise.reject(Object.assign(new Error('prepare-image-unavailable'), { code: 'prepare-image-unavailable' }))
  return factory(...args)
}
