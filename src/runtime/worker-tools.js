import { spawn } from 'node:child_process'
import { access, lstat, mkdir, open, opendir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CHECK_CAPABILITIES, checkCommandSpec, commandSatisfiesDeclared } from './check-commands.js'

const BLOCKED = new Set(['.git', '.ai-theater', 'node_modules'])
const GIT_OPTIONS = ['--no-pager', '-c', 'core.pager=cat', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false']
const GIT_READ_EXCLUDES = [...BLOCKED].flatMap((name) => [`:(exclude,glob)**/${name}`, `:(exclude,glob)**/${name}/**`])

export async function workerEnvironment(cwd, { includeChecks = true } = {}) {
  const directories = [...new Set((process.env.PATH || '').split(path.delimiter).filter((directory) => path.isAbsolute(directory)))]
  const executables = { node: process.execPath }
  for (const name of ['git', 'agent-browser', 'chromium', 'google-chrome', 'firefox', 'python3']) {
    for (const directory of directories) {
      const file = path.join(directory, name)
      if (await access(file, 1).then(() => true, () => false)) { executables[name] = file; break }
    }
  }
  return {
    cwd,
    executables,
    ...(includeChecks ? {
      checks: {
        optional: true,
        maxCommands: 4,
        examples: ['node --test test/acceptance.test.js', 'node --check index.js', 'git diff --check', 'auto:node-test'],
        execution: 'Declared checks run in this workspace without a shell. Git commands require a repository. Unsupported commands reject graph admission.',
      },
    } : {}),
  }
}

function inside(root, target) {
  return target === root || target.startsWith(root + path.sep)
}

function workspaceParts(cwd, root, raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) return null
  let name = raw.trim().replace(/\\/g, '/')
  if (/^[a-zA-Z]:/.test(name) || name.split('/').some((part) => part === '..' || BLOCKED.has(part))) return null
  if (path.isAbsolute(name)) {
    const base = [path.resolve(cwd), root].find((candidate) => inside(candidate, name))
    if (!base) return null
    name = path.relative(base, name)
  }
  return name.split('/').filter((part) => part && part !== '.')
}

export async function resolveWorkspacePath(cwd, raw) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || path.resolve(cwd) === path.parse(cwd).root) return ''
  let root
  try { root = await realpath(cwd) } catch { return '' }
  if (root === path.parse(root).root) return ''
  const parts = workspaceParts(cwd, root, raw)
  if (!parts?.length) return ''
  let target = root
  for (const part of parts) {
    const next = path.join(target, part)
    try { target = await realpath(next) } catch (error) {
      if (error?.code !== 'ENOENT') return ''

      const existing = await lstat(next).catch(() => null)
      if (existing?.isSymbolicLink()) return ''
      target = next
    }
    if (!inside(root, target) || path.relative(root, target).split(path.sep).some((item) => BLOCKED.has(item))) return ''
  }
  return target === root ? '' : target
}

export function takeCapped(bucket, chunk) {
  if (bucket.text.length >= 20000) return
  bucket.text = (bucket.text + chunk.toString()).slice(0, 20000)
}

function childEnv() {
  const env = { ...process.env, LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_EXTERNAL_DIFF: '', GIT_DIFF_OPTS: '' }

  for (const key of Object.keys(env)) if (key.startsWith('NODE_TEST_')) delete env[key]
  return env
}

export function runProcess(file, argv, cwd, timeoutMs = 120000, signal = null) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, error: 'aborted', code: 1, output: '', tail: '' })
      return
    }
    const child = spawn(file, argv, {
      cwd, stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv(),
      detached: process.platform !== 'win32',
    })
    const bucket = { text: '' }
    let tail = ''
    let timedOut = false
    let aborted = false
    const killTree = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {}
    }
    const onAbort = () => {
      aborted = true
      killTree()
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
    const capture = (chunk) => { takeCapped(bucket, chunk); tail = (tail + chunk.toString()).slice(-4000) }
    child.stdout?.on('data', capture)
    child.stderr?.on('data', capture)
    const timer = setTimeout(() => {
      timedOut = true
      killTree()
    }, timeoutMs)
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
    }
    child.on('error', (error) => {
      cleanup()
      resolve({ ok: false, error: 'run', detail: String(error?.message || error).slice(0, 400) })
    })
    child.on('close', (code) => {
      cleanup()
      killTree()
      resolve({ ok: code === 0 && !timedOut && !aborted, code: code ?? 1, output: bucket.text, tail, ...(aborted ? { error: 'aborted' } : timedOut ? { error: 'timeout' } : code === 0 ? {} : { error: 'run' }) })
    })
  })
}

export function toolOutput() {
  return { schema: { type: 'object', additionalProperties: true }, render(_args, value) { return [{ type: 'text', text: JSON.stringify(value ?? null) }] } }
}

function tool(name, description, properties, required, execute, timeoutMs = 20000) {
  return { name, description, timeoutMs, output: toolOutput(), parameters: { type: 'object', additionalProperties: false, properties, required }, execute }
}

function git(argv, cwd, timeout = 20000) {
  return runProcess('/usr/bin/git', [...GIT_OPTIONS, ...argv], cwd, timeout)
}

export function gitReadTool(cwd, pinned = null) {
  return tool('git_read', 'Read git status, diff, log, or show without external diff programs, pagers, or file changes. Patches exclude protected directories.', {
    command: { type: 'string', enum: ['status', 'diff', 'log', 'show'] }, rev: { type: 'string' },
  }, ['command'], async (args) => {
    const command = args?.command
    if (!['status', 'diff', 'log', 'show'].includes(command)) return { ok: false, error: 'bad-command' }
    const rev = typeof args?.rev === 'string' ? args.rev.trim() : ''
    if (pinned) {
      if (command !== 'show' || !/^[a-f0-9]{40,64}$/.test(pinned.commit || '') || !/^[a-f0-9]{40,64}$/.test(pinned.baseCommit || '') || rev && rev !== pinned.commit) return { ok: false, error: 'pinned-commit-required' }
      const result = await git(['diff', '--no-ext-diff', '--no-textconv', pinned.baseCommit, pinned.commit, '--', '.', ...GIT_READ_EXCLUDES], cwd)
      if (!result.ok) return { ok: false, error: 'git', detail: result.output || result.detail || '' }
      const output = `Pinned baseline ${pinned.baseCommit}\nPinned candidate ${pinned.commit}\nCumulative skill changes:\n${result.output}`
      return { ok: true, output: output.slice(0, 16000), ...(output.length > 16000 ? { truncated: true } : {}) }
    }
    if (rev && (rev.startsWith('-') || !/^[A-Za-z0-9._/^~@{}-]{1,80}$/.test(rev))) return { ok: false, error: 'bad-args' }
    if (command === 'diff' && rev && (path.posix.isAbsolute(rev) || rev.split('/').some((part) => part === '..' || BLOCKED.has(part)))) return { ok: false, error: 'bad-path' }
    const argv = command === 'status' ? ['status', '--short']
      : command === 'diff' ? ['diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--', rev || '.', ...GIT_READ_EXCLUDES]
        : command === 'log' ? ['log', '--no-show-signature', '--no-ext-diff', '--no-textconv', '-n', '20', '--oneline', ...(rev ? [rev] : [])]
          : ['show', '--no-show-signature', '--no-ext-diff', '--no-textconv', '--format=medium', rev || 'HEAD', '--', '.', ...GIT_READ_EXCLUDES]
    const result = await git(argv, cwd)
    if (!result.ok) return { ok: false, error: 'git', code: result.code, detail: result.output || result.detail || '' }
    return { ok: true, output: result.output.slice(0, 16000), ...(result.output.length > 16000 ? { truncated: true } : {}) }
  })
}

function badPathDetail(cwd, raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) return 'Path must be a non-empty workspace path.'
  const normalized = raw.trim().replace(/\\/g, '/')
  const blocked = normalized.split('/').find((part) => BLOCKED.has(part))
  if (blocked) return `Directory "${blocked}" is a protected internal directory and cannot be accessed.`
  if (normalized.split('/').includes('..') || /^[a-zA-Z]:/.test(normalized)) return 'Path cannot escape the workspace root or use ".." traversal.'
  if (path.isAbsolute(normalized) && typeof cwd === 'string' && path.isAbsolute(cwd)) {
    const resolvedCwd = path.resolve(cwd)
    if (!inside(resolvedCwd, normalized)) return 'Absolute path must stay inside the workspace root.'
  }
  return 'Path must stay inside the workspace without symlinks or protected directories (.ai-theater, .git, node_modules).'
}

export function readFileTool(cwd) {
  return tool('read_file', 'Read a UTF-8 workspace text file in bounded pages. Use nextOffset as offset to continue reading the same path; do not read host spill files. offset and limit are byte counts; limit defaults to 8000 (max 16000). Mid-character offsets snap cleanly to the nearest UTF-8 boundary. Paths must remain inside the workspace (protected directories .ai-theater, .git, node_modules are blocked).', {
    path: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 16000 },
  }, ['path'], async (args) => {
    const requestedOffset = args?.offset ?? 0
    const limit = args?.limit ?? 8000
    if (!Number.isSafeInteger(requestedOffset) || requestedOffset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 16000) return { ok: false, error: 'bad-range' }
    const target = await resolveWorkspacePath(cwd, args?.path)
    if (!target) return { ok: false, error: 'bad-path', detail: badPathDetail(cwd, args?.path) }
    try {
      const info = await stat(target)
      if (!info.isFile()) return { ok: false, error: 'no-file' }
      if (requestedOffset > info.size) return { ok: false, error: 'bad-range', size: info.size }
      const file = await open(target, 'r')
      try {
        const probeStart = Math.max(0, requestedOffset - 3)
        const leadBack = requestedOffset - probeStart
        const buffer = Buffer.alloc(Math.min(info.size - probeStart, leadBack + limit + 4))
        const { bytesRead } = await file.read(buffer, 0, buffer.length, probeStart)
        let startIdx = Math.min(leadBack, bytesRead)
        while (startIdx > 0 && startIdx < bytesRead && (buffer[startIdx] & 0xc0) === 0x80) startIdx -= 1
        const offset = probeStart + startIdx
        const available = bytesRead - startIdx
        let end = Math.min(limit, available)
        while (end < available && (buffer[startIdx + end] & 0xc0) === 0x80) end += 1
        let content
        try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(startIdx, startIdx + end)) }
        catch { return { ok: false, error: 'not-text', detail: 'Use read_image for supported images.' } }
        const nextOffset = offset + end
        return { ok: true, content, offset, ...(offset !== requestedOffset ? { requestedOffset, aligned: true } : {}), nextOffset, size: info.size, hasMore: nextOffset < info.size,
          ...(nextOffset < info.size ? { detail: 'This is a complete page, not the complete file. Continue with read_file on this path using nextOffset.' } : {}) }
      } finally { await file.close() }
    } catch { return { ok: false, error: 'no-file' } }
  })
}

function globSegment(pattern, name) {
  let cursor = 0
  let index = 0
  let star = -1
  let restart = 0
  while (index < name.length) {
    if (pattern[cursor] === '?' || pattern[cursor] === name[index]) { cursor += 1; index += 1 }
    else if (pattern[cursor] === '*') { star = cursor; cursor += 1; restart = index }
    else if (star >= 0) { cursor = star + 1; restart += 1; index = restart }
    else return false
  }
  while (pattern[cursor] === '*') cursor += 1
  return cursor === pattern.length
}

function globMatches(pattern, parts) {
  let states = new Set([0])
  for (const segment of pattern) {
    const next = new Set()
    for (const index of states) {
      if (segment === '**') for (let end = index; end <= parts.length; end += 1) next.add(end)
      else if (index < parts.length && globSegment(segment, parts[index])) next.add(index + 1)
    }
    states = next
  }
  return states.has(parts.length)
}

function globVariants(pattern) {
  let variants = [pattern]
  for (let round = 0; round < 8; round += 1) {
    if (variants.every((value) => !/[{}]/.test(value))) return variants
    const next = []
    for (const value of variants) {
      const group = value.match(/\{([^{}]+)\}/)
      if (!group || !group[1].includes(',')) return null
      for (const choice of group[1].split(',')) {
        if (!choice || choice.includes('/')) return null
        next.push(value.slice(0, group.index) + choice + value.slice(group.index + group[0].length))
        if (next.length > 32) return null
      }
    }
    variants = next
  }
  return null
}

export function globTool(cwd) {
  return tool('glob', 'Find workspace files by *, ?, ** or {html,js} patterns. Search paths may be relative or absolute inside the workspace; results are relative. Protected directories and symlinks are excluded. Results and traversal are bounded.', {
    pattern: { type: 'string' }, path: { type: 'string' },
  }, ['pattern'], async (args) => {
    const pattern = typeof args?.pattern === 'string' ? args.pattern.trim() : ''
    const raw = args?.path === undefined ? '.' : args.path
    if (!pattern || pattern.length > 512 || pattern.includes('\0') || pattern.includes('\\') || path.posix.isAbsolute(pattern) || /^[a-zA-Z]:/.test(pattern)) return { ok: false, error: 'bad-pattern' }
    const segments = pattern.split('/').filter((part) => part && part !== '.')
    if (!segments.length || segments.length > 64 || segments.some((part) => part === '..')) return { ok: false, error: 'bad-pattern' }
    const variants = globVariants(segments.join('/'))?.map((value) => value.split('/'))
    if (!variants || /[\[\]]/.test(pattern)) return { ok: false, error: 'bad-pattern' }
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || path.resolve(cwd) === path.parse(cwd).root
      || typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) return { ok: false, error: 'bad-path', detail: badPathDetail(cwd, raw) }
    let root
    let base
    try {
      root = await realpath(cwd)
      if (root === path.parse(root).root) return { ok: false, error: 'bad-path', detail: 'Workspace root cannot be filesystem root.' }
      const parts = workspaceParts(cwd, root, raw)
      if (!parts) return { ok: false, error: 'bad-path', detail: badPathDetail(cwd, raw) }
      base = root
      for (const part of parts) {
        base = path.join(base, part)
        const info = await lstat(base)
        if (info.isSymbolicLink()) return { ok: false, error: 'bad-path', detail: 'glob.path cannot traverse symlinks.' }
        if (!info.isDirectory()) return { ok: false, error: 'bad-path', detail: 'glob.path must be a directory inside the workspace, not a file.' }
      }
      if (!(await lstat(base)).isDirectory()) return { ok: false, error: 'bad-path', detail: 'glob.path must be a directory inside the workspace, not a file.' }
    } catch (error) {
      return { ok: false, error: 'bad-path', detail: error?.code === 'ENOENT' ? `Directory "${raw}" does not exist in the workspace.` : badPathDetail(cwd, raw) }
    }
    const files = []
    const queue = [{ directory: base, parts: [] }]
    const maxDepth = Math.min(32, segments.includes('**') ? 32 : segments.length)
    let visited = 0
    let directories = 0
    let truncated = false
    while (queue.length && !truncated) {
      const current = queue.shift()
      let directory
      try {
        const info = await lstat(current.directory)
        if (info.isSymbolicLink() || !info.isDirectory() || !inside(root, await realpath(current.directory))) continue
        directory = await opendir(current.directory)
        directories += 1
        for await (const entry of directory) {
          visited += 1
          if (visited > 10000) { truncated = true; break }
          if (BLOCKED.has(entry.name) || entry.isSymbolicLink()) continue
          const relative = [...current.parts, entry.name]
          const target = path.join(current.directory, entry.name)
          if (entry.isFile() && variants.some((variant) => globMatches(variant, relative))) {
            files.push(path.relative(root, target).split(path.sep).join('/'))
            if (files.length >= 1000) { truncated = true; break }
          } else if (entry.isDirectory()) {
            if (relative.length < maxDepth && directories + queue.length < 1000) queue.push({ directory: target, parts: relative })
            else if (segments.includes('**') || relative.length < segments.length) truncated = true
          }
        }
      } catch { truncated = true }
    }
    files.sort()
    return { ok: true, files, ...(truncated ? { truncated: true } : {}) }
  })
}

export function writeFileTool(cwd) {
  return tool('write_file', 'Write workspace text with either content for a complete file or replacements for small edits to an existing file. Each oldText must match exactly once; replacements apply in order and the entire batch is validated before writing. Prefer replacements when changing an existing file. Protected directories and escaping symlinks are forbidden. Unchanged text succeeds without writing.', {
    path: { type: 'string' }, content: { type: 'string' },
    replacements: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object', additionalProperties: false,
      properties: { oldText: { type: 'string', minLength: 1 }, newText: { type: 'string' } }, required: ['oldText', 'newText'] } },
  }, ['path'], async (args) => {
    const editing = args?.replacements !== undefined
    if (editing && (args.content !== undefined || !Array.isArray(args.replacements) || !args.replacements.length || args.replacements.length > 32
      || args.replacements.some((edit) => typeof edit?.oldText !== 'string' || !edit.oldText || typeof edit.newText !== 'string'))) return { ok: false, error: 'bad-edit' }
    if (editing ? args.replacements.reduce((size, edit) => size + edit.oldText.length + edit.newText.length, 0) > 200000
      : typeof args?.content !== 'string' || args.content.length > 200000) return { ok: false, error: 'too-large' }
    const target = await resolveWorkspacePath(cwd, args.path)
    if (!target) return { ok: false, error: 'bad-path', detail: badPathDetail(cwd, args.path) }
    try {
      const previous = await stat(target).catch((error) => {
        if (error?.code === 'ENOENT') return null
        throw error
      })
      if (previous && !previous.isFile()) return { ok: false, error: 'not-file', detail: 'Choose a file path inside this directory, rather than the directory itself.' }
      let content = args.content
      if (editing) {
        if (!previous) return { ok: false, error: 'no-file' }
        if (previous.size > 800000) return { ok: false, error: 'too-large' }
        let original
        try { original = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(target)) }
        catch { return { ok: false, error: 'not-text' } }
        content = original
        for (const [index, edit] of args.replacements.entries()) {
          const start = content.indexOf(edit.oldText)
          if (start < 0 || content.indexOf(edit.oldText, start + 1) >= 0) return { ok: false, error: 'edit-match', index,
            detail: 'oldText must match exactly once. Read the current file and include enough surrounding text; no changes were written.' }
          content = content.slice(0, start) + edit.newText + content.slice(start + edit.oldText.length)
          if (content.length > 200000) return { ok: false, error: 'too-large' }
        }
        if (content === original) return { ok: true, path: target, changed: false }
      } else if (previous?.size === Buffer.byteLength(content, 'utf8') && await readFile(target, 'utf8') === content) return { ok: true, path: target, changed: false }
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, content, 'utf8')
      return { ok: true, path: target, changed: true }
    } catch { return { ok: false, error: 'write' } }
  })
}

export function parseCheckCommand(command) {
  const parsed = checkCommandSpec(command)
  if (!parsed || parsed.kind === 'capability') return null
  if (parsed.file === 'node') {
    return parsed.kind === 'syntax'
      ? { ...parsed, file: process.execPath, argv: ['--check', ...parsed.argv.slice(1)] }
      : { ...parsed, file: process.execPath, argv: ['--test', '--test-reporter=tap', ...parsed.argv.slice(1)] }
  }
  return { ...parsed, file: '/usr/bin/git', argv: [...GIT_OPTIONS, ...parsed.argv, ...(parsed.argv[0] === 'diff' ? GIT_READ_EXCLUDES : [])] }
}

export function runCheckTool(cwd, checks) {
  const allowed = new Set(Array.isArray(checks) ? checks : [])
  return tool('run_check', 'Run a declared workspace verification command without a shell. Supports declared node --test, node --check, and git commands, plus auto:node-test, auto:node-check, and auto:git-read capabilities when declared on this node. Zero discovered tests is not a pass.', { command: { type: 'string' } }, ['command'], async (args, exec = {}) => {
    if (!allowed.size) return { ok: false, error: 'no-check', detail: 'This node has no declared checks. Report the result with edit_node or ask the lead to configure checks.' }
    const command = typeof args?.command === 'string' ? args.command.trim() : ''
    const satisfied = commandSatisfiesDeclared(command, allowed)
    if (!satisfied) return { ok: false, error: 'not-allowed', allowed: [...allowed] }
    const parsed = parseCheckCommand(command)
    if (!parsed) return { ok: false, error: 'bad-args' }
    if (parsed.kind === 'add' || parsed.kind === 'commit') {
      const root = await git(['rev-parse', '--show-toplevel'], cwd)
      let current = ''
      try { current = await realpath(cwd) } catch {}
      if (!root.ok || root.output.trim() !== current) return { ok: false, error: 'not-worktree-root' }
    }
    if (parsed.kind === 'commit') {
      const protectedFiles = await git(['diff', '--cached', '--name-only', '--no-ext-diff', '--no-textconv', '--', '.ai-theater'], cwd)
      if (!protectedFiles.ok || protectedFiles.output.trim()) return { ok: false, error: 'protected-staged-path', output: protectedFiles.output || '' }
    }
    if (parsed.kind === 'test' || parsed.kind === 'syntax') {
      for (const name of parsed.paths) if (!await resolveWorkspacePath(cwd, name)) return { ok: false, error: 'bad-path', path: name }
    }
    const result = await runProcess(parsed.file, parsed.argv, cwd, 120000, exec?.signal)
    const empty = parsed.kind === 'test' && result.ok && /^# tests 0$/m.test(result.tail || result.output)
    return { ok: result.ok === true && !empty, code: Number.isInteger(result.code) ? result.code : 1, cwd, output: result.output || '', satisfied: CHECK_CAPABILITIES.has(satisfied) ? satisfied : command, ...(empty ? { error: 'no-tests', detail: 'No tests were discovered. Write a node:test test in the workspace or select its relative path in checks.' } : !result.ok ? { error: result.error || 'run' } : {}) }
  }, 120000)
}

function safeScriptArg(value, root) {
  if (typeof value !== 'string' || value.length > 512 || value.includes('\0') || /[\r\n]/.test(value)) return null
  const parts = value.replace(/\\/g, '/').split('/')
  if (parts.some((part) => part === '..' || BLOCKED.has(part))) return null
  if (path.isAbsolute(value)) {
    const resolved = path.resolve(value)
    if (!inside(root, resolved)) return null
  }
  return value
}

function scriptInterpreter(file) {
  const ext = path.extname(file).toLowerCase()
  if (ext === '.mjs' || ext === '.js' || ext === '.cjs') return { file: process.execPath, prefix: [] }
  if (ext === '.py') return { file: 'python3', prefix: [] }
  if (ext === '.sh') return { file: '/bin/sh', prefix: [] }
  return null
}

export function runSkillScriptTool(cwd, allowedScripts = [], resolveScript = null) {
  const allowed = new Set((Array.isArray(allowedScripts) ? allowedScripts : []).map((item) => `${item.skill}/${item.script}`))
  return tool('run_skill_script', 'Run an executable helper script bundled in an attached skill scripts/ directory inside the current workspace without a shell. Pass skill name, script filename, an array of literal CLI arguments, and optional timeoutSec (5-300, default 90).', {
    skill: { type: 'string' },
    script: { type: 'string' },
    args: { type: 'array', items: { type: 'string' }, maxItems: 24 },
    timeoutSec: { type: 'number', minimum: 5, maximum: 300 },
  }, ['skill', 'script'], async (args, exec = {}) => {
    if (!allowed.size || typeof resolveScript !== 'function') return { ok: false, error: 'no-skill-script', detail: 'No executable scripts are attached to this node.' }
    const skill = typeof args?.skill === 'string' ? args.skill.trim() : ''
    const script = typeof args?.script === 'string' ? args.script.trim() : ''
    if (!allowed.has(`${skill}/${script}`)) return { ok: false, error: 'not-allowed', allowed: [...allowed] }
    const resolved = resolveScript(cwd, skill, script)
    if (!resolved?.file) return { ok: false, error: 'no-file', detail: `Skill script "${skill}/${script}" was not found.` }
    const interpreter = scriptInterpreter(resolved.file)
    if (!interpreter) return { ok: false, error: 'unsupported-script', detail: `Unsupported script extension for "${script}".` }
    let root = ''
    try { root = await realpath(cwd) } catch { return { ok: false, error: 'bad-cwd' } }
    const rawArgs = Array.isArray(args?.args) ? args.args : []
    if (rawArgs.length > 24) return { ok: false, error: 'bad-args', detail: 'Too many script arguments (max 24).' }
    const safeArgs = []
    for (const item of rawArgs) {
      const cleaned = safeScriptArg(item, root)
      if (cleaned === null) return { ok: false, error: 'bad-args', detail: `Rejected unsafe script argument ${JSON.stringify(item)}.` }
      safeArgs.push(cleaned)
    }
    const timeoutMs = Number.isFinite(args?.timeoutSec) ? Math.min(300, Math.max(5, Math.floor(args.timeoutSec))) * 1000 : 90000
    const result = await runProcess(interpreter.file, [...interpreter.prefix, resolved.file, ...safeArgs], cwd, timeoutMs, exec?.signal)
    return {
      ok: result.ok === true,
      code: Number.isInteger(result.code) ? result.code : 1,
      skill,
      script,
      output: result.output || '',
      tail: result.tail || '',
      ...(result.ok ? {} : { error: result.error || 'run', ...(result.detail ? { detail: result.detail } : {}) }),
    }
  }, 305000)
}
