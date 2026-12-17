import { isDeepStrictEqual } from 'node:util'

export function* tuples(values, length) {
  if (!length) return yield []
  for (const prefix of tuples(values, length - 1)) for (const value of values) yield [...prefix, value]
}

export function* dags(size) {
  const pairs = []
  for (let from = 0; from < size; from += 1) for (let to = 0; to < size; to += 1) if (from !== to) pairs.push([from, to])
  for (let mask = 0; mask < 2 ** pairs.length; mask += 1) {
    const edges = pairs.filter((_, bit) => mask & 2 ** bit)
    const reached = Array.from({ length: size }, () => Array(size).fill(false))
    for (const [from, to] of edges) reached[from][to] = true
    for (let k = 0; k < size; k += 1) for (let i = 0; i < size; i += 1) for (let j = 0; j < size; j += 1) reached[i][j] ||= reached[i][k] && reached[k][j]
    if (!reached.some((row, index) => row[index])) yield edges
  }
}

export function property(id) {
  return { id, cases: 0, failures: 0, firstCounterexample: null }
}

export function compare(result, input, expected, actual, trace = []) {
  result.cases += 1
  if (isDeepStrictEqual(expected, actual)) return
  result.failures += 1
  result.firstCounterexample ||= structuredClone({ input, expected, actual, trace })
}

export function explore(initial, { key, next, terminal, rank, maxDepth }) {
  const queue = [{ state: initial, trace: [] }]
  const seen = new Set([key(initial)])
  const result = { states: 0, transitions: 0, terminals: 0, maxDepth: 0, counterexample: null }
  for (let head = 0; head < queue.length; head += 1) {
    const { state, trace } = queue[head]
    result.states += 1
    result.maxDepth = Math.max(result.maxDepth, trace.length)
    if (terminal(state)) { result.terminals += 1; continue }
    const outgoing = next(state)
    if (!outgoing.length || trace.length >= maxDepth) {
      result.counterexample ||= { state: key(state), trace, reason: outgoing.length ? 'depth-bound' : 'deadlock' }
      continue
    }
    for (const { action, state: successor } of outgoing) {
      result.transitions += 1
      if (rank(successor) <= rank(state)) result.counterexample ||= { state: key(state), trace: [...trace, action], reason: 'non-increasing-progress-rank' }
      const identity = key(successor)
      if (seen.has(identity)) continue
      seen.add(identity)
      queue.push({ state: successor, trace: [...trace, action] })
    }
  }
  return result
}
