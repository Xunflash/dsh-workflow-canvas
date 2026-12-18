const document = globalThis.document
const root = document.documentElement
const sheet = document.querySelector('[data-sheet]')
const dsl = document.querySelector('[data-dsl-root]')
const copyTimers = new WeakMap()
const copyTargets = {
  graphdown: 'sample-graphdown',
  python: 'sample-python',
  pack: 'sample-pack',
}

function persist(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch (error) {
    return error
  }
}

function labeledMeta(name, lang) {
  return document.querySelector('[data-' + name + '="' + lang + '"]')
}

function applyLanguage(lang) {
  const next = lang === 'zh' ? 'zh' : 'en'
  root.dataset.lang = next
  root.lang = next === 'zh' ? 'zh-CN' : 'en'
  persist('dsh-canvas-lang', next)
  const button = document.querySelector('[data-action="lang"]')
  if (button) button.setAttribute('aria-pressed', next === 'zh' ? 'true' : 'false')
  const title = labeledMeta('document-title', next)
  if (title && title.content) document.title = title.content
  const description = document.querySelector('meta[name="description"]')
  const descriptionSource = labeledMeta('document-description', next)
  if (description && descriptionSource && descriptionSource.content) description.content = descriptionSource.content
}

function applyTheme(theme) {
  const light = theme === 'light'
  if (light) root.dataset.theme = 'light'
  else delete root.dataset.theme
  persist('dsh-canvas-theme', light ? 'light' : 'dark')
  const button = document.querySelector('[data-action="theme"]')
  if (button) button.setAttribute('aria-pressed', light ? 'true' : 'false')
  const themeColor = document.querySelector('meta[name="theme-color"]')
  if (themeColor) themeColor.content = light ? '#faf6f0' : '#13100e'
}

function selectPreset(name) {
  if (!sheet || (name !== 'coding' && name !== 'media')) return
  sheet.dataset.preset = name
  for (const button of sheet.querySelectorAll('[data-preset-choice]')) {
    button.setAttribute('aria-pressed', button.getAttribute('data-preset-choice') === name ? 'true' : 'false')
  }
  for (const layer of sheet.querySelectorAll('.graph-layer')) {
    layer.setAttribute('aria-hidden', layer.getAttribute('data-layer') === name ? 'false' : 'true')
  }
  const current = sheet.querySelector('.node.is-selected')
  if (!current || current.getAttribute('data-layer') !== name) {
    const first = sheet.querySelector('.node[data-layer="' + name + '"]')
    if (first) selectNode(first)
  }
}

function selectNode(node) {
  if (!sheet || !node) return
  const layer = node.getAttribute('data-layer')
  const id = node.getAttribute('data-node')
  for (const item of sheet.querySelectorAll('.node')) {
    const selected = item === node
    item.classList.toggle('is-selected', selected)
    item.setAttribute('aria-pressed', selected ? 'true' : 'false')
  }
  for (const panel of sheet.querySelectorAll('.inspector-panel')) {
    const selected = panel.getAttribute('data-layer') === layer && panel.getAttribute('data-node') === id
    panel.classList.toggle('is-selected', selected)
  }
}

function selectDsl(name) {
  if (!dsl || !Object.hasOwn(copyTargets, name)) return
  dsl.dataset.dsl = name
  for (const button of dsl.querySelectorAll('[data-dsl-choice]')) {
    const selected = button.getAttribute('data-dsl-choice') === name
    button.setAttribute('aria-selected', selected ? 'true' : 'false')
    button.tabIndex = selected ? 0 : -1
  }
  const copyButton = dsl.querySelector('[data-copy-for="dsl"]')
  if (copyButton) copyButton.setAttribute('data-copy', copyTargets[name])
}

function flashCopy(button, state) {
  const prior = copyTimers.get(button)
  if (prior) clearTimeout(prior)
  button.dataset.state = state
  copyTimers.set(button, setTimeout(() => {
    delete button.dataset.state
    copyTimers.delete(button)
  }, 1800))
}

async function copyFrom(button) {
  const id = button.getAttribute('data-copy')
  const source = id ? document.getElementById(id) : null
  const value = source ? source.textContent.replace(/^\n/, '').replace(/\s+$/, '') : ''
  if (!value || !navigator.clipboard || !navigator.clipboard.writeText) {
    flashCopy(button, 'fail')
    return
  }
  try {
    await navigator.clipboard.writeText(value)
    flashCopy(button, 'done')
  } catch (error) {
    flashCopy(button, 'fail')
    return error
  }
}

function onClick(event) {
  const preset = event.target.closest('[data-preset-choice]')
  if (preset) {
    selectPreset(preset.getAttribute('data-preset-choice'))
    return
  }
  const node = event.target.closest('.node')
  if (node) {
    selectNode(node)
    return
  }
  const tab = event.target.closest('[data-dsl-choice]')
  if (tab) {
    selectDsl(tab.getAttribute('data-dsl-choice'))
    return
  }
  const copyButton = event.target.closest('[data-copy]')
  if (copyButton) {
    copyFrom(copyButton)
    return
  }
  if (event.target.closest('[data-action="lang"]')) {
    applyLanguage(root.dataset.lang === 'zh' ? 'en' : 'zh')
    return
  }
  if (event.target.closest('[data-action="theme"]')) applyTheme(root.dataset.theme === 'light' ? 'dark' : 'light')
}

function onKeyDown(event) {
  const node = event.target.closest && event.target.closest('.node')
  if (node && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    selectNode(node)
    return
  }
  const tab = event.target.closest && event.target.closest('[data-dsl-choice]')
  if (!tab || !dsl || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return
  const tabs = [...dsl.querySelectorAll('[data-dsl-choice]')]
  const index = tabs.indexOf(tab)
  if (index < 0) return
  event.preventDefault()
  const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
  selectDsl(next.getAttribute('data-dsl-choice'))
  next.focus()
}

function saved(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const initialLang = saved('dsh-canvas-lang') || (navigator.language && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en')
const initialTheme = saved('dsh-canvas-theme') || (root.dataset.theme === 'light' ? 'light' : 'dark')

applyLanguage(initialLang === 'zh' ? 'zh' : 'en')
applyTheme(initialTheme === 'light' ? 'light' : 'dark')
selectPreset(sheet && sheet.dataset.preset === 'media' ? 'media' : 'coding')
selectDsl(dsl && Object.hasOwn(copyTargets, dsl.dataset.dsl) ? dsl.dataset.dsl : 'graphdown')
document.addEventListener('click', onClick)
document.addEventListener('keydown', onKeyDown)
