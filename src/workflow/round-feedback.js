export const currentInputEdge = (edge) => edge.role !== 'target' && edge.role !== 'feedback'
export const feedbackAllowed = (workflow) => workflow?.enabled === true && workflow.mode === 'loop'

export function scriptSlots(body) {
  const text = String(body || '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const starts = []
  for (const [index, line] of lines.entries()) {
    if (/^第\s*\d+\s*[场镜]/u.test(line.trim()) || /^##\s+\S/u.test(line.trim())) starts.push(index)
  }
  if (!starts.length) return [{ id: 'all', text }]
  return starts.map((start, index) => ({ id: `scene-${index + 1}`, text: lines.slice(start, starts[index + 1] ?? lines.length).join('\n').trim() }))
}

export function sourceSlots(node) {
  const body = String(node?.body || '')
  if (node?.type === 'record' && body.trim()) {
    const sliced = scriptSlots(body)
    if (sliced.length > 1 || sliced[0]?.id !== 'all') return sliced
    return [{ id: 'all', text: [node.body, node.prompt].filter(Boolean).join('\n') }]
  }
  if (Array.isArray(node?.slots) && node.slots.length) return node.slots.filter((slot) => typeof slot?.id === 'string' && typeof slot.text === 'string')
  const combined = [node?.body, node?.prompt].filter(Boolean).join('\n')
  const sliced = scriptSlots(combined)
  return sliced.length > 1 || sliced[0]?.id !== 'all' ? sliced : [{ id: 'all', text: combined }]
}

export function subscribedBody(source, subscriptions) {
  if (!subscriptions?.length) return source.body
  return sourceSlots(source).filter((slot) => subscriptions.includes(slot.id)).map((slot) => slot.text).join('\n')
}

export function splitWorkers(project, agent) {
  return agent?.dispatch === 'split' ? project.nodes.filter((node) => node.type === 'agent' && node.templateId === agent.id) : []
}

export function artifactMedia(node) {
  const images = (node.images || []).filter((image) => image && (image.id || image.remoteUrl))
  return { ...(node.media ? { media: node.media } : {}), ...(images.length ? { images } : {}) }
}

export function artifactSlots(project, agent) {
  const nodes = new Map(project.nodes.map((node) => [node.id, node]))
  const writers = new Set([agent.id, ...splitWorkers(project, agent).map((node) => node.id)])
  const targets = new Set(project.edges.filter((edge) => edge.role === 'target' && writers.has(edge.from)).map((edge) => edge.to))
  return [...targets].filter((id) => nodes.has(id)).map((id) => {
    const target = nodes.get(id)
    return { id, text: target.body || '', output: target.output ?? {}, ...artifactMedia(target) }
  })
}

export function selectedArtifacts(slots, subscriptions = [], excluded = []) {
  return slots.filter((slot) => !excluded.includes(slot.id) && (!subscriptions.length || subscriptions.includes(slot.id)))
}

export function captureRoundFeedback(project) {
  const sources = new Set(project.edges.filter((edge) => edge.role === 'feedback').map((edge) => edge.from))
  if (!sources.size) return undefined
  return { round: project.workflow.round, values: structuredClone(project.nodes.filter((node) => sources.has(node.id)).map((node) => {
    if (node.type === 'agent') return { id: node.id, artifacts: artifactSlots(project, node) }
    const slots = sourceSlots(node)
    const keepSlots = Boolean(node.slots?.length || slots.length > 1 || (slots[0] && slots[0].id !== 'all'))
    return { id: node.id, body: node.body || '', output: node.output ?? {}, ...artifactMedia(node), ...(keepSlots ? { slots } : {}) }
  })) }
}

export function roundFeedbackInputs(project, recipients, policy, subscriptions = []) {
  const flow = project?.workflow
  if (!flow?.enabled || flow.mode !== 'loop' || !flow.previousRound || flow.previousRound.round !== flow.round - 1 || policy.mode === 'none') return []
  const available = new Map(flow.previousRound.values.map((value) => [value.id, value]))
  const ids = new Set(project.edges.filter((edge) => edge.role === 'feedback' && recipients.has(edge.to)).map((edge) => edge.from))
  return [...ids].filter((id) => available.has(id) && !policy.excludeNodeIds.includes(id) && (policy.mode !== 'explicit' || policy.nodeIds.includes(id)))
    .map((id) => {
      const value = available.get(id)
      return value.artifacts ? { id, artifacts: selectedArtifacts(value.artifacts, subscriptions, policy.excludeNodeIds) }
        : { id, body: subscribedBody(value, subscriptions), output: value.output, ...artifactMedia(value) }
    })
}
