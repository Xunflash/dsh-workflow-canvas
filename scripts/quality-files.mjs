import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))

export function sourceFiles(pattern = /\.(?:[cm]?js|css|html)$/) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
  return [...new Set(files.split('\0'))].filter((file) => file && !file.startsWith('.ai-theater/') && pattern.test(file) && existsSync(resolve(root, file))).sort()
}

export function absolute(file) {
  return resolve(root, file)
}
