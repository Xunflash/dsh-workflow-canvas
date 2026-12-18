import { autoReadyIds, nodeInputHash, normalizeProject } from '../src/logic.js'
import { selectScopedSkills } from '../src/canvas/type-skills.js'
import { createDiscussionOrchestration } from '../src/workflow/discussion.js'
import { compare, property, tuples } from './finite-state.mjs'

export function checkDiscussionPlanning(ready = autoReadyIds) {
  const result = property('discussion-synthesis-requires-current-proposals')
  for (let count = 1; count <= 3; count += 1) {
    const source = normalizeProject({ nodes: [{ id: 'brief', type: 'record', body: 'Planning input' },
      ...Array.from({ length: count }, (_, index) => ({ id: `author-${index}`, type: 'agent' }))],
    edges: Array.from({ length: count }, (_, index) => ({ from: 'brief', to: `author-${index}`, role: 'source' })) })
    const built = createDiscussionOrchestration(source, ['brief']).orchestration
    for (const phases of tuples(['idle', 'generating', 'error', 'done'], count)) for (const meaningful of [false, true]) {
      const project = normalizeProject(built)
      phases.forEach((status, index) => {
        const writer = project.nodes.find((node) => node.id === `planner-${index}`)
        const output = project.nodes.find((node) => node.id === `proposal-${index}`)
        Object.assign(writer, { status, attempts: 5 })
        Object.assign(output, { status: 'done', body: meaningful ? 'Current proposal' : '', output: { text: '' } })
      })
      for (const node of project.nodes) if (node.status === 'done') node.inputHash = nodeInputHash(project, node).hash
      compare(result, { count, phases, meaningful }, meaningful && phases.every((phase) => phase === 'done'), ready(project).includes('synthesizer'))
    }
  }
  return { properties: [result] }
}

export function checkScopedSkillRouting(select = selectScopedSkills) {
  const result = property('scoped-skills-stay-with-connected-members')
  for (const role of ['writer', 'planner', 'reviewer']) for (const connected of [false, true]) for (const reverse of [false, true]) {
    for (let mask = 0; mask < 8; mask += 1) {
      const names = ['role-method', 'team-method', 'linked-method']
      const catalog = names.filter((_, index) => mask & 2 ** index).map((name) => ({ name }))
      const node = { id: 'worker', type: 'agent', role }
      const project = { nodes: [node, { id: 'group', type: 'team', collaboration: { skillNames: ['linked-method'] } }],
        edges: connected ? [{ from: reverse ? 'worker' : 'group', to: reverse ? 'group' : 'worker', role: 'source' }] : [] }
      const assignments = { [`role:${role}`]: ['role-method'], 'team:group': ['team-method'] }
      const expected = names.flatMap((name, index) => mask & 2 ** index && (index === 0 || connected) ? [{ name, source: index === 0 ? 'role' : 'team' }] : [])
      compare(result, { role, connected, reverse, mask }, expected, select(catalog, node, project, assignments))
    }
  }
  return { properties: [result] }
}
