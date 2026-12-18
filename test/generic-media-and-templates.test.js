import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { compileGraphdownToOrchestration, decompileOrchestrationToGraphdown } from '../src/canvas/graphdown.js'
import { compilePythonToOrchestration, decompileOrchestrationToPython } from '../src/canvas/python-dsl.js'
import { runSkillScriptTool } from '../src/runtime/worker-tools.js'
import { MAX_UPLOAD_BYTES, sniffMedia, uploadedMediaType } from '../src/runtime/upload.js'
import { discoverWorkspaceTemplates, loadWorkspaceTemplate } from '../src/workflow/workspace-templates.js'
import { createExtensions } from '../src/extensions.js'
import { createStore } from '../src/store.js'
import { createTheater } from '../src/service.js'
import { toolDefinition } from '../index.js'

function loadClient() {
  const parts = {}
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'fragment',
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect() {},
    useLayoutEffect() {},
  }
  const primitives = Object.fromEntries(['Button', 'Input', 'Checkbox', 'Modal', 'Menu', 'DisclosureRow', 'IconChevronDownOutlineRegular'].map((name) => [name, `native-${name}`]))
  const sandbox = vm.createContext({
    crypto: globalThis.crypto,
    __aiTheaterParts: parts,
    window: {
      __ModuleLoader__: {
        load: ({ factory, chunk }) => {
          const name = chunk.split('.')[1]
          parts[name] = factory((id) => id === 'react' ? React : id === '@deepseek-ai/dsh-client-ui-primitives' ? primitives : {})
        },
      },
    },
  })
  for (const chunk of ['assets', 'canvas', 'ui', 'widgets', 'workflow']) {
    vm.runInContext(readFileSync(new URL(`../src/client/client.${chunk}.js`, import.meta.url), 'utf8'), sandbox)
  }
  return parts
}

function elements(tree, type) {
  if (!tree || typeof tree !== 'object') return []
  if (Array.isArray(tree)) return tree.flatMap((item) => elements(item, type))
  return [...(tree.type === type ? [tree] : []), ...elements(tree.children, type)]
}

test('run_skill_script accepts bounded timeoutSec and enforces short timeout cleanly', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'ai-theater-script-timeout-'))
  try {
    const scriptsDir = path.join(cwd, '.agents', 'skills', 'demo-skill', 'scripts')
    await mkdir(scriptsDir, { recursive: true })
    const fastScript = path.join(scriptsDir, 'fast.mjs')
    const slowScript = path.join(scriptsDir, 'slow.mjs')
    await writeFile(fastScript, 'console.log("FAST_OK:" + process.argv.slice(2).join(","))\n', 'utf8')
    await writeFile(slowScript, 'setTimeout(() => console.log("LATE"), 15000)\n', 'utf8')
    const resolveScript = (_dir, skill, script) => ({ file: path.join(cwd, '.agents', 'skills', skill, 'scripts', script) })
    const runner = runSkillScriptTool(
      cwd,
      [{ skill: 'demo-skill', script: 'fast.mjs' }, { skill: 'demo-skill', script: 'slow.mjs' }],
      resolveScript,
    )
    assert.equal(runner.timeoutMs, 305000)
    assert.equal(runner.parameters.properties.timeoutSec.minimum, 5)
    assert.equal(runner.parameters.properties.timeoutSec.maximum, 300)

    const fast = await runner.execute({ skill: 'demo-skill', script: 'fast.mjs', args: ['alpha'], timeoutSec: 180 })
    assert.equal(fast.ok, true)
    assert.match(fast.output, /FAST_OK:alpha/)

    const slow = await runner.execute({ skill: 'demo-skill', script: 'slow.mjs', args: [], timeoutSec: 5 })
    assert.equal(slow.ok, false)
    assert.equal(slow.error, 'timeout')
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test('display media compiles and round-trips through Graphdown, Python DSL, and client card/preview renderers', async () => {
  const gd = [
    '---',
    'canvas: Media Display Demo',
    'auto_run: false',
    '---',
    '## types',
    '- reel-card [text, #1F7A6B, MED] "Reel Card" (layout: stack, auto_run: false):',
    '    clip: string(240) -> media "Rendered Clip"',
    '    body -> markdown "Notes"',
    '## graph',
    'brief:record "Brief"',
    'maker:runner "Maker" => reel:reel-card "Output Reel"',
    'brief -> maker',
  ].join('\n')
  const gdCompiled = await compileGraphdownToOrchestration(gd)
  assert.equal(gdCompiled.ok, true, JSON.stringify(gdCompiled))
  assert.equal(gdCompiled.orchestration.nodeTypes[0].card.fields[0].display, 'media')
  const gdRound = await compileGraphdownToOrchestration(decompileOrchestrationToGraphdown(gdCompiled.orchestration))
  assert.equal(gdRound.ok, true, JSON.stringify(gdRound))
  assert.equal(gdRound.orchestration.nodeTypes[0].card.fields[0].display, 'media')

  const py = [
    'with canvas("Media Display Python", auto_run=False):',
    '    reel_t = node_type(',
    '        "reel-card",',
    '        group="text",',
    '        title="Reel Card",',
    '        auto_run=False,',
    '        fields=[field.string("clip", "Clip", max_length=240)],',
    '        card=card.stack(view.media("Rendered Clip", "data.clip"), view.markdown("Notes", "body")),',
    '    )',
    '    brief = input_node("Brief", id="brief", type="record")',
    '    runner("Maker", id="maker", inputs=[brief], output=artifact("Output Reel", id="reel", type=reel_t))',
  ].join('\n')
  const pyCompiled = await compilePythonToOrchestration(py)
  assert.equal(pyCompiled.ok, true, JSON.stringify(pyCompiled))
  assert.equal(pyCompiled.orchestration.nodeTypes[0].card.fields[0].display, 'media')
  const pyRound = await compilePythonToOrchestration(decompileOrchestrationToPython(pyCompiled.orchestration))
  assert.equal(pyRound.ok, true, JSON.stringify(pyRound))
  assert.equal(pyRound.orchestration.nodeTypes[0].card.fields[0].display, 'media')

  const { widgets } = loadClient()
  const nodeTypes = gdCompiled.orchestration.nodeTypes
  const node = {
    id: 'reel',
    type: 'reel-card',
    data: { clip: ['/ai-theater/media/clip-01#video', 'javascript:alert(1)', 'https://example.com/reel.mp4'] },
    body: 'Ready',
  }
  const found = widgets.collectDeclaredMedia(node, nodeTypes)
  assert.deepEqual(Array.from(found, (item) => item.url), ['/ai-theater/media/clip-01#video', 'https://example.com/reel.mp4'])
  const card = widgets.declaredCard(node, nodeTypes)
  const cardVideos = elements(card, 'video')
  assert.equal(cardVideos.length, 2)
  assert.equal(cardVideos[0].props.src, '/ai-theater/media/clip-01#video')
  const dialog = widgets.PreviewDialog({
    t: (key) => key,
    preview: { title: 'Reel', media: [...found, { kind: 'video', url: 'javascript:bad()' }] },
    onClose() {},
  })
  const previewVideos = elements(dialog, 'video')
  assert.equal(previewVideos.length, 2)
  assert.equal(previewVideos.some((item) => String(item.props.src).startsWith('javascript:')), false)
})

test('workspace templates are discovered by list_templates and instantiated via instantiate_template', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ai-theater-ws-tpl-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = path.join(dir, 'profile')
  try {
    const workspace = path.join(dir, 'workspace')
    const tplDir = path.join(workspace, 'workflows', 'templates')
    const outsideFile = path.join(dir, 'outside.orchestration.json')
    await mkdir(tplDir, { recursive: true })

    const compiled = await compileGraphdownToOrchestration([
      '---',
      'canvas: Workspace Custom Pipeline',
      'auto_run: false',
      '---',
      '## graph',
      'task:record "Task Input"',
      'maker:writer "Maker" => result:record "Result"',
      'task -> maker',
    ].join('\n'))
    assert.equal(compiled.ok, true)

    await writeFile(path.join(tplDir, 'custom-flow.orchestration.json'), JSON.stringify(compiled.orchestration, null, 2), 'utf8')
    await writeFile(path.join(tplDir, 'short-drama.orchestration.json'), JSON.stringify({ ...compiled.orchestration, title: 'Workspace Short Drama' }, null, 2), 'utf8')
    await writeFile(path.join(tplDir, 'broken.orchestration.json'), '{not-json', 'utf8')
    await writeFile(outsideFile, JSON.stringify(compiled.orchestration), 'utf8')
    await symlink(outsideFile, path.join(tplDir, 'escaped.orchestration.json'))

    const discovered = await discoverWorkspaceTemplates(workspace, new Set(['short-drama']))
    const workspaceOnly = discovered.filter((item) => item.source === 'workspace')
    assert.deepEqual(workspaceOnly.map((item) => item.id), ['custom-flow', 'workspace:short-drama'])
    assert.equal(workspaceOnly[0].source, 'workspace')
    assert.equal(workspaceOnly[0].file, 'workflows/templates/custom-flow.orchestration.json')
    assert.equal(discovered.some((item) => item.id === 'feature-delivery' && item.source === 'pack:coding-workflow'), true)
    assert.equal(discovered.some((item) => item.id === 'video-storyboard' && item.source === 'pack:media-studio'), true)

    const loaded = await loadWorkspaceTemplate(workspace, 'custom-flow', new Set(['short-drama']))
    assert.ok(loaded)
    const hydrated = loaded.build({ title: 'Episode 2', body: 'Write episode 2' })
    assert.equal(hydrated.title, 'Episode 2')
    assert.equal(hydrated.nodes.find((n) => n.id === 'task').body, 'Write episode 2')
    assert.equal(hydrated.autoRun, true)

    const agents = {
      get(id) {
        if (id !== 'session-ws-1') return null
        return { id, session: { id, header: { cwd: workspace } } }
      },
    }
    const llm = { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => null }
    const ctx = {
      agents,
      get(name) {
        if (name === 'agents') return agents
        if (name === 'llm') return llm
        return undefined
      },
    }
    const extensions = createExtensions()
    const store = createStore({ apiKey: 'test-key', baseUrl: 'http://127.0.0.1:9/v1' })
    const theater = createTheater(ctx, store, extensions)
    const tool = toolDefinition(theater)
    const exec = { agent: { id: 'session-ws-1', session: { id: 'session-ws-1', header: { cwd: workspace } } } }

    try {
      const listed = await tool.execute({ action: 'list_templates' }, exec)
      assert.equal(listed.ok, true)
      assert.ok(listed.templates.some((item) => item.id === 'custom-flow' && item.source === 'workspace'))
      assert.ok(listed.templates.some((item) => item.id === 'short-drama' && item.source === 'workspace'))
      assert.equal(listed.templates.some((item) => item.id === 'escaped'), false)

      const created = await tool.execute({ action: 'instantiate_template', templateId: 'custom-flow', input: { title: 'My Workspace Run' } }, exec)
      assert.equal(created.ok, true, JSON.stringify(created))
      assert.equal(created.project.title, 'My Workspace Run')
      assert.equal(created.project.autoRun, false)
    } finally {
      await theater.dispose()
    }
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test('workspace media artifacts larger than 80MB HTTP upload cap publish cleanly within 512MB artifact limit', async () => {
  const largeMp4 = Buffer.alloc(MAX_UPLOAD_BYTES + 1024 * 1024)
  Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).copy(largeMp4, 0)
  assert.equal(uploadedMediaType(largeMp4), '')
  assert.equal(sniffMedia(largeMp4), 'video/mp4')
  const serviceSource = readFileSync(new URL('../src/service/media-publisher.js', import.meta.url), 'utf8')
  const publishBlock = serviceSource.slice(serviceSource.indexOf('async function publishMediaEntry'), serviceSource.indexOf('async function publishMediaValue'))
  assert.equal(publishBlock.includes('sniffMedia(buffer)'), true)
  assert.equal(publishBlock.includes('uploadedMediaType(buffer)'), false)
})
