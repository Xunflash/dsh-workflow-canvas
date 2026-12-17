export function createExecutionDeadline(timeoutMs) {
  const controller = new AbortController()
  const startedAt = Date.now()
  let duration = timeoutMs
  let timer
  let disposed = false

  function schedule() {
    clearTimeout(timer)
    timer = undefined
    if (disposed || controller.signal.aborted || !duration) return
    const remaining = startedAt + duration - Date.now()
    if (remaining <= 0) {
      const reason = new Error(`Execution exceeded the configured timeout of ${duration / 60000} minutes (${duration} ms)`)
      reason.name = 'TimeoutError'
      reason.code = 'agent-timeout'
      controller.abort(reason)
      return
    }
    timer = setTimeout(schedule, Math.min(remaining, 2147483647))
    timer.unref?.()
  }

  schedule()
  return {
    signal: controller.signal,
    update(value) { duration = value; schedule() },
    dispose() { disposed = true; clearTimeout(timer); timer = undefined },
  }
}
