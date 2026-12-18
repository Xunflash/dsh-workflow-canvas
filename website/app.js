const doc = globalThis.document
const root = doc.documentElement
const studio = doc.querySelector('[data-studio]')
const dslBox = doc.querySelector('[data-dsl-box]')
const runPill = doc.querySelector('[data-run-pill]')
const runLabel = doc.querySelector('[data-run-label]')
const simBtn = doc.querySelector('[data-action="simulate"]')
const inspTitle = doc.querySelector('[data-insp-title]')
const inspDesc = doc.querySelector('[data-insp-desc]')
const inspPrimitive = doc.querySelector('[data-insp-primitive]')
const inspRole = doc.querySelector('[data-insp-role]')
const inspState = doc.querySelector('[data-insp-state]')
const inspOutput = doc.querySelector('[data-insp-output]')

const NODES = {
  coding: {
    brief: {
      primitive: 'record',
      role: 'input',
      en: {
        title: 'Task Brief',
        desc: 'Entry card that kicks off the workflow. Empty inputs keep downstream agents waiting.',
        output: 'Add OAuth token refresh with unit tests and zero breaking changes.',
      },
      zh: {
        title: '任务输入',
        desc: '工作流入口卡片；未填入真实需求前，下游智能体自动保持等待。',
        output: '实现 OAuth 令牌自动刷新，补齐单元测试并保持向后兼容。',
      },
    },
    architect: {
      primitive: 'agent',
      role: 'planner',
      en: {
        title: 'Architect',
        desc: 'Reads the repo and designs the implementation plan before any file is edited.',
        output: 'Plan: add refresh mutex in auth/client.js and 4 regression tests.',
      },
      zh: {
        title: '架构师',
        desc: '只读分析现有代码并输出改动方案，在动手改代码前对齐边界。',
        output: '方案：在 auth/client.js 增加并发刷新锁，并补充 4 个回归测试。',
      },
    },
    spec: {
      primitive: 'record',
      role: 'spec-doc',
      en: {
        title: 'Spec',
        desc: 'Structured specification card written by Architect and consumed by Builder.',
        output: 'Spec v1 ready · 2 files scoped · edge cases listed.',
      },
      zh: {
        title: '设计文档',
        desc: '由架构师写回的结构化设计卡片，自动作为上游输入交给开发者。',
        output: '设计稿 v1 已就绪 · 涉及 2 个文件 · 已列出并发边界条件。',
      },
    },
    builder: {
      primitive: 'agent',
      role: 'developer',
      en: {
        title: 'Builder',
        desc: 'Writes code inside the workspace boundary and iterates on review feedback.',
        output: 'Patched auth/client.js + test/auth-refresh.test.js (+94 / -12).',
      },
      zh: {
        title: '开发者',
        desc: '在工作区边界内实现代码改动，并在审查退回时自动进入下一轮修复。',
        output: '已修改 auth/client.js 与 test/auth-refresh.test.js（+94 / -12）。',
      },
    },
    impl: {
      primitive: 'record',
      role: 'code-change',
      en: {
        title: 'Code Diff',
        desc: 'Captures the implementation summary and triggers automated checks.',
        output: 'Commit diff attached · ready for Check Suite.',
      },
      zh: {
        title: '代码改动',
        desc: '记录本轮改动摘要，并自动触发下游测试检查脚本。',
        output: '改动摘要已写回 · 触发自动化检查。',
      },
    },
    checks: {
      primitive: 'record',
      role: 'skill-script',
      en: {
        title: 'Check Suite',
        desc: 'Runs pack verification scripts deterministically with a strict timeout.',
        output: 'run_checks.mjs → lint 0 errors · 18/18 tests passing.',
      },
      zh: {
        title: '自动检查',
        desc: '按超时与路径校验规则自动运行技能包测试脚本。',
        output: 'run_checks.mjs → 0 lint 告警 · 18/18 测试通过。',
      },
    },
    auditor: {
      primitive: 'agent',
      role: 'reviewer',
      en: {
        title: 'Auditor',
        desc: 'Read-only reviewer that checks spec, diff, and test evidence independently.',
        output: 'Round 1 flagged retry race; Round 2 verified clean & approved.',
      },
      zh: {
        title: '代码审查',
        desc: '无写文件权限的独立审查角色，核对设计稿、改动与测试结果。',
        output: '第 1 轮发现重试竞态并触发返修；第 2 轮复核全部通过。',
      },
    },
    report: {
      primitive: 'record',
      role: 'review-report',
      en: {
        title: 'Review Report',
        desc: 'Final review card. Can loop back to Builder up to the declared loop limit.',
        output: 'APPROVED · Ready to merge.',
      },
      zh: {
        title: '审查报告',
        desc: '最终验收报告；未通过时沿反馈线自动回流给开发者。',
        output: '审查通过 · 可以合并。',
      },
    },
  },
  media: {
    story: {
      primitive: 'record',
      role: 'story-script',
      en: {
        title: 'Script',
        desc: 'Episode screenplay card feeding the director agent.',
        output: 'Scene 01 · Rooftop rain · 24s continuous sequence.',
      },
      zh: {
        title: '剧本卡片',
        desc: '分场剧本输入，作为上游交给导演智能体拆解节奏。',
        output: '第 1 场 · 天台雨夜 · 24 秒连贯镜头序列。',
      },
    },
    director: {
      primitive: 'agent',
      role: 'director',
      en: {
        title: 'Director',
        desc: 'Plans camera pacing, visual continuity, and structured shot prompts.',
        output: '2 shots planned · Shot 02 locked to Shot 01 last frame.',
      },
      zh: {
        title: '导演智能体',
        desc: '规划镜头节奏、视觉一致性与结构化分镜提示词。',
        output: '已拆解 2 个镜头 · 镜头 02 启用尾帧无缝续接。',
      },
    },
    board: {
      primitive: 'record',
      role: 'skill-script',
      en: {
        title: 'Storyboard',
        desc: 'Expands the director plan into concrete shot cards automatically.',
        output: 'expand_storyboard.mjs → generated shot_01 & shot_02.',
      },
      zh: {
        title: '分镜展开',
        desc: '通过技能脚本将分镜规划自动展开为生产镜头卡片。',
        output: 'expand_storyboard.mjs → 已展开 shot_01 与 shot_02。',
      },
    },
    shot1: {
      primitive: 'record',
      role: 'media-shot',
      en: {
        title: 'Shot 01',
        desc: 'Generates clip 01 and exports the exact anchor frame for Shot 02.',
        output: 'shot_01.mp4 rendered · anchor frame extracted.',
      },
      zh: {
        title: '镜头 01',
        desc: '生成首段视频并提取精确尾帧锚点供下一镜头衔接。',
        output: 'shot_01.mp4 已生成 · 尾帧锚点已提取。',
      },
    },
    shot2: {
      primitive: 'record',
      role: 'media-shot',
      en: {
        title: 'Shot 02',
        desc: 'Continues seamlessly from Shot 01 anchor frame and passes to Visual QA.',
        output: 'shot_02.mp4 rendered · motion continuity matched.',
      },
      zh: {
        title: '镜头 02',
        desc: '基于镜头 01 尾帧无缝续接生成，并送入视觉质检。',
        output: 'shot_02.mp4 已生成 · 动作衔接连贯。',
      },
    },
    qa: {
      primitive: 'record',
      role: 'shot-visual-qa',
      en: {
        title: 'Visual QA',
        desc: 'Inspects rendered frames and loops back automatically if defects appear.',
        output: 'Round 1 lighting drift fixed → Round 2 passed visual QA.',
      },
      zh: {
        title: '视觉质检',
        desc: '抽帧核对画面一致性，发现瑕疵自动触发返修。',
        output: '第 1 轮检出光照漂移并返修 → 第 2 轮质检通过。',
      },
    },
    master: {
      primitive: 'record',
      role: 'episode-master',
      en: {
        title: '1080p Master',
        desc: 'Assembles verified clips into an A/V-synced 1080p master video.',
        output: 'episode_master.mp4 · 1920x1080 · A/V synced.',
      },
      zh: {
        title: '1080p 成片',
        desc: '将通过质检的镜头合成为音画同步的 1080p 成片。',
        output: 'episode_master.mp4 · 1920x1080 · 音画同步完成。',
      },
    },
  },
}

const SIMULATIONS = {
  coding: [
    { state: 'running', en: 'Round 1 · Planning', zh: '第 1 轮 · 规划中', nodes: { brief: 'done', architect: 'running' }, edges: { 'brief-architect': 'active' }, focus: 'architect' },
    { state: 'running', en: 'Round 1 · Implementing', zh: '第 1 轮 · 编码中', nodes: { architect: 'done', spec: 'done', builder: 'running' }, edges: { 'brief-architect': 'done', 'architect-spec': 'done', 'spec-builder': 'active' }, focus: 'builder' },
    { state: 'running', en: 'Round 1 · Checking', zh: '第 1 轮 · 自动测试', nodes: { builder: 'done', impl: 'done', checks: 'running' }, edges: { 'spec-builder': 'done', 'builder-impl': 'done', 'impl-checks': 'active' }, focus: 'checks' },
    { state: 'loop', en: 'Feedback Loop → Round 2', zh: '触发反馈循环 → 第 2 轮', nodes: { checks: 'done', auditor: 'done', report: 'revise', builder: 'running' }, edges: { 'impl-checks': 'done', 'checks-auditor': 'done', 'auditor-report': 'done', 'report-builder': 'active' }, focus: 'report' },
    { state: 'running', en: 'Round 2 · Re-verifying', zh: '第 2 轮 · 复测中', nodes: { builder: 'done', impl: 'done', checks: 'done', auditor: 'running', report: 'idle' }, edges: { 'report-builder': 'done', 'builder-impl': 'done', 'impl-checks': 'done', 'checks-auditor': 'active' }, focus: 'auditor' },
    { state: 'done', en: 'Completed · Approved', zh: '全部通过 · 已完成', nodes: { auditor: 'done', report: 'done' }, edges: { 'checks-auditor': 'done', 'auditor-report': 'done' }, focus: 'report' },
  ],
  media: [
    { state: 'running', en: 'Directing & Expanding', zh: '导演拆解与分镜展开', nodes: { story: 'done', director: 'done', board: 'running' }, edges: { 'story-director': 'done', 'director-board': 'active' }, focus: 'board' },
    { state: 'running', en: 'Generating Shots', zh: '生成连贯镜头', nodes: { board: 'done', shot1: 'done', shot2: 'running' }, edges: { 'director-board': 'done', 'board-shot1': 'done', 'shot1-shot2': 'active' }, focus: 'shot2' },
    { state: 'loop', en: 'Visual QA → Retrying Shot 02', zh: '视觉质检 → 返修镜头 02', nodes: { shot2: 'running', qa: 'revise' }, edges: { 'shot1-shot2': 'done', 'shot2-qa': 'done', 'qa-shot2': 'active' }, focus: 'qa' },
    { state: 'running', en: 'Assembling 1080p Master', zh: '合成 1080p 成片', nodes: { shot2: 'done', qa: 'done', master: 'running' }, edges: { 'qa-shot2': 'done', 'qa-master': 'active' }, focus: 'master' },
    { state: 'done', en: 'Master Published', zh: '成片已发布', nodes: { master: 'done' }, edges: { 'qa-master': 'done' }, focus: 'master' },
  ],
}

const STATUS_LABELS = {
  en: { idle: 'waiting', ready: 'ready', running: 'running...', done: 'done', revise: 'feedback' },
  zh: { idle: '等待中', ready: '就绪', running: '运行中...', done: '已完成', revise: '需返修' },
}

let currentPreset = 'coding'
let selectedNodeId = 'brief'
let simTimers = []
let currentPillMeta = { state: 'idle', en: 'Ready', zh: '就绪' }
const copyTimers = new WeakMap()

function getStorage(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function setStorage(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    return
  }
}

function activeLang() {
  return root.dataset.lang === 'zh' ? 'zh' : 'en'
}

function clearSim() {
  for (const timer of simTimers) clearTimeout(timer)
  simTimers = []
}

function renderRunPill() {
  if (!runPill || !runLabel) return
  runPill.dataset.state = currentPillMeta.state
  runLabel.textContent = currentPillMeta[activeLang()]
}

function renderNodeLabels() {
  const lang = activeLang()
  for (const el of studio.querySelectorAll('.c-node')) {
    const id = el.dataset.node
    const state = el.dataset.run || 'idle'
    const isEntry = id === 'brief' || id === 'story'
    const key = state === 'idle' && isEntry ? 'ready' : state
    const label = el.querySelector('[data-node-status]')
    if (label) label.textContent = STATUS_LABELS[lang][key]
  }
}

function renderInspector() {
  const pack = NODES[currentPreset]
  const data = pack && pack[selectedNodeId]
  if (!data) return
  const lang = activeLang()
  const copy = data[lang]
  const nodeEl = studio.querySelector('.c-node[data-layer="' + currentPreset + '"][data-node="' + selectedNodeId + '"]')
  const runState = nodeEl ? nodeEl.dataset.run || 'idle' : 'idle'
  const isEntry = selectedNodeId === 'brief' || selectedNodeId === 'story'
  const stateKey = runState === 'idle' && isEntry ? 'ready' : runState

  if (inspTitle) inspTitle.textContent = copy.title
  if (inspDesc) inspDesc.textContent = copy.desc
  if (inspPrimitive) inspPrimitive.textContent = data.primitive
  if (inspRole) inspRole.textContent = data.role
  if (inspOutput) inspOutput.textContent = copy.output
  if (inspState) {
    inspState.dataset.state = runState
    inspState.textContent = STATUS_LABELS[lang][stateKey]
  }
}

function resetCanvasState() {
  clearSim()
  for (const el of studio.querySelectorAll('.c-node')) {
    el.dataset.run = 'idle'
  }
  for (const edge of studio.querySelectorAll('.edge')) {
    edge.classList.remove('is-active', 'is-done')
  }
  currentPillMeta = { state: 'idle', en: 'Ready', zh: '就绪' }
  renderRunPill()
  renderNodeLabels()
  renderInspector()
}

function selectNode(layer, id) {
  if (layer !== currentPreset) return
  selectedNodeId = id
  for (const el of studio.querySelectorAll('.c-node')) {
    const active = el.dataset.layer === layer && el.dataset.node === id
    el.classList.toggle('is-selected', active)
  }
  renderInspector()
}

function selectPreset(name) {
  if (name !== 'coding' && name !== 'media') return
  currentPreset = name
  studio.dataset.preset = name
  for (const btn of studio.querySelectorAll('[data-preset-btn]')) {
    btn.setAttribute('aria-pressed', btn.dataset.presetBtn === name ? 'true' : 'false')
  }
  resetCanvasState()
  selectNode(name, name === 'coding' ? 'brief' : 'story')
}

function runSimulation() {
  resetCanvasState()
  const steps = SIMULATIONS[currentPreset]
  steps.forEach((step, index) => {
    const timer = setTimeout(() => {
      currentPillMeta = { state: step.state, en: step.en, zh: step.zh }
      renderRunPill()
      for (const [nodeId, status] of Object.entries(step.nodes)) {
        const el = studio.querySelector('.c-node[data-layer="' + currentPreset + '"][data-node="' + nodeId + '"]')
        if (el) el.dataset.run = status
      }
      for (const [edgeId, mode] of Object.entries(step.edges)) {
        const edge = studio.querySelector('.edge[data-edge="' + edgeId + '"]')
        if (!edge) continue
        edge.classList.remove('is-active', 'is-done')
        if (mode === 'active') edge.classList.add('is-active')
        if (mode === 'done') edge.classList.add('is-done')
      }
      renderNodeLabels()
      if (step.focus) selectNode(currentPreset, step.focus)
    }, index * 850 + 80)
    simTimers.push(timer)
  })
}

function applyLang(lang) {
  const next = lang === 'zh' ? 'zh' : 'en'
  root.dataset.lang = next
  root.lang = next === 'zh' ? 'zh-CN' : 'en'
  setStorage('dsh-canvas-lang', next)
  const titleMeta = doc.querySelector('[data-doc-title="' + next + '"]')
  if (titleMeta && titleMeta.content) doc.title = titleMeta.content
  renderRunPill()
  renderNodeLabels()
  renderInspector()
}

function applyTheme(theme) {
  const dark = theme === 'dark'
  if (dark) root.dataset.theme = 'dark'
  else delete root.dataset.theme
  setStorage('dsh-canvas-theme', dark ? 'dark' : 'light')
  const meta = doc.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = dark ? '#09090b' : '#fafafc'
}

function selectDsl(name) {
  if (!dslBox || (name !== 'graphdown' && name !== 'python')) return
  dslBox.dataset.dsl = name
  for (const tab of dslBox.querySelectorAll('[data-dsl-tab]')) {
    tab.setAttribute('aria-selected', tab.dataset.dslTab === name ? 'true' : 'false')
  }
  const copyBtn = dslBox.querySelector('[data-dsl-copy]')
  if (copyBtn) copyBtn.setAttribute('data-copy', name === 'python' ? 'code-python' : 'code-graphdown')
}

async function handleCopy(btn) {
  const id = btn.getAttribute('data-copy')
  const el = id ? doc.getElementById(id) : null
  const text = el ? el.textContent.trim() : ''
  if (!text || !navigator.clipboard || !navigator.clipboard.writeText) return
  try {
    await navigator.clipboard.writeText(text)
    const prev = copyTimers.get(btn)
    if (prev) clearTimeout(prev)
    btn.dataset.state = 'done'
    copyTimers.set(btn, setTimeout(() => {
      delete btn.dataset.state
      copyTimers.delete(btn)
    }, 1600))
  } catch {
    return
  }
}

doc.addEventListener('click', (event) => {
  const presetBtn = event.target.closest('[data-preset-btn]')
  if (presetBtn) {
    selectPreset(presetBtn.dataset.presetBtn)
    return
  }
  const node = event.target.closest('.c-node')
  if (node) {
    selectNode(node.dataset.layer, node.dataset.node)
    return
  }
  const tab = event.target.closest('[data-dsl-tab]')
  if (tab) {
    selectDsl(tab.dataset.dslTab)
    return
  }
  const copyBtn = event.target.closest('[data-copy]')
  if (copyBtn) {
    handleCopy(copyBtn)
    return
  }
  if (event.target.closest('[data-action="simulate"]')) {
    runSimulation()
    return
  }
  if (event.target.closest('[data-action="lang"]')) {
    applyLang(activeLang() === 'zh' ? 'en' : 'zh')
    return
  }
  if (event.target.closest('[data-action="theme"]')) {
    applyTheme(root.dataset.theme === 'dark' ? 'light' : 'dark')
  }
})

doc.addEventListener('keydown', (event) => {
  const node = event.target.closest && event.target.closest('.c-node')
  if (node && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    selectNode(node.dataset.layer, node.dataset.node)
  }
})

const startLang = getStorage('dsh-canvas-lang') || (navigator.language && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en')
const startTheme = getStorage('dsh-canvas-theme') || 'light'

applyTheme(startTheme)
applyLang(startLang)
selectPreset('coding')
selectDsl('graphdown')
if (simBtn) {
  setTimeout(() => runSimulation(), 900)
}
