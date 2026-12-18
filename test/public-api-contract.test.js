import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as espree from 'espree'
import { createExtensions } from '../src/extensions.js'
import { EDGE_ROLES } from '../src/logic.js'
import { NODE_TYPES } from '../src/node-types.js'
import { LEAD_TOOL_ALLOW } from '../src/runtime/lead-tools.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

function staticNamedExports(relPath) {
  const code = readFileSync(path.join(ROOT, relPath), 'utf8')
  const ast = espree.parse(code, { ecmaVersion: 'latest', sourceType: 'module' })
  const names = new Set()
  for (const node of ast.body) {
    if (node.type !== 'ExportNamedDeclaration') continue
    if (node.declaration?.id?.name) names.add(node.declaration.id.name)
    for (const decl of node.declaration?.declarations || []) {
      if (decl.id?.name) names.add(decl.id.name)
    }
    for (const spec of node.specifiers || []) {
      if (spec.exported?.name) names.add(spec.exported.name)
    }
  }
  return names
}

test('package exports and bundled runtime assets exist on disk', () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  for (const [subpath, target] of Object.entries(pkg.exports || {})) {
    if (String(target).includes('*')) continue
    assert.equal(existsSync(path.join(ROOT, target)), true, `missing package export ${subpath} -> ${target}`)
  }
  assert.ok(pkg.files.includes('agent/*/SKILL.md'))
  assert.ok(pkg.files.includes('packs/**/*'))
})

test('public host, plugin, service, and store modules preserve required exports', () => {
  const indexExports = staticNamedExports('index.js')
  for (const name of ['apply', 'inject', 'Config', 'theaterAgentSkill']) {
    assert.equal(indexExports.has(name), true, `index.js missing export ${name}`)
  }
  assert.equal(typeof createExtensions, 'function')
  assert.equal(staticNamedExports('src/service.js').has('createTheater'), true)
  assert.equal(staticNamedExports('src/store.js').has('createStore'), true)
})

test('minimal kernel preserves exact 6 built-in node primitives and 4 canonical edge roles', () => {
  assert.deepEqual([...NODE_TYPES].sort(), ['agent', 'folder', 'lead', 'record', 'skill', 'team'])
  assert.deepEqual([...EDGE_ROLES].sort(), ['feedback', 'skill', 'source', 'target'])
})

test('theater lead tool allowlist stays strictly bounded with zero write/shell/spawn tools', () => {
  assert.deepEqual([...LEAD_TOOL_ALLOW].sort(), [
    'ask_user_question',
    'exit_plan_mode',
    'glob',
    'grep',
    'read',
    'read_image',
    'skill',
    'theater_canvas',
    'todo_write',
  ])
  const allowed = new Set(LEAD_TOOL_ALLOW)
  for (const forbidden of ['write_file', 'edit', 'edit_node', 'bash', 'shell', 'run_code', 'spawn_teammate', 'run_check']) {
    assert.equal(allowed.has(forbidden), false, `LEAD_TOOL_ALLOW must not include ${forbidden}`)
  }
})
