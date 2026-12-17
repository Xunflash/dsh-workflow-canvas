function eventsSince(session, since) {
  return typeof session?.snapshotEvents === 'function' ? session.snapshotEvents().slice(since) : []
}

export function assistantText(session, since = 0) {
  let text = ''
  for (const event of eventsSince(session, since)) {
    if (event?.type !== 'assistant/message') continue
    const content = event.data?.message?.content
    if (typeof content === 'string') text = content
    else if (Array.isArray(content)) text = content.filter((block) => block?.type === 'text').map((block) => block.text || '').join('')
  }
  return text
}

export function turnFailure(session, since = 0) {
  const events = eventsSince(session, since)
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type !== 'turn/end') continue
    const reason = events[index].data?.reason
    if (reason?.kind === 'completed') return ''
    if (reason?.kind === 'aborted') return 'aborted'
    if (reason?.kind === 'blocked') return '子智能体在等待审批，没有写节点'
    if (reason?.kind === 'error') return String(reason.error?.message || reason.error || '子智能体没有写完').slice(0, 400)
    if (reason?.kind === 'max-tokens') return '子智能体达到输出上限，本次执行未正常完成'
    if (reason?.kind === 'interrupted' || reason?.kind === 'forked') return '子智能体执行被中断，本次执行未正常完成'
    return `子智能体未正常结束（${String(reason?.kind || 'unknown').slice(0, 80)}）`
  }
  return ''
}

export function conversationOf(session, since = 0) {
  const messages = []
  for (const event of eventsSince(session, since)) {
    if (event?.type !== 'user/message' && event?.type !== 'assistant/message') continue
    const content = event.data?.message?.content
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    const text = blocks.filter((block) => block?.type === 'text').map((block) => block.text || '').filter(Boolean).join('\n').trim()
    if (text) messages.push({ role: event.type === 'user/message' ? 'user' : 'assistant', text: text.slice(0, 16000) })
  }
  return messages.slice(-16)
}

export function sessionToolFailures(session, since = 0) {
  const names = new Map()
  const failures = []
  for (const event of eventsSince(session, since)) {
    const data = event?.data || {}
    if (event?.type === 'tool/call') names.set(data.callId, data.name)
    if (event?.type !== 'tool/result') continue
    const message = data.message || {}
    const content = typeof message.content === 'string' ? message.content
      : Array.isArray(message.content) ? message.content.map((block) => block?.text || '').join('\n') : ''
    let parsed
    try { parsed = JSON.parse(content) } catch {}
    if (!message.isError && !data.error && parsed?.ok !== false) continue
    const detail = String(parsed?.detail || parsed?.error || data.error?.reason || data.error?.code || content || 'tool failed')
    const output = typeof parsed?.output === 'string' ? parsed.output.slice(-3000) : ''
    failures.push({ name: names.get(message.source?.callId || message.callId) || 'tool', message: [detail, output].filter(Boolean).join('\n').slice(0, 4000) })
  }
  return failures.slice(-100)
}
