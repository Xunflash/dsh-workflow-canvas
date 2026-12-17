export function updateStreamPreview(target, frame) {
  if (!target || target.active === false || target.signal?.aborted || !frame) return
  if (frame.type === 'start') target.streamPreview = { attemptId: frame.attemptId, text: '', streaming: true }
  const preview = target.streamPreview
  if (!preview || preview.attemptId !== frame.attemptId) return
  if (frame.type === 'chunk' && frame.chunk?.type === 'text-delta') preview.text = (preview.text + frame.chunk.text).slice(-2400)
  if (frame.type === 'end') {
    preview.streaming = false
    if (frame.outcome?.kind === 'abandoned') preview.text = ''
  }
}

function turnAssistantText(live) {
  const read = live?.agent?.session?.snapshotEvents
  const events = typeof read === 'function' ? read.call(live.agent.session) : null
  const start = Number.isInteger(live?.target?.eventStart) && live.target.eventStart > 0 ? live.target.eventStart : 0
  if (!Array.isArray(events) || events.length <= start) return ''
  for (let index = events.length - 1; index >= start; index -= 1) {
    const event = events[index]
    if (event?.type !== 'assistant/message') continue
    const text = toolText(event.data?.message)
    if (text) return text
  }
  return ''
}

export function activityPreview(node, live, messages) {
  const preview = live?.target?.streamPreview
  const reusedTurn = live?.target?.active !== false && Number.isInteger(live?.target?.eventStart) && live.target.eventStart > 0
  const latest = reusedTurn ? null : [...(messages || node.runs?.at(-1)?.messages || [])].reverse().find((message) => message.role === 'assistant' && message.text)
  const fallbackText = reusedTurn ? turnAssistantText(live) : (latest?.text || '')
  const activity = { id: node.id, status: node.status, sessionId: live?.sessionId || node.liveSessionId || '',
    text: (preview?.text || fallbackText).slice(-2400), streaming: live?.target?.active !== false && preview?.streaming === true }
  const heartbeat = toolHeartbeat(live)
  return heartbeat ? { ...activity, ...heartbeat } : activity
}

function toolText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((block) => block?.text || '').join('\n')
}

function toolHeartbeat(live) {
  const read = live?.agent?.session?.snapshotEvents
  const allEvents = typeof read === 'function' ? read.call(live.agent.session) : null
  const start = Number.isInteger(live?.target?.eventStart) && live.target.eventStart > 0 ? live.target.eventStart : 0
  const events = Array.isArray(allEvents) ? allEvents.slice(start) : null
  if (!Array.isArray(events) || !events.length) return null
  const open = new Map()
  let steps = 0
  let latest = null
  for (const event of events) {
    if (event?.type === 'assistant/message' || event?.type === 'tool/call' || event?.type === 'tool/result') steps += 1
    if (event?.type === 'tool/call') {
      const name = typeof event.data?.name === 'string' ? event.data.name : ''
      const callId = typeof event.data?.callId === 'string' ? event.data.callId : ''
      if (callId) open.set(callId, name)
      if (name) latest = { name, ok: null, active: true }
    }
    if (event?.type !== 'tool/result') continue
    const message = event.data?.message || {}
    const callId = message.source?.callId || message.callId || ''
    const name = (typeof callId === 'string' && open.get(callId)) || latest?.name || (typeof event.data?.name === 'string' ? event.data.name : '')
    if (typeof callId === 'string') open.delete(callId)
    let ok = message.isError !== true && !event.data?.error
    let parsed = null
    try { parsed = JSON.parse(toolText(message)) } catch { parsed = null }
    if (parsed?.ok === false) ok = false
    if (name) latest = { name, ok, active: false }
  }
  const running = [...open.values()].filter(Boolean).at(-1)
  if (running) latest = { name: running, ok: null, active: true }
  const heartbeat = {}
  if (steps > 0) heartbeat.steps = steps
  if (latest?.name) heartbeat.tool = { name: latest.name, ok: latest.ok, active: latest.active === true }
  return Object.keys(heartbeat).length ? heartbeat : null
}
