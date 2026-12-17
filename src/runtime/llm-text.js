export async function generateText(ctx, node, prompt, signal) {
  const fail = (error, detail = '') => ({ ok: false, error, ...(detail ? { detail: String(detail).slice(0, 800) } : {}) })
  const llm = ctx.get('llm')
  if (!llm) return fail('no-llm')
  let provider = node.provider
  let model = node.model
  if (!provider || !model) {
    const fallback = ctx.get('agentDefaultModel')?.currentSelection?.()
    provider = provider || fallback?.provider
    model = model || fallback?.model
  }
  if (!provider || !model) return fail('no-model')
  const options = {
    provider,
    model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    system: '',
    signal,
  }
  if (node.thinking) options.reasoningEffort = node.thinking
  let text = ''
  let reason = ''
  for await (const chunk of llm.stream(options)) {
    if (chunk.type === 'text-delta') text += chunk.text
    if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      reason = chunk.reason.failure?.message || chunk.reason.kind
    }
  }
  if (!text.trim()) return fail('empty-output', reason)
  return { ok: true, text: text.trim(), provider, model }
}
