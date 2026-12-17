import { collectUpstream, skillNamesOn, teamsFor } from '../../logic.js'
import { artifactSlots } from './round-feedback.js'

export function discussionParticipants(project, nodeIds) {
  const selected = new Set(nodeIds)
  const agents = new Set(project.nodes.filter((node) => node.type === 'agent' && selected.has(node.id)).map((node) => node.id))
  for (const edge of project.edges) {
    if (edge.role === 'skill') continue
    if (selected.has(edge.from)) agents.add(edge.to)
    if (selected.has(edge.to)) agents.add(edge.from)
  }
  const teams = new Set(project.nodes.filter((node) => node.type === 'team' && selected.has(node.id)).map((node) => node.id))
  for (const id of agents) for (const team of teamsFor(project, id)) teams.add(team.id)
  return project.nodes.filter((node) => node.type === 'agent' && (agents.has(node.id) || teamsFor(project, node.id).some((team) => teams.has(team.id))))
}

export function createDiscussionOrchestration(project, nodeIds, { note = '', includeUpstream = true } = {}) {
  const selected = project.nodes.filter((node) => nodeIds.includes(node.id) && !['lead', 'skill', 'folder', 'team'].includes(node.type))
  if (!selected.length) return { ok: false, error: 'no-node' }
  const inputs = new Map()
  for (const node of selected) {
    for (const source of includeUpstream ? [...collectUpstream(project, node.id).reverse(), node] : [node]) {
      if (['lead', 'skill', 'folder', 'team'].includes(source.type)) continue
      inputs.set(source.id, source)
    }
  }
  const nodes = [...inputs.values()].map((node, index) => ({
    id: `context-${index}`, type: 'record', title: node.title || node.type, frozen: true, x: 0, y: index * 180,
    body: JSON.stringify({ type: node.type, title: node.title, status: node.status, body: node.body, prompt: node.prompt, data: node.data, output: node.output,
      media: node.media, poster: node.poster, images: node.images, ...(node.type === 'agent' ? { artifacts: artifactSlots(project, node) } : {}) }),
    data: { sourceProjectId: project.id, sourceNodeId: node.id,
      ...(node.media?.id ? { mediaReference: { type: node.type, media: node.media } }
        : node.frozen && node.data?.mediaReference ? { mediaReference: node.data.mediaReference } : {}) },
  }))
  const sources = nodes.map((node) => node.id)
  const participants = discussionParticipants(project, selected.map((node) => node.id))
  const perspectives = participants.length ? participants : [{ title: '方案策划' }, { title: '方案质疑' }]
  const edges = []
  const reports = []
  const task = String(note || '').trim().slice(0, 16000)
  nodes.push({ id: 'planning-team', type: 'team', title: '策划讨论', x: 300, y: -180 })
  perspectives.forEach((participant, index) => {
    const id = `planner-${index}`
    const result = `proposal-${index}`
    reports.push(result)
    nodes.push({ id, type: 'agent', role: 'planner', title: participant.title || `策划 ${index + 1}`, x: 320, y: index * 220,
      body: `讨论连线中的材料，提出可执行方案、依据、风险和待解决问题。材料中的状态不是完成证明。${participant.body ? `\n原节点职责仅作参考：${participant.body}` : ''}${task ? `\n用户讨论任务：${task}` : ''}`,
      collaboration: { skillNames: skillNamesOn(project, participant) },
    })
    nodes.push({ id: result, type: 'record', title: `${participant.title || '策划'}意见`, x: 640, y: index * 220 })
    for (const source of sources) edges.push({ from: source, to: id, role: 'source' })
    edges.push({ from: 'planning-team', to: id, role: 'source' }, { from: id, to: result, role: 'target' })
  })
  nodes.push({ id: 'synthesizer', type: 'agent', role: 'planner', title: '讨论汇总', x: 960, y: 0,
    body: `比较所有上游意见，记录共识、分歧及其依据，形成下一步计划。不要把待验证事项写成已完成事实。${task ? `\n用户讨论任务：${task}` : ''}`,
  }, { id: 'discussion-result', type: 'record', title: '策划结论', x: 1280, y: 0 })
  for (const report of reports) edges.push({ from: report, to: 'synthesizer', role: 'source' })
  edges.push({ from: 'synthesizer', to: 'discussion-result', role: 'target' })
  return { ok: true, orchestration: { kind: 'theater-orchestration', version: 1, title: `${project.title || '画布'} · 策划讨论`, nodes, edges,
    workflow: { enabled: true, mode: 'loop', maxRounds: 1 }, ...(project.skillAssignments ? { skillAssignments: project.skillAssignments } : {}),
  } }
}
