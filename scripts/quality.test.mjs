import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { ESLint } from 'eslint'
import { parseFragment } from 'parse5'
import { checkSkillMirrors, formatSkillMirrorReport } from './check-skill-mirrors.mjs'
import { checkDocLinks, formatDocLinkReport } from './check-doc-links.mjs'
import { checkImportGraph, formatImportGraphReport } from './check-import-cycles.mjs'
import { checkRepoHygiene, formatRepoHygieneReport } from './check-repo-hygiene.mjs'
import { cleanSource, normalizeCommentWhitespace } from './quality-comments.mjs'
import { absolute, root } from './quality-files.mjs'

test('JavaScript cleanup preserves hashbangs, directives, ASI, regexes and literal content', () => {
  const source = '#!/usr/bin/env node\n"use strict";\nconst url = "https://host/a/*keep*/";\nconst re = /https?:\\/\\//;\nconst value = `//keep ${1 /*drop*/ + 2} /*keep*/`;\nfunction f() { return /*drop\nsecond line*/ 9 }\n//drop\nglobalThis.result = [url, re.test(url), value, f()];'
  const cleaned = cleanSource(source)
  const before = {}
  const after = {}
  vm.runInNewContext(source, before)
  vm.runInNewContext(cleaned.code, after)
  assert.equal(JSON.stringify(after.result), JSON.stringify(before.result))
  assert.equal(cleaned.findings.length, 3)
  assert.ok(cleaned.code.startsWith('#!/usr/bin/env node\n"use strict";'))
  assert.equal(cleanSource(cleaned.code).findings.length, 0)
})

test('comment cleanup cannot join JavaScript tokens or lose line terminators', () => {
  for (const newline of ['\n', '\r\n', '\u2028', '\u2029']) {
    const source = `const value = 1 +/*drop*/+2; function f() { return /*drop${newline}*/ value }`
    assert.doesNotThrow(() => cleanSource(source))
    assert.ok(cleanSource(source).code.includes(newline))
  }
})

test('CSS parsing removes comments and preserves quoted comment markers and URLs', () => {
  const source = '/*drop*/ .a { color: red; /*drop*/ content: "/*keep*/"; background: url(https://host/*keep*/x); }'
  const result = cleanSource(source, 'asset.css')
  assert.equal(result.findings.length, 2)
  assert.ok(result.code.includes('"/*keep*/"'))
  assert.ok(result.code.includes('https://host/*keep*/x'))
  assert.equal(cleanSource(result.code, 'asset.css').findings.length, 0)
  assert.throws(() => cleanSource('.a/**/.b { color: r/**/ed }', 'asset.css'), /token boundaries/)
})

test('HTML parsing distinguishes comments from attributes, text and raw script strings', () => {
  const source = '<!--drop--><div title="<!--keep-->">&lt;!--keep--&gt;</div><template><!--drop--></template><script>const x="<!--keep-->"; /*drop*/</script><style>/*drop*/ .a { content:"/*keep*/" }</style>'
  const result = cleanSource(source, 'asset.html')
  assert.equal(result.findings.length, 4)
  assert.ok(result.code.includes('title="<!--keep-->"'))
  assert.ok(result.code.includes('const x="<!--keep-->";'))
  assert.ok(result.code.includes('content:"/*keep*/"'))
  assert.equal(cleanSource(result.code, 'asset.html').findings.length, 0)
})

test('static client assets are checked inside escaped strings and template literals', () => {
  const source = 'const CSS = `/*drop*/ .a{content:"/*keep*/"}`; const HTML = "<!--drop--><p>\\\"quoted\\\"</p>"; globalThis.result=[CSS,HTML];'
  const result = cleanSource(source, 'client.assets.js')
  const context = {}
  vm.runInNewContext(result.code, context)
  assert.equal(context.result[0], ' .a{content:"/*keep*/"}')
  assert.equal(context.result[1], '<p>"quoted"</p>')
  assert.equal(cleanSource(result.code, 'client.assets.js').findings.length, 0)
})

test('computed identifiers are data keys, even when the identifier is named html or innerHTML', () => {
  const source = 'function data(html) { return {[html]:"<!--keep-->"} } const element={}; const innerHTML="payload"; element[innerHTML]="<!--also keep-->"; globalThis.result=[data("payload"),element];'
  const result = cleanSource(source)
  assert.equal(result.code, source)
  assert.equal(result.findings.length, 0)
  assert.equal(result.unsupported.length, 0)
  const context = {}
  vm.runInNewContext(result.code, context)
  assert.equal(JSON.stringify(context.result), '[{"payload":"<!--keep-->"},{"payload":"<!--also keep-->"}]')
})

test('confirmed static computed keys identify HTML sinks without evaluating key expressions', () => {
  const source = 'const element={}; element["innerHTML"]="<!--drop--><p>keep</p>"; element[`outerHTML`]="<!--drop--><p>outer</p>"; const assets={["html"]:"<!--drop--><p>asset</p>"}; globalThis.result=[element,assets];'
  const result = cleanSource(source)
  assert.equal(result.findings.length, 3)
  assert.equal(result.unsupported.length, 0)
  const context = {}
  vm.runInNewContext(result.code, context)
  assert.equal(JSON.stringify(context.result), '[{"innerHTML":"<p>keep</p>","outerHTML":"<p>outer</p>"},{"html":"<p>asset</p>"}]')
})

test('HTML onclick and style attributes preserve escaped string data and handler returns', () => {
  const source = '<button onclick="/*drop*/ return &quot;&lt;!--keep--&gt;&amp;\'/*keep*/&quot;" style="/*drop*/ color:red; content:&quot;/*keep*/&quot;" title="<!--keep-->">x</button>'
  const result = cleanSource(source, 'asset.html')
  const attributes = (html) => Object.fromEntries(parseFragment(html).childNodes[0].attrs.map((attr) => [attr.name, attr.value]))
  const before = attributes(source)
  const after = attributes(result.code)
  assert.equal(result.findings.length, 2)
  assert.equal(vm.runInNewContext(`(function(event){${after.onclick}})()`), vm.runInNewContext(`(function(event){${before.onclick}})()`))
  assert.equal(after.style, ' color:red; content:"/*keep*/"')
  assert.equal(after.title, '<!--keep-->')
  assert.equal(cleanSource(result.code, 'asset.html').findings.length, 0)
  assert.equal(attributes(cleanSource('<button onclick=/*drop*/return(1) style=color:red;/*drop*/>x</button>', 'asset.html').code).onclick.trim(), 'return(1)')
})

test('interpolated and tagged asset templates report unsupported coverage without rewriting text', () => {
  for (const source of ['const CSS = `/*keep*/ .a{color:${color}}`;', 'const HTML = `<p>${text}</p><!--keep-->`;', 'const CSS = String.raw`/*keep*/ .a{content:"\\n"}`;']) {
    const result = cleanSource(source)
    assert.equal(result.code, source)
    assert.equal(result.findings.length, 0)
    assert.equal(result.unsupported.length, 1)
    assert.match(result.unsupported[0].kind, /interpolated or tagged template/)
  }
  const nested = cleanSource('<script>const CSS = `/*keep*/ ${color}`;</script>', 'asset.html')
  assert.equal(nested.unsupported.length, 1)
})

test('comment CLI fails on unsupported interpolated assets and withholds a partial patch', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'canvas-quality-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'asset.mjs')
  await writeFile(file, '//remove only after full review\nconst CSS = `/*unverified*/ ${color}`;\n')
  for (const flags of [[], ['--patch']]) {
    const child = spawnSync(process.execPath, [absolute('scripts/quality-comments.mjs'), ...flags, file], { encoding: 'utf8' })
    assert.equal(child.status, 1, child.stderr)
    assert.match(child.stdout + child.stderr, /unsupported CSS asset/)
    assert.doesNotMatch(child.stdout, /\*\*\* Begin Patch/)
    if (flags.length) assert.match(child.stderr, /patch withheld/)
  }
})

test('data strings and ordinary interpolated templates are left intact', () => {
  const source = 'const text="/* documentation */"; const data=`<!--data--> ${"//data"}`;'
  assert.equal(cleanSource(source).code, source)
  assert.throws(() => cleanSource('const missing = ;'), SyntaxError)
})

test('comment whitespace normalization keeps template text and ASI while collapsing token gaps', () => {
  const source = '\n\nconst text = `a  \n\n\n\nb `;\n \n\n\nfunction f() { return\n\n\n9 }\ntry { f() } catch {   }\n'
  const expected = 'const text = `a  \n\n\n\nb `;\n\nfunction f() { return\n\n9 }\ntry { f() } catch {}\n'
  assert.equal(normalizeCommentWhitespace(source), expected)
  assert.equal(normalizeCommentWhitespace(expected), expected)
})

test('lint checks lexical usage while preserving exported APIs and host dispatch callbacks', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: absolute('scripts/quality-eslint.mjs') })
  const [result] = await eslint.lintText('export function api(unusedHostArgument) {}\nfunction orphan() {}\nconst host = { dispatch(event) {} };\nexport { host };', { filePath: 'src/quality-fixture.js' })
  assert.deepEqual(result.messages.map((item) => [item.ruleId, item.message]), [['no-unused-vars', "'orphan' is defined but never used."]])
})

test('browser and server lint environments are separate and retain shared rules', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: absolute('scripts/quality-eslint.mjs') })
  const nodeOnly = 'process.exit(); Buffer.from("x"); setImmediate(() => {});'
  const browserOnly = 'window.setTimeout(() => { document.title = "probe"; });'
  const [browser] = await eslint.lintText(nodeOnly, { filePath: 'src/client/client.page.js' })
  assert.deepEqual(browser.messages.map((item) => [item.ruleId, item.message]), [
    ['no-undef', "'process' is not defined."],
    ['no-undef', "'Buffer' is not defined."],
    ['no-undef', "'setImmediate' is not defined."],
  ])
  const [server] = await eslint.lintText(nodeOnly, { filePath: 'scripts/quality-fixture.mjs' })
  assert.equal(server.messages.length, 0)
  const [browserValid] = await eslint.lintText(browserOnly, { filePath: 'src/client/client.page.js' })
  assert.equal(browserValid.messages.length, 0)
  const [serverInvalid] = await eslint.lintText(browserOnly, { filePath: 'src/service.js' })
  assert.deepEqual(serverInvalid.messages.map((item) => item.message), ["'window' is not defined.", "'document' is not defined."])
  const [shared] = await eslint.lintText('const unused = 1;', { filePath: 'src/client/client.page.js' })
  assert.deepEqual(shared.messages.map((item) => item.ruleId), ['no-unused-vars'])
})

test('website scripts are browser ES modules and do not inherit Node globals', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: absolute('scripts/quality-eslint.mjs') })
  const source = 'export const title = document.title\nwindow.setTimeout(() => {}, 0)\n'
  const [website] = await eslint.lintText(source, { filePath: 'website/app.js' })
  assert.equal(website.messages.length, 0)
  const [nested] = await eslint.lintText(source, { filePath: 'website/ui/panel.js' })
  assert.equal(nested.messages.length, 0)
  const [nodeOnly] = await eslint.lintText('process.exit()', { filePath: 'website/app.js' })
  assert.deepEqual(nodeOnly.messages.map((item) => item.message), ["'process' is not defined."])
})

async function writeMirrorFile(rootDir, side, rel, body) {
  const file = join(rootDir, side, rel)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, body)
}

test('bundled agent skills match the .agents/skills mirror when present', async () => {
  const result = await checkSkillMirrors(root)
  assert.equal(result.ok, true)
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.extra, [])
  assert.deepEqual(result.drifted, [])
  assert.equal(result.files, 5)
  assert.equal(result.skills, 5)
  assert.ok(formatSkillMirrorReport(result).startsWith('skill-mirrors: 5 files across 5 skills'))
})

test('skill mirror check passes in single-source mode when .agents/skills is absent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-mirrors-single-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeMirrorFile(dir, 'agent', 'alpha/SKILL.md', 'only\n')
  const result = await checkSkillMirrors(dir)
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'single-source')
  assert.equal(formatSkillMirrorReport(result), 'skill-mirrors: 1 files across 1 skills (single-source agent/)')
})

test('skill mirror check reports a file missing from .agents/skills', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-mirrors-missing-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeMirrorFile(dir, 'agent', 'alpha/SKILL.md', 'same\n')
  await writeMirrorFile(dir, 'agent', 'alpha/NOTES.md', 'only-agent\n')
  await writeMirrorFile(dir, join('.agents', 'skills'), 'alpha/SKILL.md', 'same\n')
  const result = await checkSkillMirrors(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(result.missing, ['.agents/skills/alpha/NOTES.md'])
  assert.deepEqual(result.extra, [])
  assert.deepEqual(result.drifted, [])
  assert.equal(formatSkillMirrorReport(result), 'missing: .agents/skills/alpha/NOTES.md')
})

test('skill mirror check reports an orphaned file under .agents/skills', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-mirrors-extra-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeMirrorFile(dir, 'agent', 'alpha/SKILL.md', 'same\n')
  await writeMirrorFile(dir, join('.agents', 'skills'), 'alpha/SKILL.md', 'same\n')
  await writeMirrorFile(dir, join('.agents', 'skills'), 'alpha/EXTRA.md', 'orphan\n')
  const result = await checkSkillMirrors(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.extra, ['.agents/skills/alpha/EXTRA.md'])
  assert.deepEqual(result.drifted, [])
  assert.equal(formatSkillMirrorReport(result), 'extra: .agents/skills/alpha/EXTRA.md')
})

test('skill mirror check reports byte drift between mirrored files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-mirrors-drift-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeMirrorFile(dir, 'agent', 'alpha/SKILL.md', 'left\n')
  await writeMirrorFile(dir, join('.agents', 'skills'), 'alpha/SKILL.md', 'right\n')
  const result = await checkSkillMirrors(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(result.missing, [])
  assert.deepEqual(result.extra, [])
  assert.deepEqual(result.drifted, ['agent/alpha/SKILL.md'])
  assert.equal(formatSkillMirrorReport(result), 'drifted: agent/alpha/SKILL.md')
})

test('doc link check accepts relative links and public files in this repository', async () => {
  const result = await checkDocLinks(root)
  assert.equal(result.ok, true)
  assert.deepEqual(result.broken, [])
  assert.deepEqual(result.leaks, [])
  assert.ok(result.files > 0)
  assert.ok(result.links > 0)
  assert.equal(formatDocLinkReport(result), `doc-links: ${result.files} files, ${result.links} links, 0 broken, 0 leaks`)
})

test('doc link check reports a broken relative link', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'doc-links-broken-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'README.md'), '# Readme\n\nSee [missing](docs/missing.md).\n')
  const result = await checkDocLinks(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(result.leaks, [])
  assert.deepEqual(result.broken, [{ file: 'README.md', line: 3, target: 'docs/missing.md' }])
  assert.equal(formatDocLinkReport(result), 'broken: README.md:3 -> docs/missing.md')
})

test('doc link check reports a leaked LAN address or private path in AGENTS.md', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'doc-links-leak-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'README.md'), '# Readme\n\nSee [site](https://example.com).\n')
  await writeFile(join(dir, 'AGENTS.md'), '# Rules\n\nRun from /home/alice/repo.\n')
  await writeFile(join(dir, 'package.json'), '{\n  "host": "192.168.1.9"\n}\n')
  const result = await checkDocLinks(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(result.broken, [])
  assert.equal(result.links, 0)
  assert.deepEqual(result.leaks, [
    { file: 'AGENTS.md', line: 3, text: 'Run from /home/alice/repo.' },
    { file: 'package.json', line: 2, text: '"host": "192.168.1.9"' },
  ])
  assert.match(formatDocLinkReport(result), /leak: AGENTS\.md:3: Run from \/home\/alice\/repo\./)
})

test('doc link check scans the Chinese readme and published website for leaks', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'doc-links-site-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'website'), { recursive: true })
  await writeFile(join(dir, 'README.zh-CN.md'), '# 说明\n\n路径 /home/alice/repo\n')
  await writeFile(join(dir, 'website', 'index.html'), '<p>http://192.168.1.9/canvas</p>\n')
  await writeFile(join(dir, 'website', 'app.js'), 'const token = "ghp_abcdefghijklmnopqrstuvwxyz"\n')
  const result = await checkDocLinks(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(result.broken, [])
  assert.deepEqual(result.leaks.map((item) => [item.file, item.line]), [
    ['README.zh-CN.md', 3],
    ['website/index.html', 1],
    ['website/app.js', 1],
  ])
})

test('doc link check reports private paths, LAN URLs, secrets, and personal inboxes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'doc-links-private-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const publicLines = [
    'Publish at https://github.com/Xunflash/dsh-workflow-canvas',
    'Mailbox maintainer@example.invalid stays public.',
    'Host runner.example.invalid stays public.',
    'Release 10.15.0 stays public.',
    'Short sk-too-short stays public.',
    'Short ghp_short stays public.',
    'Route https://172.15.9.9/status stays public.',
    'Route https://8.8.8.8/status stays public.',
    'Build 1192.168.1.1 stays public.',
  ]
  const privateLines = [
    'Workspace C:\\Users\\alice\\repo',
    'Checkout /Users/alice/repo',
    'Endpoint http://10.1.2.3/status',
    'Endpoint http://10.15.0.1/status',
    'Endpoint https://172.16.4.5/status',
    'Endpoint https://172.20.1.1/status',
    'Endpoint https://172.31.9.9/status',
    'Endpoint https://192.168.1.9/status',
    'Token sk-abcdefghijklmnopqrstuvwxyz',
    'Token ghp_abcdefghijklmnopqrstuvwxyz',
    'Token gho_abcdefghijklmnopqrstuvwxyz',
    '-----BEGIN RSA PRIVATE KEY-----',
    'Owner dev.null@gmail.com',
    'Owner dev.null@qq.com',
    'Owner dev.null@163.com',
    'Owner dev.null@126.com',
    'Owner dev.null@outlook.com',
    'Owner dev.null@hotmail.com',
  ]
  await writeFile(join(dir, 'README.md'), ['# Readme', '', ...publicLines, ...privateLines].join('\n'))
  await mkdir(join(dir, '.github', 'ISSUE_TEMPLATE'), { recursive: true })
  await writeFile(join(dir, '.github', 'ISSUE_TEMPLATE', 'config.yml'), 'contact: http://192.168.8.8/help\n')
  await writeFile(join(dir, '.github', 'PULL_REQUEST_TEMPLATE.md'), 'Mirror /home/alice/patches\n')
  const result = await checkDocLinks(dir)
  const privateStart = 3 + publicLines.length
  assert.equal(result.ok, false)
  assert.deepEqual(result.broken, [])
  assert.deepEqual(result.leaks.map((item) => [item.file, item.line]), [
    ...privateLines.map((_, index) => ['README.md', privateStart + index]),
    ['.github/ISSUE_TEMPLATE/config.yml', 1],
    ['.github/PULL_REQUEST_TEMPLATE.md', 1],
  ])
  for (const marker of [
    'github.com/Xunflash/dsh-workflow-canvas',
    'example.invalid',
    '10.15.0 stays',
    'sk-too-short',
    'ghp_short',
    '172.15.9.9',
    '8.8.8.8',
    '1192.168.1.1',
  ]) {
    assert.equal(result.leaks.some((item) => item.text.includes(marker)), false, marker)
  }
})

test('import graph check confirms zero cycles and zero layer violations in this repository', async () => {
  const result = await checkImportGraph(root)
  assert.equal(result.ok, true, formatImportGraphReport(result))
  assert.deepEqual(result.cycles, [])
  assert.deepEqual(result.layerViolations, [])
  assert.ok(result.files > 20)
})

test('import graph check detects circular imports and layer boundary violations', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'import-graph-bad-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'src', 'logic'), { recursive: true })
  await writeFile(join(dir, 'a.js'), 'import "./b.js"\n')
  await writeFile(join(dir, 'b.js'), 'import "./a.js"\n')
  await writeFile(join(dir, 'src', 'service.js'), 'export const s = 1\n')
  await writeFile(join(dir, 'src', 'logic', 'bad.js'), 'import "../service.js"\n')
  const result = await checkImportGraph(dir, ['a.js', 'b.js', 'src/service.js', 'src/logic/bad.js'])
  assert.equal(result.ok, false)
  assert.equal(result.cycles.length, 1)
  assert.equal(result.layerViolations.length, 1)
  assert.equal(result.layerViolations[0].rule, 'kernel-primitives-no-service')
})

test('repo hygiene check passes on this repository and flags runtime stores, secrets, and broken packs', async (t) => {
  const clean = checkRepoHygiene(root)
  assert.equal(clean.ok, true, formatRepoHygieneReport(clean))
  assert.ok(clean.packCount >= 2)
  assert.ok(clean.templateCount >= 5)

  const dir = await mkdtemp(join(tmpdir(), 'repo-hygiene-bad-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, '.ai-theater'), { recursive: true })
  await mkdir(join(dir, '.agents', 'skills', 'dup'), { recursive: true })
  await mkdir(join(dir, 'packs', 'broken-pack'), { recursive: true })
  await mkdir(join(dir, 'films'), { recursive: true })
  await writeFile(join(dir, '.ai-theater', 'canvas.json'), '{}')
  await writeFile(join(dir, '.agents', 'skills', 'dup', 'SKILL.md'), '# dup\n')
  await writeFile(join(dir, 'AGENTS.md'), 'x'.repeat(2100))
  await writeFile(join(dir, '.media-gateway.json'), '{"apiKey":"secret"}')
  await writeFile(join(dir, 'films', 'reel.mp4'), 'x')
  await writeFile(join(dir, 'build.log'), 'noise')
  await writeFile(join(dir, 'packs', 'broken-pack', 'canvas.json'), '{not-json')
  const bad = checkRepoHygiene(dir)
  assert.equal(bad.ok, false)
  assert.ok(bad.forbidden.some((item) => item.reason === 'runtime-canvas-store'))
  assert.ok(bad.forbidden.some((item) => item.reason === 'duplicate-skill-mirror'))
  assert.ok(bad.forbidden.some((item) => item.reason === 'media-gateway-secret'))
  assert.ok(bad.forbidden.some((item) => item.reason === 'film-output'))
  assert.ok(bad.forbidden.some((item) => item.reason === 'log-file'))
  assert.ok(bad.forbidden.some((item) => item.file === 'AGENTS.md' && item.reason.startsWith('prose-budget-exceeded')))
  assert.equal(bad.packErrors.length, 1)
})
