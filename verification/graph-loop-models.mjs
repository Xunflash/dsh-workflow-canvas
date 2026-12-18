import { autoReadyIds, nodeInputHash, targetWriteReady } from '../src/logic.js'
import { advanceGraphLoop } from '../src/workflow/graph-loop-runtime.js'
import { cleanWorkflow } from '../src/workflow/model.js'
import { graph } from './canvas-models.mjs'
import { compileAgentContext } from '../src/runtime/context.js'
import { compare, dags, property, tuples } from './finite-state.mjs'

export function checkGraphLoops(advance = advanceGraphLoop) {
  const transition = property('graph-loop-round-boundaries')
  const reset = property('graph-loop-reset-restores-order')
  for (let size = 1; size <= 3; size += 1) for (const edges of dags(size)) {
    for (const states of tuples(['idle', 'retry', 'generating', 'done'], size)) {
      for (const [round, maxRounds] of [[1, 1], [1, 2], [2, 2]]) for (const status of ['running', 'paused']) for (const busy of [false, true]) {
        const project = graph(edges, states, 'output')
        project.workflow = cleanWorkflow({ enabled: true, mode: 'loop', executionId: 'bounded-loop', round, maxRounds, status })
        const before = structuredClone(project)
        const settled = states.every((state) => state === 'done')
        const advances = settled && status === 'running' && !busy
        const continues = advances && round < maxRounds
        const input = { edges, states, round, maxRounds, status, busy }
        const result = advance(project, busy)
        compare(transition, input, {
          round: continues ? round + 1 : round,
          status: advances && !continues ? 'complete' : status,
          changed: advances,
          unchangedOnHold: true,
        }, {
          round: project.workflow.round,
          status: project.workflow.status,
          changed: result.changed,
          unchangedOnHold: advances || JSON.stringify(project) === JSON.stringify(before),
        })
        if (continues) {
          compare(reset, input, {
            ready: states.flatMap((state, index) => edges.every(([, to]) => to !== index) ? [`actor${index}`] : []),
            idle: true, outputsCleared: true, writesReopened: true,
          }, {
            ready: autoReadyIds(project),
            idle: project.nodes.every((node) => node.status === 'idle'),
            outputsCleared: project.nodes.filter((node) => node.type !== 'agent').every((node) => node.body === '' && Object.keys(node.output).length === 0),
            writesReopened: project.edges.filter((edge) => edge.role === 'target').every((edge) => edge.verdict === '' && edge.loopCount === 0 && edge.loopLimit === 1),
          })
        }
      }
    }
  }
  return { properties: [transition, reset] }
}

export function checkRoundFeedback(advance = advanceGraphLoop) {
  const snapshots = property('feedback-only-from-a-completed-round')
  for (const states of tuples(['idle', 'retry', 'generating', 'done'], 2)) {
    for (const busy of [false, true]) for (const cap of [1, 2]) for (const role of ['source', 'feedback']) {
      const project = graph([], states)
      project.workflow = cleanWorkflow({ enabled: true, mode: 'loop', executionId: 'feedback-check', status: 'running', round: 1, maxRounds: cap })
      project.edges.push({ id: 'feedback-model', from: 'output1', to: 'actor0', role })
      for (const node of project.nodes) if (node.status === 'done') node.inputHash = nodeInputHash(project, node).hash
      const changedRound = states.every((state) => state === 'done') && !busy && cap === 2
      const expected = changedRound && role === 'feedback'
      advance(project, busy)
      const actor = project.nodes[0]
      const context = compileAgentContext(project, actor)
      compare(snapshots, { states, busy, cap, role }, { round: changedRound ? 2 : 1, prior: expected ? ['Completed output'] : [], feedback: expected ? ['output1'] : [] },
        { round: project.workflow.round, prior: project.workflow.previousRound?.values.map((value) => value.body) || [], feedback: (context.manifest.feedback || []).map((entry) => entry.id) })
    }
  }
  return { properties: [snapshots] }
}

export function checkScopedFeedback(ready = targetWriteReady) {
  const scoped = property('shared-writer-feedback-is-per-recipient')
  for (const roles of tuples(['implicit', 'current', 'delayed', 'both'], 2)) for (const state of ['generating', 'error', 'done']) {
    const project = graph([], ['idle', 'idle'])
    const writer = project.nodes.find((node) => node.id === 'actor0')
    writer.context = { mode: 'explicit', nodeIds: ['input'] }
    project.nodes.push({ id: 'input', type: 'record', status: state, body: 'Current' })
    const targets = ['output0', 'output1']
    project.edges = targets.flatMap((to, index) => [
      { from: writer.id, to, role: 'target' },
      ...(['current', 'both'].includes(roles[index]) ? [{ from: 'input', to, role: 'source' }] : []),
      ...(['delayed', 'both'].includes(roles[index]) ? [{ from: 'input', to, role: 'feedback' }] : []),
    ])
    for (const [index, target] of targets.entries()) {
      compare(scoped, { roles, state, target }, state === 'done' || roles[index] === 'delayed', ready(project, writer.id, target, {}, targets))
    }
  }
  return { properties: [scoped] }
}
