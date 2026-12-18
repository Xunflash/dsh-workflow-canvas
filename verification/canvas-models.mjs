import { attemptsStillOpen, autoReadyIds, executionPlan, nodeInputHash, normalizeProject, openTargetEdges, recoverStaleGenerations, settleWriteBack, targetWriteReady } from '../src/logic.js'
import { registerNodeTypeScoped } from '../src/node-types.js'
import { compare, dags, explore, property, tuples } from './finite-state.mjs'

export const production = { attemptsStillOpen, autoReadyIds, executionPlan, recoverStaleGenerations, settleWriteBack, targetWriteReady }
export const phases = ['idle', 'generating', 'retry', 'spent', 'done']
const id = (index) => `actor${index}`

export function graph(edges, states, source = 'actor') {
  const project = { id: 'finite-graph', nodes: [], edges: [] }
  states.forEach((phase, index) => {
    const failed = ['retry', 'spent'].includes(phase)
    project.nodes.push({ id: id(index), type: 'agent', body: 'Execute', status: failed ? 'error' : phase, error: failed ? 'ETIMEDOUT' : '', attempts: phase === 'spent' ? 2 : failed ? 1 : 0 })
    project.nodes.push({ id: `output${index}`, type: 'record', body: phase === 'done' ? 'Completed output' : '', status: failed ? 'error' : phase === 'done' ? 'done' : 'idle', error: failed ? 'ETIMEDOUT' : '' })
    project.edges.push({ id: `write${index}`, from: id(index), to: `output${index}`, role: 'target', loopLimit: 1, loopCount: phase === 'done' ? 1 : 0, verdict: phase === 'done' ? 'pass' : '' })
  })
  for (const [from, to] of edges) project.edges.push({ id: `source${from}${to}`, from: source === 'actor' ? id(from) : `output${from}`, to: id(to), role: 'source' })
  for (const node of project.nodes) if (node.status === 'done') node.inputHash = nodeInputHash(project, node).hash
  return project
}

const legal = (edges, states) => edges.every(([from, to]) => states[to] === 'idle' || states[from] === 'done')
const expectedReady = (edges, states) => states.flatMap((phase, index) => ['idle', 'retry'].includes(phase) && edges.every(([from, to]) => to !== index || states[from] === 'done') ? [id(index)] : [])

export function checkDependencies(api = production, domain = phases) {
  const order = property('dependency-artifact-readiness')
  const progress = property('ready-node-progress')
  const pause = property('node-pause-exclusion')
  let graphs = 0
  for (let size = 1; size <= 3; size += 1) for (const edges of dags(size)) {
    graphs += 1
    for (const states of tuples(domain, size)) {
      if (!legal(edges, states)) continue
      for (const source of ['actor', 'output']) {
        const project = graph(edges, states, source)
        const input = { edges, states, source, autoRetry: 1 }
        const expected = expectedReady(edges, states)
        const actual = api.autoReadyIds(project, {}, 1)
        compare(order, input, [], actual.filter((actor) => !expected.includes(actor)))
        compare(progress, input, [], expected.filter((actor) => !actual.includes(actor)))
        for (const held of ['paused', 'frozen']) {
          for (const node of project.nodes) if (node.type === 'agent') node[held] = true
          compare(pause, { ...input, held }, [], api.autoReadyIds(project, {}, 1))
          for (const node of project.nodes) delete node[held]
        }
      }
    }
  }
  return { graphs, properties: [order, progress, pause, checkPlanOrder(api)] }
}

export function checkTargetDependencies(api = production) {
  const result = property('target-dependencies-survive-context-filters')
  for (let size = 1; size <= 3; size += 1) for (const edges of dags(size)) {
    for (const states of tuples(phases, size)) {
      if (!legal(edges, states)) continue
      for (const context of ['linked', 'none', 'empty', 'excluded', 'feedback']) {
        const project = graph(edges, states, 'output')
        for (const edge of project.edges) if (edge.role === 'source') edge.to = edge.to.replace('actor', 'output')
        for (const node of project.nodes.filter((node) => node.type === 'agent')) {
          node.context = context === 'empty' ? { mode: 'explicit', nodeIds: [] }
            : context === 'excluded' ? { excludeNodeIds: project.nodes.map((item) => item.id) }
              : context === 'feedback' ? { mode: 'explicit', nodeIds: [node.id.replace('actor', 'output')] }
                : { mode: context }
        }
        for (const node of project.nodes) if (node.status === 'done') node.inputHash = nodeInputHash(project, node).hash
        compare(result, { edges, states, context, autoRetry: 1 }, expectedReady(edges, states), api.autoReadyIds(project, {}, 1))
      }
    }
  }
  return { properties: [result] }
}

export function checkSharedTargets(ready = targetWriteReady) {
  const result = property('shared-writer-target-order')
  for (let size = 1; size <= 3; size += 1) for (const edges of dags(size)) {
    for (const states of tuples(['idle', 'error', 'generating', 'done'], size)) {
      const project = { nodes: [{ id: 'writer', type: 'agent', status: 'generating' }], edges: [] }
      states.forEach((status, index) => {
        project.nodes.push({ id: `target${index}`, type: 'record', status, body: 'Retained or current output' })
        project.edges.push({ from: 'writer', to: `target${index}`, role: 'target' })
      })
      for (const [from, to] of edges) project.edges.push({ from: `target${from}`, to: `target${to}`, role: 'source' })
      const pending = states.flatMap((status, index) => status === 'done' ? [] : [`target${index}`])
      const ancestors = (index) => {
        const found = new Set()
        for (let pass = 0; pass < size; pass += 1) for (const [from, to] of edges) if (to === index || found.has(to)) found.add(from)
        return found
      }
      const expected = states.flatMap((status, index) => ['idle', 'error'].includes(status) && [...ancestors(index)].every((from) => states[from] === 'done') ? [`target${index}`] : [])
      compare(result, { edges, states }, expected, pending.filter((id) => ready(project, 'writer', id, {}, pending)))
    }
  }
  return { properties: [result] }
}

export function checkWriterPriority(api = production) {
  const result = property('writer-priority-preserves-source-order-and-self-progress')
  for (const priority of [0, 1, 10]) for (const includeTarget of [false, true]) for (const mode of ['linked', 'none', 'explicit']) {
    const project = normalizeProject({ workflow: { enabled: true, mode: 'loop', maxRounds: 2 },
      nodes: [{ id: 'first', type: 'agent', context: { mode, includeTarget } }, { id: 'second', type: 'agent', context: { mode, includeTarget } }, { id: 'result', type: 'record' }],
      edges: [{ from: 'first', to: 'result', role: 'target' }, { from: 'second', to: 'result', role: 'target', priority }, { from: 'first', to: 'second', role: 'source' }] })
    const input = { priority, includeTarget, mode }
    compare(result, { ...input, stage: 'initial' }, ['first'], api.autoReadyIds(project))
    const [first, second, output] = project.nodes
    Object.assign(first, { status: 'done', inputHash: nodeInputHash(project, first).hash })
    Object.assign(output, { status: 'done', body: 'Draft' })
    first.inputHash = nodeInputHash(project, first).hash
    compare(result, { ...input, stage: 'first-complete' }, ['second'], api.autoReadyIds(project))
    second.status = 'generating'
    compare(result, { ...input, stage: 'second-entered' }, true, api.targetWriteReady(project, second.id, output.id))
    project.nodes.push({ id: 'third', type: 'agent', status: 'generating' })
    project.edges.push({ from: 'third', to: 'result', role: 'target' })
    compare(result, { ...input, stage: 'another-writer-active' }, false, api.targetWriteReady(project, second.id, output.id))
  }
  return { properties: [result] }
}

export function checkPlanOrder(api = production) {
  const result = property('execution-plan-order')
  for (let size = 1; size <= 3; size += 1) for (const edges of dags(size)) {
    const project = graph(edges, Array(size).fill('idle'))
    for (let target = 0; target < size; target += 1) {
      const required = new Set([target])
      for (let step = 0; step < size; step += 1) for (const [from, to] of edges) if (required.has(to)) required.add(from)
      const plan = api.executionPlan(project, id(target))
      const actualIds = Array.isArray(plan.nodes) ? plan.nodes.map((node) => node.id) : []
      const positions = new Map(actualIds.map((nodeId, index) => [nodeId, index]))
      const ordered = edges.every(([from, to]) => !required.has(to) || positions.get(id(from)) < positions.get(id(to)))
      compare(result, { edges, target }, { ok: true, ids: [...required].map(id).sort(), ordered: true }, { ok: plan.ok, ids: [...actualIds].sort(), ordered })
    }
  }
  return result
}

export function checkRecoveryLiveness(api = production) {
  const result = property('one-fault-eventual-completion')
  const counts = { states: 0, transitions: 0, terminals: 0, maxDepth: 0 }
  for (let size = 1; size <= 3; size += 1) for (const edges of dags(size)) for (const source of ['actor', 'output']) {
    const initial = { states: Array(size).fill('idle'), faultUsed: false }
    const checked = explore(initial, {
      key: (state) => JSON.stringify(state), maxDepth: size + 1,
      rank: (state) => state.states.filter((phase) => phase === 'done').length + Number(state.faultUsed),
      terminal: (state) => state.states.every((phase) => phase === 'done'),
      next(state) {
        const ready = api.autoReadyIds(graph(edges, state.states, source), {}, 1)
        return ready.flatMap((actor) => {
          const index = Number(actor.slice(5))
          const outcomes = state.faultUsed ? ['done'] : ['done', 'retry']
          return outcomes.map((phase) => {
            const successor = structuredClone(state)
            successor.states[index] = phase
            successor.faultUsed ||= phase === 'retry'
            return { action: { actor, outcome: phase }, state: successor }
          })
        })
      },
    })
    compare(result, { edges, source, maxAttempts: size + 1 }, null, checked.counterexample)
    for (const field of ['states', 'transitions', 'terminals']) counts[field] += checked[field]
    counts.maxDepth = Math.max(counts.maxDepth, checked.maxDepth)
  }
  return { properties: [result], counts }
}

export function checkWrites(api = production) {
  const arithmetic = property('write-count-and-explicit-cap')
  const termination = property('write-cap-eventual-settlement')
  const limits = [0, ...Array.from({ length: 99 }, (_, i) => i + 1)]
  for (const limit of limits) for (let count = 0; count <= 99; count += 1) for (const fresh of [false, true]) {
    if (!fresh && limit && count >= limit) continue
    for (const verdict of ['pass', 'unchanged', 'revise']) for (const changed of [false, true]) for (const retryBudget of [0, 1, 99]) {
      const input = { limit, count, fresh, verdict, changed, retryBudget }
      const edge = { loopLimit: limit, loopCount: count, readHash: fresh ? 'old' : 'current' }
      const after = api.settleWriteBack(edge, 'current', 'before', changed ? 'after' : 'before', verdict, retryBudget)
      const nextCount = fresh ? 1 : Math.min(99, count + 1)
      const accepted = verdict === 'pass'
      const unchanged = !accepted && (!changed || verdict === 'unchanged')
      const capped = !accepted && !unchanged && limit > 0 && nextCount >= limit
      const expected = { count: nextCount, verdict: accepted ? 'pass' : unchanged ? 'unchanged' : capped ? 'limit' : 'revise' }
      compare(arithmetic, input, expected, { count: after.loopCount, verdict: after.verdict })
    }
  }
  for (let limit = 1; limit <= 99; limit += 1) {
    const project = graph([], ['idle'])
    const agent = project.nodes[0]
    const edge = project.edges[0]
    edge.loopLimit = limit
    const readHash = nodeInputHash(project, agent).hash
    let steps = 0
    while (steps <= limit && openTargetEdges(project, agent).length) {
      Object.assign(edge, api.settleWriteBack(edge, readHash, `v${steps}`, `v${steps + 1}`, 'revise', 0))
      steps += 1
    }
    compare(termination, { limit }, { steps: limit, settled: true }, { steps, settled: openTargetEdges(project, agent).length === 0 })
  }
  return { properties: [arithmetic, termination] }
}

export function checkStaleRecovery(api = production) {
  const retry = property('retry-budget-boundaries')
  const timeout = property('timeout-recovery-and-idempotence')
  const selection = property('recovered-agent-remains-selectable')
  for (const budget of [null, ...Array.from({ length: 102 }, (_, index) => index)]) for (let attempts = 0; attempts <= 102; attempts += 1) {
    compare(retry, { attempts, budget }, budget === null || budget > 0 && attempts <= budget, api.attemptsStillOpen(attempts, budget))
  }
  const now = 10_000_000
  const limit = 20 * 60 * 1000
  for (const attempts of [0, 1, 2, 3, 98, 99]) for (const budget of [0, 1, 2, 3, 98, 99]) for (const age of [null, limit - 1, limit, limit + 1]) for (const paused of [false, true]) {
    const project = graph([], ['generating'])
    const node = project.nodes[0]
    Object.assign(node, { attempts, paused, lastRequest: age === null ? null : { at: now - age } })
    const data = { projects: { [project.id]: project } }
    const input = { attempts, budget, age, paused, now }
    const expired = age !== null && age >= limit
    const changed = api.recoverStaleGenerations(data, now)
    const second = api.recoverStaleGenerations(data, now)
    compare(timeout, input, { changed: expired || age === null, second: false, status: expired ? 'error' : 'generating', attempts: expired ? attempts + 1 : attempts }, { changed, second, status: node.status, attempts: node.attempts })
    for (const elapsed of [0, 60000]) {
      const eligible = expired && !paused && budget > 0 && attempts + 1 <= budget && elapsed === 60000
      compare(selection, { ...input, elapsed }, eligible, api.autoReadyIds(project, {}, budget, now + elapsed).includes(node.id))
    }
    if (age === null) {
      const later = api.recoverStaleGenerations(data, now + limit)
      compare(timeout, { ...input, later: true }, { changed: true, status: 'error' }, { changed: later, status: node.status })
    }
  }
  return { properties: [retry, timeout, selection] }
}

export function checkPrefilledSources(api = production) {
  const result = property('prefilled-source-must-finish')
  const type = 'finite-source-note'
  const remove = registerNodeTypeScoped({ id: type, group: 'text', executable: true, autoRun: true, executor: 'text' })
  try {
    for (const status of ['idle', 'generating', 'error', 'done']) for (const body of ['', 'Previous output']) for (const attempts of [1, 2]) {
      const source = { id: 'source', type, status, body, attempts, error: status === 'error' ? 'ETIMEDOUT' : '' }
      const dependent = { id: 'dependent', type, status: 'idle', body: '' }
      const project = { id: 'prefilled-source', nodes: [source, dependent], edges: [{ from: source.id, to: dependent.id, role: 'source' }] }
      if (status === 'done') source.inputHash = nodeInputHash(project, source).hash
      compare(result, { status, body, attempts, autoRetry: 1 }, status === 'done' && body.length > 0, api.autoReadyIds(project, {}, 1).includes(dependent.id))
    }
  } finally { remove() }
  return { properties: [result] }
}
