export function withAbort(task, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason || new Error('aborted'))
    const abort = () => reject(signal.reason || new Error('aborted'))
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => { signal.throwIfAborted(); return task() }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}
