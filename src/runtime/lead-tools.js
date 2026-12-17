export const LEAD_TOOL_ALLOW = Object.freeze([
  'theater_canvas', 'read', 'read_image', 'glob', 'grep', 'skill',
  'todo_write', 'exit_plan_mode', 'ask_user_question',
])

export function leadToolDenial(preset, name, isChild = false) {
  if (preset !== 'theater' || isChild || LEAD_TOOL_ALLOW.includes(name)) return undefined
  return 'The theater root only plans, reads inputs, selects skills, and orchestrates through theater_canvas. Connected children perform production with their assigned tools.'
}

export function createLeadToolScope(agent, guard, report) {
  const tools = agent?.ctx?.tools
  const warned = new Set()
  let disposed = false
  let refreshing = false
  let restriction
  let signature
  let presentation
  let scopedGuard
  const attempt = (name, fn) => {
    try { return fn() } catch (error) {
      if (!warned.has(name)) {
        warned.add(name)
        report(error)
      }
    }
  }
  if (guard && typeof tools?.guard === 'function') scopedGuard = attempt('guard', () => tools.guard(guard))
  return {
    refresh() {
      if (disposed || refreshing || !tools) return
      refreshing = true
      try {
        if (!presentation && typeof tools.presentAs === 'function') attempt('presentation', () => {
          if (tools.modeFor?.(agent) !== 'native') presentation = tools.presentAs('native')
        })
        if (typeof tools.restrict === 'function') attempt('restriction', () => {
          const known = tools.view?.(agent)?.restrictableNames
          const allow = known ? LEAD_TOOL_ALLOW.filter((name) => known.has(name)) : [...LEAD_TOOL_ALLOW]
          const nextSignature = JSON.stringify(allow)
          if (signature === nextSignature) return
          const previous = restriction
          restriction = tools.restrict({ allow })
          signature = nextSignature
          previous?.()
        })
      } finally {
        refreshing = false
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      return Promise.allSettled([restriction, presentation, scopedGuard].map((off) => attempt('dispose', () => off?.())))
    },
  }
}
