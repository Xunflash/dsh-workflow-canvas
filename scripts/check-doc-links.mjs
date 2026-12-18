import { access, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT_MARKDOWN = ['AGENTS.md', 'README.md', 'README.zh-CN.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md']
const LEAK_FILES = [
  'AGENTS.md',
  'README.md',
  'README.zh-CN.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'docs/architecture.md',
  'docs/README.md',
  'cordis.patch.yml',
  'package.json',
  '.github/ISSUE_TEMPLATE/config.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'website/index.html',
  'website/app.js',
]
const PRIVATE_LEAK = /(?<!\d)192\.168\.\d+\.\d+|https?:\/\/(?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.|\/home\/[A-Za-z0-9._-]+\/|\/Users\/[A-Za-z0-9._-]+\/|C:\\Users\\[A-Za-z0-9._-]+\\|sk-[A-Za-z0-9_-]{20,}|gh[po]_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|[A-Za-z0-9._%+-]+@(?:gmail|qq|163|126|outlook|hotmail)\.com/i

function referencedPath(destination) {
  let target = destination.trim()
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim()
  const space = /\s/.exec(target)
  if (space) target = target.slice(0, space.index)
  if (!target || target.startsWith('#')) return null
  const lower = target.toLowerCase()
  if (
    lower.startsWith('http://')
    || lower.startsWith('https://')
    || lower.startsWith('mailto:')
    || lower.startsWith('file:')
    || lower.startsWith('t3-thread:')
  ) return null
  const bare = target.split('#', 1)[0].split('?', 1)[0]
  if (!bare || path.isAbsolute(bare) || /^[A-Za-z]:[\\/]/.test(bare)) return null
  try {
    return decodeURIComponent(bare)
  } catch {
    return bare
  }
}

async function readText(file) {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function markdownFiles(rootDir) {
  const files = []
  for (const rel of ROOT_MARKDOWN) {
    if (await readText(path.join(rootDir, rel)) !== null) files.push(rel)
  }
  let entries
  try {
    entries = await readdir(path.join(rootDir, 'docs'), { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return files
    throw error
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith('.md')) files.push(`docs/${entry.name}`)
  }
  return files
}

async function exists(file) {
  try {
    await access(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false
    throw error
  }
}

export async function checkDocLinks(rootDir) {
  const files = await markdownFiles(rootDir)
  const broken = []
  let links = 0
  for (const rel of files) {
    const text = await readText(path.join(rootDir, rel))
    if (text === null) continue
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      for (const match of lines[index].matchAll(/\[(?:[^\]\n]*)\]\(([^)\n]+)\)/g)) {
        const target = referencedPath(match[1])
        if (!target) continue
        links += 1
        const resolved = path.resolve(path.dirname(path.join(rootDir, rel)), target)
        if (!(await exists(resolved))) broken.push({ file: rel, line: index + 1, target })
      }
    }
  }
  const leaks = []
  for (const rel of LEAK_FILES) {
    const text = await readText(path.join(rootDir, rel))
    if (text === null) continue
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      if (!PRIVATE_LEAK.test(lines[index])) continue
      leaks.push({ file: rel, line: index + 1, text: lines[index].trim() })
    }
  }
  return {
    ok: broken.length === 0 && leaks.length === 0,
    files: files.length,
    links,
    broken,
    leaks,
  }
}

export function formatDocLinkReport(result) {
  if (result.ok) return `doc-links: ${result.files} files, ${result.links} links, 0 broken, 0 leaks`
  return [
    ...result.broken.map((item) => `broken: ${item.file}:${item.line} -> ${item.target}`),
    ...result.leaks.map((item) => `leak: ${item.file}:${item.line}: ${item.text}`),
  ].join('\n')
}

function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(path.resolve(entry)).href
}

if (invokedDirectly()) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url))
  const result = await checkDocLinks(rootDir)
  console.log(formatDocLinkReport(result))
  process.exitCode = result.ok ? 0 : 1
}
