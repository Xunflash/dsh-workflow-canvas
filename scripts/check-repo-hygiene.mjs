import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { compileGraphdownToOrchestration } from '../src/canvas/graphdown.js'
import { discoverSkillPacksSync } from '../src/canvas/skill-packs.js'

const AGENTS_MD_MAX_BYTES = 2048

const FORBIDDEN_TRACKED = [
  { pattern: /(?:^|\/)\.ai-theater(?:\/|$)/, reason: 'runtime-canvas-store' },
  { pattern: /(?:^|\/)\.agents\/skills(?:\/|$)/, reason: 'duplicate-skill-mirror' },
  { pattern: /(?:^|\/)node_modules(?:\/|$)/, reason: 'node-modules' },
  { pattern: /(?:^|\/)\.media-gateway\.json$/, reason: 'media-gateway-secret' },
  { pattern: /(?:^|\/)\.shot-qa\.json$/, reason: 'shot-qa-secret' },
  { pattern: /(?:^|\/)\.env(?:\..+)?$/, reason: 'dotenv-secret', allow: /(?:^|\/)\.env\.example$/ },
  { pattern: /\.tmp$/, reason: 'temp-file' },
  { pattern: /(?:^|\/)coverage(?:\/|$)/, reason: 'coverage-output' },
  { pattern: /(?:^|\/)\.theater-outputs(?:\/|$)/, reason: 'theater-output' },
  { pattern: /(?:^|\/)films(?:\/|$)/, reason: 'film-output' },
  { pattern: /(?:^|\/)\.archify(?:\/|$)/, reason: 'archify-output' },
  { pattern: /(?:^|\/)dist(?:\/|$)/, reason: 'dist-output' },
  { pattern: /(?:^|\/)build(?:\/|$)/, reason: 'build-output' },
  { pattern: /(?:^|\/)\.DS_Store$/, reason: 'ds-store' },
  { pattern: /\.log$/, reason: 'log-file' },
]

function posix(value) {
  return value.split(path.sep).join('/')
}

function walkFiles(rootDir, current = rootDir, out = []) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const full = path.join(current, entry.name)
    if (entry.isDirectory()) walkFiles(rootDir, full, out)
    else if (entry.isFile()) out.push(posix(path.relative(rootDir, full)))
  }
  return out
}

function trackedFiles(rootDir) {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return out.split('\0').filter(Boolean).map(posix).sort()
  } catch {
    return walkFiles(rootDir).sort()
  }
}

export function checkRepoHygiene(rootDir, { validatePacks = true } = {}) {
  const files = trackedFiles(rootDir)
  const forbidden = []
  for (const rel of files) {
    for (const rule of FORBIDDEN_TRACKED) {
      if (rule.pattern.test(rel) && !(rule.allow && rule.allow.test(rel))) {
        forbidden.push({ file: rel, reason: rule.reason })
        break
      }
    }
  }
  if (files.includes('AGENTS.md')) {
    const bytes = Buffer.byteLength(readFileSync(path.join(rootDir, 'AGENTS.md'), 'utf8'), 'utf8')
    if (bytes > AGENTS_MD_MAX_BYTES) {
      forbidden.push({ file: 'AGENTS.md', reason: `prose-budget-exceeded(${bytes}>${AGENTS_MD_MAX_BYTES})` })
    }
  }

  const packErrors = []
  let packCount = 0
  let templateCount = 0
  if (validatePacks) {
    const packsDir = path.join(rootDir, 'packs')
    let packDirs = []
    try {
      packDirs = readdirSync(packsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    } catch {
      packDirs = []
    }
    const discovered = discoverSkillPacksSync(rootDir)
    const byId = new Map(discovered.map((pack) => [pack.id, pack]))
    for (const dirName of packDirs) {
      const manifestPath = path.join(packsDir, dirName, 'canvas.json')
      let raw
      try {
        raw = JSON.parse(readFileSync(manifestPath, 'utf8'))
      } catch (error) {
        packErrors.push({ pack: dirName, error: `invalid-manifest: ${error.message}` })
        continue
      }
      const id = String(raw?.id || dirName)
      const loaded = byId.get(id)
      if (!loaded) {
        packErrors.push({ pack: dirName, error: 'pack-rejected-by-loader' })
        continue
      }
      packCount += 1
      for (const tpl of loaded.templates || []) {
        if (!String(tpl.file || '').endsWith('.gd.md')) continue
        templateCount += 1
        const tplPath = path.join(loaded.dir, tpl.file)
        let code
        try {
          code = readFileSync(tplPath, 'utf8')
        } catch (error) {
          packErrors.push({ pack: id, template: tpl.id, error: `unreadable-template: ${error.message}` })
          continue
        }
        const compiled = compileGraphdownToOrchestration(code, { cwd: rootDir })
        if (!compiled.ok) {
          packErrors.push({ pack: id, template: tpl.id, error: `${compiled.error}: ${compiled.detail || ''}`.trim() })
        }
      }
    }
  }

  return {
    ok: forbidden.length === 0 && packErrors.length === 0,
    files: files.length,
    packCount,
    templateCount,
    forbidden,
    packErrors,
  }
}

export function formatRepoHygieneReport(result) {
  if (result.ok) {
    return `repo-hygiene: ${result.files} tracked files, ${result.packCount} packs, ${result.templateCount} templates, 0 violations`
  }
  return [
    ...result.forbidden.map((item) => `forbidden(${item.reason}): ${item.file}`),
    ...result.packErrors.map((item) => `pack(${item.pack}${item.template ? `/${item.template}` : ''}): ${item.error}`),
  ].join('\n')
}

function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(path.resolve(entry)).href
}

if (invokedDirectly()) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url))
  const result = checkRepoHygiene(rootDir)
  console.log(formatRepoHygieneReport(result))
  process.exitCode = result.ok ? 0 : 1
}
