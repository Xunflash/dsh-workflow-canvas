const BLOCKED = new Set(['.git', '.ai-theater', 'node_modules'])
export const CHECK_CAPABILITIES = new Set(['auto:node-test', 'auto:node-check', 'auto:git-read'])

export function safeCheckPath(arg) {
  if (!arg || arg.startsWith('-') || arg.startsWith('/') || /^[A-Za-z]:/.test(arg)) return false
  const parts = arg.replace(/\/$/, '').split('/')
  return parts.length > 0 && parts.every((part) => part && part !== '.' && part !== '..' && !BLOCKED.has(part) && /^[\p{L}\p{N}._ -]+$/u.test(part))
}

export function checkCommandSpec(command) {
  if (typeof command !== 'string' || command.length > 512 || /[;&|$`<>\\\n\r\0]/.test(command)) return null
  const trimmed = command.trim()
  if (CHECK_CAPABILITIES.has(trimmed)) return { kind: 'capability', capability: trimmed }
  const tokens = command.match(/"[^"\n]*"|'[^'\n]*'|[^\s"']+/g) || []
  if (tokens.join(' ').replace(/\s+/g, ' ') !== trimmed.replace(/\s+/g, ' ')) return null
  const argv = tokens.map((token) => /^['"]/.test(token) ? token.slice(1, -1) : token)
  if (argv[0] === 'node' && argv[1] === '--test' && argv.slice(2).every((arg) => /^--test-concurrency=[1-9]\d*$/.test(arg) || safeCheckPath(arg))) {
    return { file: 'node', argv: argv.slice(1), kind: 'test', paths: argv.slice(2).filter((arg) => !arg.startsWith('--')) }
  }
  if (argv[0] === 'node' && argv[1] === '--check' && argv.length >= 3 && argv.slice(2).every(safeCheckPath)) {
    return { file: 'node', argv: argv.slice(1), kind: 'syntax', paths: argv.slice(2) }
  }
  if (argv[0] !== 'git') return null
  const args = argv.slice(1)
  if (args[0] === 'status' && args.slice(1).every((arg) => ['--short', '--porcelain', '--branch'].includes(arg))) return { file: 'git', argv: args, kind: 'read' }
  if (args[0] === 'diff') {
    const split = args.indexOf('--')
    const flags = split === -1 ? args.slice(1) : args.slice(1, split)
    const paths = split === -1 ? [] : args.slice(split + 1)
    if (!flags.every((arg) => ['--stat', '--numstat', '--name-only', '--check', '--cached', '--staged'].includes(arg))) return null
    if (split !== -1 && (!paths.length || !paths.every(safeCheckPath))) return null
    return { file: 'git', argv: ['diff', '--no-ext-diff', '--no-textconv', ...flags, '--', ...(paths.length ? paths : ['.'])], kind: 'read' }
  }
  if (args.length === 2 && args[0] === 'add' && args[1] === '-A') return { file: 'git', argv: ['add', '-A', '--', '.', ':(exclude).ai-theater'], kind: 'add' }
  if (args.length === 3 && args[0] === 'commit' && args[1] === '-m' && args[2].trim() && !args[2].startsWith('-')) return { file: 'git', argv: args, kind: 'commit' }
  return null
}

export function commandSatisfiesDeclared(command, allowed) {
  if (!allowed || !allowed.size || typeof command !== 'string') return ''
  if (allowed.has(command)) return command
  const split = command.indexOf(' -- ')
  const base = split > 0 ? command.slice(0, split) : ''
  if (base && allowed.has(base)) return base
  const parsed = checkCommandSpec(command)
  if (!parsed || parsed.kind === 'capability') return ''
  if (parsed.kind === 'test' && allowed.has('auto:node-test')) return 'auto:node-test'
  if (parsed.kind === 'syntax' && allowed.has('auto:node-check')) return 'auto:node-check'
  if (parsed.file === 'git' && parsed.kind === 'read' && allowed.has('auto:git-read')) return 'auto:git-read'
  return ''
}

export function validateChecks(checks) {
  if (checks === undefined) return { ok: true }
  if (!Array.isArray(checks) || checks.length > 4 || checks.some((command) => !checkCommandSpec(command))) {
    return { ok: false, error: 'unsupported-check', detail: 'checks must contain up to 4 supported commands (512 characters each): node --test [--test-concurrency=N] [workspace-relative test files], node --check <workspace-relative js files>, git status, git diff, git add -A, git commit -m message, or capability tokens auto:node-test, auto:node-check, auto:git-read. Checks run in the workspace without a shell; git requires a repository. Use [] when no command check is required.' }
  }
  return { ok: true }
}

export function checkCovers(successful, previous) {
  if (successful === previous) return true
  const current = checkCommandSpec(successful)
  const prior = checkCommandSpec(previous)
  if (current?.file !== 'git' || prior?.file !== 'git' || current.argv[0] !== 'diff' || prior.argv[0] !== 'diff') return false
  const currentSplit = current.argv.indexOf('--')
  const priorSplit = prior.argv.indexOf('--')
  const currentFlags = current.argv.slice(0, currentSplit).sort()
  const priorFlags = prior.argv.slice(0, priorSplit).sort()
  if (JSON.stringify(currentFlags) !== JSON.stringify(priorFlags)) return false
  const currentPaths = current.argv.slice(currentSplit + 1)
  return prior.argv.slice(priorSplit + 1).every((file) => currentPaths.some((scope) => scope === '.' || scope === file || file.startsWith(scope.replace(/\/$/, '') + '/')))
}
