import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import path from 'node:path'

function readStdin() {
  return new Promise((resolve) => {
    let raw = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { raw += chunk })
    process.stdin.on('end', () => resolve(raw))
    process.stdin.on('error', () => resolve(raw))
  })
}

function inside(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep)
}

function runNodeCheck(cwd, args, timeout) {
  try {
    execFileSync(process.execPath, args, { cwd, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: true, detail: '' }
  } catch (error) {
    const stderr = String(error?.stderr || error?.stdout || error?.message || 'check-failed').trim().replace(/\s+/g, ' ')
    return { ok: false, detail: stderr.slice(0, 240) }
  }
}

async function main() {
  const raw = await readStdin()
  let payload = {}
  try { payload = JSON.parse(raw || '{}') } catch {}
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? path.resolve(payload.cwd) : process.cwd()
  const suiteMode = payload?.node?.data?.suiteMode === 'syntax' ? 'syntax' : 'verify'
  const inputs = Array.isArray(payload.inputs) ? payload.inputs : []
  const declaredFiles = []
  for (const input of inputs) {
    const list = Array.isArray(input?.data?.targetFiles) ? input.data.targetFiles : []
    for (const entry of list) {
      if (typeof entry === 'string' && entry.trim() && !declaredFiles.includes(entry.trim())) declaredFiles.push(entry.trim())
    }
  }
  const checks = []
  let failed = 0
  if (declaredFiles.length) {
    for (const rel of declaredFiles) {
      const resolved = path.resolve(cwd, rel)
      const exists = inside(cwd, resolved) && (() => {
        try { return statSync(resolved).isFile() } catch { return false }
      })()
      if (!exists) {
        failed += 1
        checks.push({ check: rel, status: 'fail', detail: 'file-not-found' })
        continue
      }
      if (/\.[cm]?js$/i.test(rel)) {
        const syntax = runNodeCheck(cwd, ['--check', resolved], 10_000)
        if (!syntax.ok) {
          failed += 1
          checks.push({ check: rel, status: 'fail', detail: syntax.detail || 'syntax-error' })
          continue
        }
        if (suiteMode === 'verify' && /\.test\.[cm]?js$/i.test(rel)) {
          const tested = runNodeCheck(cwd, ['--test', resolved], 25_000)
          if (!tested.ok) {
            failed += 1
            checks.push({ check: rel, status: 'fail', detail: tested.detail || 'test-failed' })
            continue
          }
        }
      }
      checks.push({ check: rel, status: 'pass' })
    }
  } else {
    checks.push({ check: 'upstream-received', status: inputs.length > 0 ? 'pass' : 'fail' })
    if (!inputs.length) failed += 1
  }
  const passedCount = checks.filter((item) => item.status === 'pass').length
  const verdict = failed === 0 ? 'pass' : 'fail'
  const summaryLines = checks.map((item) => `- ${item.check}: ${item.status}${item.detail ? ` (${item.detail})` : ''}`)
  const response = {
    ok: true,
    body: `Check suite verdict: **${verdict}** (${passedCount}/${checks.length} passed)\n\n${summaryLines.join('\n')}`,
    data: {
      suiteMode,
      verdict,
      passedCount,
    },
    output: {
      verdict,
      passedCount,
      totalCount: checks.length,
      checks,
    },
  }
  process.stdout.write(`${JSON.stringify(response)}\n`)
}

await main()
