import { AsyncLocalStorage } from 'node:async_hooks'

export function createSerialQueue() {
  const owner = new AsyncLocalStorage()
  let tail = Promise.resolve()
  function enqueue(task) {
    if (owner.getStore()?.active) return Promise.resolve().then(task)
    const run = tail.then(() => owner.run({ active: true }, async () => {
      const token = owner.getStore()
      try { return await task() }
      finally { token.active = false }
    }))
    tail = run.then(() => {}, () => {})
    return run
  }
  enqueue.detached = (fn) => owner.exit(fn)
  return enqueue
}
