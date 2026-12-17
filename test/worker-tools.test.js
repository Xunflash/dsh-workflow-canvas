import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, open, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { gitReadTool, globTool, parseCheckCommand, readFileTool, resolveWorkspacePath, runCheckTool, runProcess, writeFileTool } from '../src/runtime/worker-tools.js'

const exec = promisify(execFile)

async function workspace(run) {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-worker-tools-'))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}

async function initGit(root) {
  await exec('/usr/bin/git', ['init', '-q', root])
  await exec('/usr/bin/git', ['-C', root, 'config', 'user.name', 'Canvas Test'])
  await exec('/usr/bin/git', ['-C', root, 'config', 'user.email', 'canvas@example.invalid'])
  await writeFile(path.join(root, 'file.js'), 'original\n')
  await exec('/usr/bin/git', ['-C', root, 'add', 'file.js'])
  await exec('/usr/bin/git', ['-C', root, '-c', 'commit.gpgSign=false', 'commit', '-qm', 'initial'])
}

test('workspace tools read/write normal paths and reject traversal or protected directories', async () => workspace(async (root) => {
  const write = writeFileTool(root)
  const read = readFileTool(root)
  const created = await write.execute({ path: 'src/module.js', content: 'export const ready = true\n' })
  assert.equal(created.ok, true)
  assert.equal(created.changed, true)
  assert.equal((await write.execute({ path: 'src/module.js', content: 'export const ready = true\n' })).changed, false)
  assert.equal((await read.execute({ path: 'src/module.js' })).content, 'export const ready = true\n')
  assert.equal((await read.execute({ path: path.join(root, 'src/module.js') })).content, 'export const ready = true\n')
  assert.equal((await write.execute({ path: path.join(root, 'absolute.txt'), content: 'inside' })).ok, true)
  for (const file of ['../escape', '/tmp/escape', '.git/config', '.ai-theater/canvas.json', 'node_modules/a', 'a/../../escape', 'C:\\escape']) {
    assert.equal((await write.execute({ path: file, content: 'bad' })).error, 'bad-path')
    assert.equal((await read.execute({ path: file })).error, 'bad-path')
  }
  assert.equal(await resolveWorkspacePath('', 'file.js'), '')
  assert.equal(await resolveWorkspacePath('/', 'file.js'), '')
  assert.equal((await read.execute({ path: 'missing.js' })).error, 'no-file')
  assert.equal((await read.execute({ path: 'src' })).error, 'no-file')
  assert.equal((await write.execute({ path: 'src', content: 'wrong target' })).error, 'not-file')
}))

test('large files are read with a bounded buffer and are not read back in full before overwriting', async () => workspace(async (root) => {
  const huge = path.join(root, 'huge.txt')
  const file = await open(huge, 'w')
  try { await file.truncate(1024 * 1024 * 1024) } finally { await file.close() }
  const result = await readFileTool(root).execute({ path: 'huge.txt' })
  assert.equal(result.ok, true)
  assert.equal(result.content.length, 8000)
  assert.equal(result.hasMore, true)
  assert.notEqual(result.truncated, true)
  assert.equal(result.nextOffset, 8000)
  const written = await writeFileTool(root).execute({ path: 'huge.txt', content: 'small' })
  assert.equal(written.changed, true)
  assert.equal(await readFile(huge, 'utf8'), 'small')
}))

test('small text edits preserve Unicode and validate the whole batch before writing', async () => workspace(async (root) => {
  const write = writeFileTool(root)
  const file = path.join(root, 'scene.html')
  const original = '\ufeff鹈鹕🚲\r\nconst radius = 1;\r\nrepeat repeat\r\n'
  await writeFile(file, original)
  for (const replacements of [
    [{ oldText: 'radius = 1', newText: 'radius = 2' }, { oldText: 'missing', newText: 'changed' }],
    [{ oldText: 'repeat', newText: 'changed' }],
  ]) {
    assert.equal((await write.execute({ path: 'scene.html', replacements })).error, 'edit-match')
    assert.equal(await readFile(file, 'utf8'), original)
  }
  const replacements = [{ oldText: 'radius = 1', newText: 'radius = 2' }, { oldText: 'repeat repeat', newText: 'single' }]
  assert.equal((await write.execute({ path: file, replacements })).changed, true)
  assert.equal(await readFile(file, 'utf8'), '\ufeff鹈鹕🚲\r\nconst radius = 2;\r\nsingle\r\n')
  assert.equal((await write.execute({ path: file, replacements: [{ oldText: 'radius = 2', newText: 'radius = 2' }] })).changed, false)
  for (const replacements of [[], [{ oldText: '', newText: 'x' }], [{ oldText: 'x' }]]) {
    assert.equal((await write.execute({ path: file, replacements })).error, 'bad-edit')
  }
  assert.equal((await write.execute({ path: file, content: 'both', replacements })).error, 'bad-edit')
  assert.equal((await write.execute({ path: 'missing.html', replacements })).error, 'no-file')
  assert.equal((await write.execute({ path: '.ai-theater/canvas.json', replacements })).error, 'bad-path')
  await writeFile(path.join(root, 'binary'), Buffer.from([0xff, 0xfe]))
  assert.equal((await write.execute({ path: 'binary', replacements })).error, 'not-text')
  assert.equal((await write.execute({ path: file, replacements: [{ oldText: 'single', newText: 'x'.repeat(200000) }] })).error, 'too-large')
}))

test('paged text reads retain every UTF-8 byte and make the end of a long file reachable', async () => workspace(async (root) => {
  const content = '\ufeff' + '鹈鹕🚲\n'.repeat(1600) + 'FINAL_ASSERTION'
  await writeFile(path.join(root, 'large.html'), content)
  const read = readFileTool(root)
  const pages = []
  let offset = 0
  for (;;) {
    const result = await read.execute({ path: 'large.html', offset, limit: 1000 })
    assert.equal(result.ok, true)
    assert.equal(result.offset, offset)
    assert.ok(result.nextOffset > offset)
    assert.ok(Buffer.byteLength(result.content) <= 1003)
    pages.push(result.content)
    offset = result.nextOffset
    if (!result.hasMore) break
  }
  assert.equal(pages.join(''), content)
  assert.equal(offset, Buffer.byteLength(content))
  assert.equal((await read.execute({ path: 'large.html', offset })).content, '')
  const snapped = await read.execute({ path: 'large.html', offset: 1, limit: 16 })
  assert.equal(snapped.ok, true)
  assert.equal(snapped.offset, 0)
  assert.equal(snapped.requestedOffset, 1)
  assert.equal(snapped.aligned, true)
  assert.ok(snapped.content.startsWith('\ufeff鹈鹕'))
  const midChar = await read.execute({ path: 'large.html', offset: 4, limit: 16 })
  assert.equal(midChar.ok, true)
  assert.equal(midChar.offset, 3)
  assert.equal(midChar.aligned, true)
  const bigLimit = await read.execute({ path: 'large.html', offset: 0, limit: 12000 })
  assert.equal(bigLimit.ok, true)
  assert.ok(bigLimit.nextOffset >= 12000)
  for (const range of [{ offset: -1 }, { offset: offset + 1 }, { limit: 0 }, { limit: 16001 }, { offset: 1.5 }]) {
    assert.equal((await read.execute({ path: 'large.html', ...range })).error, 'bad-range')
  }
  const blockedRead = await read.execute({ path: '.ai-theater/canvas.json' })
  assert.equal(blockedRead.error, 'bad-path')
  assert.match(blockedRead.detail, /protected internal directory/)
  const fileAsGlobDir = await globTool(root).execute({ pattern: '*', path: 'large.html' })
  assert.equal(fileAsGlobDir.error, 'bad-path')
  assert.match(fileAsGlobDir.detail, /not a file/)
}))

test('existing and dangling symlinks cannot read or write outside the workspace', async () => workspace(async (root) => {
  const inside = path.join(root, 'workspace')
  const outside = path.join(root, 'outside')
  await mkdir(inside)
  await mkdir(outside)
  await writeFile(path.join(outside, 'secret'), 'SECRET')
  await symlink(outside, path.join(inside, 'escape'))
  await symlink(path.join(outside, 'not-created'), path.join(inside, 'dangling'))
  await mkdir(path.join(inside, '.git'))
  await symlink(path.join(inside, '.git'), path.join(inside, 'protected-alias'))
  for (const name of ['escape/secret', 'escape/new', 'dangling', 'protected-alias/config']) {
    assert.equal((await readFileTool(inside).execute({ path: name })).error, 'bad-path')
    assert.equal((await writeFileTool(inside).execute({ path: name, content: 'BAD' })).error, 'bad-path')
  }
  assert.equal(await readFile(path.join(outside, 'secret'), 'utf8'), 'SECRET')
  await assert.rejects(readFile(path.join(outside, 'not-created')))
}))

test('glob finds relative files with bounded wildcard and recursive patterns', async () => workspace(async (root) => {
  await mkdir(path.join(root, 'src', 'nested'), { recursive: true })
  for (const name of ['root.js', 'src/a.js', 'src/ab.js', 'src/nested/b.js', 'src/nested/notes.txt']) await writeFile(path.join(root, name), '')
  const glob = globTool(root)
  assert.deepEqual((await glob.execute({ pattern: '**/*.js' })).files, ['root.js', 'src/a.js', 'src/ab.js', 'src/nested/b.js'])
  assert.deepEqual((await glob.execute({ pattern: '*' })).files, ['root.js'])
  assert.deepEqual((await glob.execute({ pattern: 'src/?.js', path: '.' })).files, ['src/a.js'])
  assert.deepEqual((await glob.execute({ pattern: '**/?.js', path: 'src' })).files, ['src/a.js', 'src/nested/b.js'])
  assert.deepEqual((await glob.execute({ pattern: '*.txt', path: 'src/nested' })).files, ['src/nested/notes.txt'])
  assert.deepEqual((await glob.execute({ pattern: '**/*.{js,txt}', path: path.join(root, 'src/nested') })).files, ['src/nested/b.js', 'src/nested/notes.txt'])
  assert.deepEqual((await glob.execute({ pattern: 'missing*' })).files, [])
}))

test('glob excludes protected directories and every symlink, including explicit search paths', async () => workspace(async (root) => {
  const inside = path.join(root, 'workspace')
  const outside = path.join(root, 'outside')
  await mkdir(inside)
  await mkdir(outside)
  await writeFile(path.join(outside, 'secret.js'), 'SECRET')
  await mkdir(path.join(inside, 'src'))
  await writeFile(path.join(inside, 'src', 'safe.js'), 'SAFE')
  for (const protectedName of ['.git', '.ai-theater', 'node_modules']) {
    await mkdir(path.join(inside, 'src', protectedName))
    await writeFile(path.join(inside, 'src', protectedName, 'hidden.js'), 'SECRET')
  }
  await symlink(outside, path.join(inside, 'escape'))
  await symlink(path.join(inside, 'src'), path.join(inside, 'alias'))
  await symlink(path.join(outside, 'secret.js'), path.join(inside, 'linked.js'))
  await symlink(path.join(outside, 'missing'), path.join(inside, 'dangling'))
  const glob = globTool(inside)
  assert.deepEqual(await glob.execute({ pattern: '**/*' }), { ok: true, files: ['src/safe.js'] })
  for (const search of ['escape', 'alias', 'dangling', 'linked.js', 'src/.git', 'src/.ai-theater', 'src/node_modules', '../outside', '/tmp', 'C:\\escape', 'src/../src', 'missing']) {
    assert.equal((await glob.execute({ pattern: '**/*', path: search })).error, 'bad-path', search)
  }
  for (const pattern of ['../*.js', '/tmp/*', 'C:/escape/*', '**/../*', '', '\0']) assert.equal((await glob.execute({ pattern })).error, 'bad-pattern', pattern)
  assert.equal((await globTool('/').execute({ pattern: '*' })).error, 'bad-path')
  assert.equal(await readFile(path.join(outside, 'secret.js'), 'utf8'), 'SECRET')
}))

test('glob caps returned files and reports incomplete results', async () => workspace(async (root) => {
  await Promise.all(Array.from({ length: 1005 }, (_, index) => writeFile(path.join(root, `file-${index}.js`), '')))
  const result = await globTool(root).execute({ pattern: '*.js' })
  assert.equal(result.ok, true)
  assert.equal(result.files.length, 1000)
  assert.equal(result.truncated, true)
}))

test('glob bounds recursive directory depth and reports unvisited descendants', async () => workspace(async (root) => {
  const nested = path.join(root, ...Array(34).fill('nested'))
  await mkdir(nested, { recursive: true })
  await writeFile(path.join(nested, 'too-deep.js'), '')
  await writeFile(path.join(root, 'visible.js'), '')
  const result = await globTool(root).execute({ pattern: '**/*.js' })
  assert.deepEqual(result, { ok: true, files: ['visible.js'], truncated: true })
}))

test('checks accept only supported listed commands, never executable injection or git escapes', () => {
  for (const command of ['node --test', 'node --test --test-concurrency=1', 'git status', 'git diff --stat', 'git add -A', 'git commit -m canvas-dev-loop', 'git commit -m "canvas development loop"']) assert.ok(parseCheckCommand(command), command)
  for (const command of ['node -e "process.exit()"', 'node --test; touch pwned', 'node --test --import=evil', 'git config core.hooksPath evil', 'git -c alias.test=evil test', 'git commit --amend', 'git diff --ext-diff', 'git show', 'sh -c evil', '../git status', 'node --test | cat', 'git commit -m "unterminated']) assert.equal(parseCheckCommand(command), null, command)
})

test('run_check rejects unlisted commands even if they are otherwise supported', async () => workspace(async (root) => {
  assert.equal((await runCheckTool(root, ['git status']).execute({ command: 'git diff --stat' })).error, 'not-allowed')
  assert.equal((await runCheckTool(root, ['node -e 1']).execute({ command: 'node -e 1' })).error, 'bad-args')
  assert.equal((await runCheckTool(root, []).execute({ command: 'git status' })).error, 'no-check')
}))

test('node checks execute selected workspace tests, reject escaping paths and report empty discovery', async () => workspace(async (root) => {
  assert.equal((await runCheckTool(root, ['node --test']).execute({ command: 'node --test' })).error, 'no-tests')
  await mkdir(path.join(root, 'test'))
  await writeFile(path.join(root, 'test', 'selected.test.js'), "import test from 'node:test'; import assert from 'node:assert/strict'; test('workspace cwd', () => assert.equal(process.cwd(), " + JSON.stringify(root) + '))')
  const command = 'node --test --test-concurrency=1 test/selected.test.js'
  const result = await runCheckTool(root, [command]).execute({ command })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.match(result.output, /# pass 1/)
  assert.equal(result.cwd, root)
  await symlink(tmpdir(), path.join(root, 'escape'))
  assert.equal((await runCheckTool(root, ['node --test escape/outside.test.js']).execute({ command: 'node --test escape/outside.test.js' })).error, 'bad-path')
  for (const invalid of ['node --test ../outside.test.js', 'node --test .ai-theater/test.js', 'node --test --import=bad']) assert.equal(parseCheckCommand(invalid), null)
}))

test('git reads disable external diff and textconv programs', async () => workspace(async (root) => {
  await initGit(root)
  await writeFile(path.join(root, 'file.js'), 'changed\n')
  await writeFile(path.join(root, '.gitattributes'), '*.js diff=hostile\n')
  await exec('/usr/bin/git', ['-C', root, 'config', 'diff.hostile.command', 'definitely-no-such-command'])
  await exec('/usr/bin/git', ['-C', root, 'config', 'diff.hostile.textconv', 'definitely-no-such-command'])
  await exec('/usr/bin/git', ['-C', root, 'config', 'core.fsmonitor', 'definitely-no-such-command'])
  const diff = await gitReadTool(root).execute({ command: 'diff' })
  assert.equal(diff.ok, true, diff.detail)
  assert.match(diff.output, /changed/)
  assert.equal((await gitReadTool(root).execute({ command: 'status' })).ok, true)
  assert.equal((await gitReadTool(root).execute({ command: 'show' })).ok, true)
  assert.equal((await gitReadTool(root).execute({ command: 'log' })).ok, true)
  assert.equal((await gitReadTool(root).execute({ command: 'show', rev: '--output=bad' })).error, 'bad-args')
}))

test('git patch reads exclude root and nested protected contents from worktree diffs and committed shows', async () => workspace(async (root) => {
  await initGit(root)
  const protectedFiles = ['.ai-theater/canvas.json', 'nested/.ai-theater/canvas.json', 'node_modules/dependency.js', 'nested/node_modules/dependency.js']
  for (const [index, name] of protectedFiles.entries()) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), `SECRET_COMMITTED_${index}\n${'private'.repeat(4000)}\n`)
  }
  await writeFile(path.join(root, 'file.js'), 'PUBLIC_COMMITTED_CHANGE\n')
  await exec('/usr/bin/git', ['-C', root, 'add', '--', 'file.js', ...protectedFiles])
  await exec('/usr/bin/git', ['-C', root, '-c', 'commit.gpgSign=false', 'commit', '-qm', 'fixture'])
  for (const [index, name] of protectedFiles.entries()) await writeFile(path.join(root, name), `SECRET_WORKTREE_${index}\n${'hidden'.repeat(4000)}\n`)
  await writeFile(path.join(root, 'file.js'), 'PUBLIC_UNSTAGED_CHANGE\n')
  const read = gitReadTool(root)
  const diff = await read.execute({ command: 'diff' })
  const show = await read.execute({ command: 'show' })
  const checkDiff = await runCheckTool(root, ['git diff']).execute({ command: 'git diff' })
  for (const result of [diff, show, checkDiff, await read.execute({ command: 'show', rev: 'HEAD' })]) {
    assert.equal(result.ok, true, result.detail)
    assert.doesNotMatch(result.output, /SECRET_|private|hidden|\.ai-theater|node_modules/)
    assert.notEqual(result.truncated, true)
  }
  assert.match(diff.output, /PUBLIC_UNSTAGED_CHANGE/)
  assert.match(checkDiff.output, /PUBLIC_UNSTAGED_CHANGE/)
  assert.match(show.output, /PUBLIC_COMMITTED_CHANGE/)
  assert.equal((await read.execute({ command: 'diff', rev: 'file.js' })).output, diff.output)
  assert.equal((await read.execute({ command: 'diff', rev: './file.js' })).output, diff.output)
  for (const name of ['.ai-theater/canvas.json', 'nested/.ai-theater', 'node_modules/dependency.js', 'nested/node_modules/dependency.js', '.git/config', 'nested/.git/config', '../file.js', '/tmp/file.js']) {
    assert.equal((await read.execute({ command: 'diff', rev: name })).error, 'bad-path', name)
  }
  assert.equal((await read.execute({ command: 'status' })).ok, true)
  assert.equal((await read.execute({ command: 'log' })).ok, true)
}))

test('git add excludes canvas state and commit refuses protected staged files without changing the index', async () => workspace(async (root) => {
  await initGit(root)
  await mkdir(path.join(root, '.ai-theater'))
  await writeFile(path.join(root, '.ai-theater', 'canvas.json'), '{}')
  await writeFile(path.join(root, 'file.js'), 'changed\n')
  const checks = runCheckTool(root, ['git add -A', 'git commit -m canvas-dev-loop'])
  assert.equal((await checks.execute({ command: 'git add -A' })).ok, true)
  let staged = await exec('/usr/bin/git', ['-C', root, 'diff', '--cached', '--name-only'])
  assert.equal(staged.stdout.trim(), 'file.js')
  await exec('/usr/bin/git', ['-C', root, 'add', '.ai-theater/canvas.json'])
  assert.equal((await checks.execute({ command: 'git commit -m canvas-dev-loop' })).error, 'protected-staged-path')
  staged = await exec('/usr/bin/git', ['-C', root, 'diff', '--cached', '--name-only'])
  assert.match(staged.stdout, /\.ai-theater/)
  assert.match(staged.stdout, /file.js/)
}))

test('process runner caps output and reports timeout', async () => workspace(async (root) => {
  const output = await runProcess(process.execPath, ['-e', 'process.stdout.write("x".repeat(30000))'], root, 5000)
  assert.equal(output.ok, true)
  assert.equal(output.output.length, 20000)
  const timeout = await runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], root, 30)
  assert.equal(timeout.ok, false)
  assert.equal(timeout.error, 'timeout')
}))

test('process runner pins the C locale and English git errors under a Chinese parent environment', async () => workspace(async (root) => {
  const moduleUrl = new URL('../src/runtime/worker-tools.js', import.meta.url).href
  const expectedEnvironment = {
    LC_ALL: 'C', LANG: 'C', LANGUAGE: 'C', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_EXTERNAL_DIFF: '', GIT_DIFF_OPTS: '',
  }
  const inspectEnvironment = `console.log(JSON.stringify(Object.fromEntries(${JSON.stringify(Object.keys(expectedEnvironment))}.map((name) => [name, process.env[name]]))))`
  const source = `
    import { gitReadTool, runCheckTool, runProcess } from ${JSON.stringify(moduleUrl)}
    const cwd = process.cwd()
    const environment = await runProcess(process.execPath, ['-e', ${JSON.stringify(inspectEnvironment)}], cwd)
    const git = await runProcess('/usr/bin/git', ['status'], cwd)
    const read = await gitReadTool(cwd).execute({ command: 'status' })
    const check = await runCheckTool(cwd, ['git status']).execute({ command: 'git status' })
    console.log(JSON.stringify({ environment, git, read, check }))
  `
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', source], {
    cwd: root,
    env: { ...process.env, LC_ALL: 'zh_CN.UTF-8', LANG: 'zh_CN.UTF-8', LANGUAGE: 'zh_CN:zh', GIT_CEILING_DIRECTORIES: root },
  })
  const result = JSON.parse(stdout)
  assert.equal(result.environment.ok, true)
  const environment = JSON.parse(result.environment.output)
  assert.deepEqual(environment, expectedEnvironment)
  for (const outcome of [result.git, result.read, result.check]) {
    assert.equal(outcome.ok, false)
    assert.equal(outcome.code, 128)
    assert.match(outcome.output || outcome.detail, /fatal: not a git repository/)
  }
}))
