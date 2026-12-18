import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createExtensions } from '../src/extensions.js'
import { autoReadyIds } from '../src/logic.js'
import { createTheater } from '../src/service.js'
import { createStore } from '../src/store.js'

function messageText(message) {
  if (typeof message === 'string') return message
  const content = message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  return ''
}

function hostRegistry(parent) {
  const agents = new Map([[parent.id, parent]])
  const created = []
  const byAgent = new Map()
  return {
    created,
    byAgent,
    get(id) { return agents.get(id) || null },
    async create(options) {
      const sessionId = options.sessionId
      const events = []
      const tools = new Map()
      const bag = {
        register(definition) { tools.set(definition.name, definition) },
        guard() {},
        restrict() {},
      }
      const child = {
        id: sessionId,
        status: 'idle',
        followups: [],
        steers: [],
        started: false,
        tools,
        events,
        session: {
          id: sessionId,
          header: { id: sessionId, createdAt: 1, parentSession: parent.id, ...(options.meta || {}) },
          append(type, data) { events.push({ type, data }) },
          snapshotEvents: () => events,
        },
        ctx: {
          systemPrompt: { section() {}, getSectionOrder() { return 0 } },
          get(name) { return name === 'tools' ? bag : undefined },
          on() {},
        },
        followup(message) {
          this.followups.push(message)
          if (this.started) return
          this.started = true
          const agentId = this.ctx.__aitBox?.target?.agentId || ''
          this.agentId = agentId
          byAgent.set(agentId, this)
          this.onStart?.(this)
        },
        steer(message) { this.steers.push(message) },
        cancel() { this.status = 'idle' },
      }
      options.setup?.(child.ctx, child)
      agents.set(sessionId, child)
      created.push(child)
      return { agent: child, async dispose() {} }
    },
  }
}

async function openTheater() {
  const root = await mkdtemp(path.join(tmpdir(), 'canvas-team-delivery-'))
  const previous = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = root
  const cwd = path.join(root, 'lead')
  await mkdir(cwd, { recursive: true })
  const parent = {
    id: 'session-lead',
    status: 'idle',
    followups: [],
    steers: [],
    session: {
      id: 'session-lead',
      header: { id: 'session-lead', cwd, createdAt: 1 },
      append() {},
      snapshotEvents: () => [],
    },
    followup(message) { this.followups.push(message) },
    steer(message) { this.steers.push(message) },
  }
  const registry = hostRegistry(parent)
  const sessions = new Map([[parent.id, parent.session]])
  const extensions = createExtensions()
  const ctx = {
    get: (name) => name === 'agents' ? registry : name === 'sessions' ? { get: (id) => sessions.get(id) } : name === 'workingDirectory' ? { get: (session) => session.header.cwd } : undefined,
  }
  let theater = createTheater(ctx, createStore(), extensions)
  return {
    root, previous, cwd, parent, registry, extensions,
    get theater() { return theater },
    async reopen() {
      await theater.dispose()
      theater = createTheater(ctx, createStore(), extensions)
    },
    async close() {
      await theater.dispose()
      if (previous == null) delete process.env.DSH_PROFILE_DIR
      else process.env.DSH_PROFILE_DIR = previous
      await rm(root, { recursive: true, force: true })
    },
  }
}

function finish(child, body) {
  return (async () => {
    await child.tools.get('edit_node').execute({ body })
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    child.status = 'idle'
  })().catch((error) => {
    child.failure = error
    child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
    child.status = 'idle'
  })
}

async function waitFor(predicate, label, timeout = 5000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`timed out waiting for ${label}`)
}

function noFinishedOutput(node, target) {
  const output = node?.output
  const hasOutput = Boolean(output && typeof output === 'object' && !Array.isArray(output) && Object.keys(output).length)
  return Boolean(node)
    && node.status !== 'done'
    && node.status !== 'error'
    && !String(node.body || '').trim()
    && !String(node.prompt || '').trim()
    && !hasOutput
    && !String(target?.body || '').trim()
    && !String(target?.prompt || '').trim()
}

test('team_post steers active peers and preserves messages for the next valid execution of a canceled peer', async () => {
  const h = await openTheater()
  const removeType = h.extensions.registerNodeType({ id: 'delivery-note', group: 'text', executable: false, autoRun: false })
  const hanging = []
  let resumeIdler = false
  try {
    await h.theater.state(h.parent.id)
    await h.theater.setControls({ paused: true }, h.parent.id)
    const projectId = (await h.theater.state(h.parent.id)).activeProjectId
    await mkdir(path.join(h.cwd, '.agents', 'skills', 'delivery-method'), { recursive: true })
    await writeFile(path.join(h.cwd, '.agents', 'skills', 'delivery-method', 'SKILL.md'), `---
name: delivery-method
description: Method body assigned to the packet writer
---
ASSIGNED SKILL BODY MARK
`)
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'channel', type: 'team', title: '频道' },
      { id: 'runner', type: 'agent', title: 'Runner', context: { includeSkills: false }, upstream: [{ id: 'channel', role: 'source' }] },
      { id: 'runner-out', type: 'record', title: 'Runner out', upstream: [{ id: 'runner', role: 'target' }] },
      { id: 'idler', type: 'agent', title: 'Idler', context: { includeSkills: false } },
      { id: 'idler-out', type: 'record', title: 'Idler out', body: 'old', upstream: [{ id: 'idler', role: 'target' }] },
      { id: 'poster', type: 'agent', title: 'Poster', context: { includeSkills: false } },
      { id: 'poster-out', type: 'record', title: 'Poster out', upstream: [{ id: 'poster', role: 'target' }] },
    ], h.parent.id)
    assert.equal(inserted.ok, true)
    assert.equal((await h.theater.connect(projectId, 'idler', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'poster', 'channel', h.parent.id, 'source')).ok, true)

    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const handle = await originalCreate(options)
      handle.agent.onStart = (child) => {
        if (child.agentId === 'runner' || child.agentId === 'idler') {
          child.status = 'running'
          if (child.agentId === 'idler' && resumeIdler) queueMicrotask(() => finish(child, 'Resumed with the team message.'))
          return
        }
        if (child.agentId === 'poster') {
          child.status = 'running'
          queueMicrotask(() => finishPoster(child))
          return
        }
        if (child.agentId === 'packet') {
          child.status = 'running'
          queueMicrotask(() => finish(child, 'Packet wrote.'))
        }
      }
      return handle
    }

    async function finishPoster(child) {
      try {
        const beforeCreates = h.registry.created.length
        const tool = child.tools.get('team_post')
        const first = await tool.execute({ text: 'One new fact.' })
        const second = await tool.execute({ text: 'One new fact.' })
        const runner = h.registry.byAgent.get('runner')
        const idler = h.registry.byAgent.get('idler')
        child.report = {
          beforeCreates,
          creates: h.registry.created.length,
          first,
          second,
          runnerSteers: runner.steers.length,
          runnerFollowups: runner.followups.length,
          runnerSteerText: runner.steers.map(messageText).join('\n'),
          idlerSteers: idler.steers.length,
          idlerFollowups: idler.followups.length,
          idlerDelivery: idler.followups.slice(1).map(messageText).join('\n'),
        }
        await finish(child, 'Poster wrote.')
      } catch (error) {
        child.failure = error
        child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
        child.status = 'idle'
      }
    }

    const runnerRun = h.theater.generate(projectId, 'runner', h.parent.id)
    hanging.push(runnerRun)
    await waitFor(() => h.registry.byAgent.get('runner')?.status === 'running', 'runner')
    const idlerRun = h.theater.generate(projectId, 'idler', h.parent.id)
    await waitFor(() => h.registry.byAgent.get('idler')?.status === 'running', 'idler')
    const rejected = await h.theater.upsertNode(projectId, { id: 'idler-out', type: 'record', body: 'changed so the idle writer stops' }, h.parent.id)
    assert.deepEqual(rejected, { ok: false, error: 'lead-write' })
    assert.equal((await h.theater.state(h.parent.id)).project.nodes.find((node) => node.id === 'idler-out').body, 'old')
    assert.equal((await h.theater.state(h.parent.id)).project.nodes.find((node) => node.id === 'idler').status, 'generating')

    const changed = await h.theater.upsertNode(projectId, { id: 'idler-out', title: 'Idler out revised' }, h.parent.id)
    assert.equal(changed.ok, true)
    const idlerResult = await Promise.race([
      idlerRun,
      new Promise((_, reject) => setTimeout(() => reject(new Error('idler did not stop')), 5000)),
    ])
    assert.equal(idlerResult.ok, false)
    assert.equal(idlerResult.error, 'aborted')
    const mid = (await h.theater.state(h.parent.id)).project
    const idlerNode = mid.nodes.find((node) => node.id === 'idler')
    const runnerNode = mid.nodes.find((node) => node.id === 'runner')
    assert.equal(idlerNode.status, 'idle')
    assert.equal(runnerNode.status, 'generating')
    assert.ok(idlerNode.liveSessionId)
    assert.ok(runnerNode.liveSessionId)
    assert.notEqual(idlerNode.liveSessionId, h.parent.id)
    assert.notEqual(runnerNode.liveSessionId, h.parent.id)
    assert.equal(h.registry.byAgent.get('runner').id, runnerNode.liveSessionId)
    assert.equal(h.registry.byAgent.get('idler').id, idlerNode.liveSessionId)

    const createsBeforePoster = h.registry.created.length
    const posted = await h.theater.generate(projectId, 'poster', h.parent.id)
    assert.equal(posted.ok, true)
    const poster = h.registry.byAgent.get('poster')
    assert.equal(poster.failure, undefined)
    const report = poster.report
    assert.equal(report.beforeCreates, createsBeforePoster + 1)
    assert.equal(report.creates, report.beforeCreates)
    assert.equal(report.first.ok, true)
    assert.equal(report.first.duplicate, undefined)
    assert.equal(report.second.duplicate, true)
    assert.equal(report.runnerSteers + (report.runnerFollowups - 1), 1)
    assert.ok(report.runnerSteerText.includes('One new fact.') || h.registry.byAgent.get('runner').followups.slice(1).map(messageText).join('\n').includes('One new fact.'))
    assert.equal(report.idlerSteers, 0)
    assert.equal(report.idlerFollowups, 1)
    assert.equal(report.idlerDelivery, '')
    const channel = (await h.theater.state(h.parent.id)).project.nodes.find((node) => node.id === 'channel')
    assert.equal(channel.channel.length, 1)
    assert.equal(channel.channel[0].text, 'One new fact.')
    assert.equal(channel.channel[0].from, 'Poster')
    assert.equal(report.first.deliveredSessionIds.includes(idlerNode.liveSessionId), false)
    const previousIdler = h.registry.byAgent.get('idler')
    const createsBeforeResume = h.registry.created.length
    resumeIdler = true
    assert.equal((await h.theater.generate(projectId, 'idler', h.parent.id)).ok, true)
    const resumedIdler = h.registry.byAgent.get('idler')
    assert.notEqual(resumedIdler, previousIdler)
    assert.equal(h.registry.created.length, createsBeforeResume + 1)
    assert.match(messageText(resumedIdler.followups[0]), /One new fact/)
    assert.equal((await h.theater.state(h.parent.id)).project.nodes.find((node) => node.id === 'idler-out').body, 'Resumed with the team message.')

    const packetNodes = await h.theater.upsertNodes(projectId, [
      { id: 'custom', type: 'delivery-note', title: 'Custom source', body: 'CUSTOM NODE SOURCE MARK', data: { marker: 'CUSTOM NODE DATA MARK' } },
      { id: 'packet', type: 'agent', title: 'Packet', upstream: [{ id: 'custom', role: 'source' }] },
      { id: 'packet-out', type: 'record', title: 'Packet out', upstream: [{ id: 'packet', role: 'target' }] },
    ], h.parent.id)
    assert.equal(packetNodes.ok, true)
    const linked = await h.theater.connect(projectId, 'packet', 'channel', h.parent.id, 'source')
    assert.equal(linked.ok, true)
    assert.equal(linked.edge.from, 'packet')
    assert.equal(linked.edge.to, 'channel')
    const assigned = await h.theater.assignSkills(projectId, [{ type: 'record', skills: ['delivery-method'] }], h.parent.id)
    assert.equal(assigned.ok, true)
    assert.deepEqual(assigned.assignments.record, ['delivery-method'])
    const beforePacket = h.registry.created.length
    const packetRun = await h.theater.generate(projectId, 'packet', h.parent.id)
    assert.equal(packetRun.ok, true)
    assert.equal(h.registry.created.length, beforePacket + 1)
    const packet = h.registry.byAgent.get('packet')
    assert.equal(packet.failure, undefined)
    const packetText = messageText(packet.followups[0])
    assert.match(packetText, /CUSTOM NODE SOURCE MARK/)
    assert.match(packetText, /CUSTOM NODE DATA MARK/)
    assert.match(packetText, /ASSIGNED SKILL BODY MARK/)
    assert.match(packetText, /One new fact/)
    const graph = (await h.theater.state(h.parent.id)).project
    assert.equal(graph.edges.some((edge) => edge.from === 'channel' && edge.to === 'packet'), false)
    assert.equal(graph.nodes.find((node) => node.id === 'packet').liveSessionId === h.parent.id, false)
  } finally {
    removeType()
    await h.close()
    await Promise.allSettled(hanging)
  }
})

test('keep a dependent idle until its producer finishes', async () => {
  const h = await openTheater()
  try {
    const projectId = (await h.theater.state(h.parent.id)).activeProjectId
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'channel', type: 'team', title: '频道' },
      { id: 'producer', type: 'agent', title: 'Producer', context: { includeSkills: false } },
      { id: 'producer-out', type: 'record', title: 'Producer out', upstream: [{ id: 'producer', role: 'target' }] },
      { id: 'dependent', type: 'agent', title: 'Dependent', context: { includeSkills: false }, upstream: [{ id: 'producer', role: 'source' }] },
      { id: 'dependent-out', type: 'record', title: 'Dependent out', upstream: [{ id: 'dependent', role: 'target' }] },
      { id: 'eligible', type: 'agent', title: 'Eligible', context: { includeSkills: false } },
      { id: 'eligible-out', type: 'record', title: 'Eligible out', upstream: [{ id: 'eligible', role: 'target' }] },
      { id: 'poster', type: 'agent', title: 'Poster', context: { includeSkills: false } },
      { id: 'poster-out', type: 'record', title: 'Poster out', upstream: [{ id: 'poster', role: 'target' }] },
    ], h.parent.id)
    assert.equal(inserted.ok, true)
    assert.equal((await h.theater.connect(projectId, 'eligible', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'dependent', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'poster', 'channel', h.parent.id, 'source')).ok, true)
    const ready = (await h.theater.state(h.parent.id)).project
    const readyProducer = ready.nodes.find((node) => node.id === 'producer')
    const readyOutput = ready.nodes.find((node) => node.id === 'producer-out')
    assert.equal(noFinishedOutput(readyProducer, readyOutput), true)
    assert.equal(autoReadyIds(ready).includes('dependent'), false)
    assert.equal(autoReadyIds(ready).includes('eligible'), true)
    assert.equal(h.registry.created.length, 0)

    const started = []
    let settlePost = () => {}
    const postDone = new Promise((resolve) => { settlePost = resolve })
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const stack = new Error('create').stack || ''
      const handle = await originalCreate(options)
      const agentId = handle.agent.ctx.__aitBox?.target?.agentId || ''
      handle.agent.agentId = agentId
      handle.agent.createStack = stack
      handle.agent.directTeamPost = /teamPostTool/.test(stack) && !/childDraft/.test(stack)
      handle.agent.onStart = (child) => {
        child.agentId = child.agentId || agentId
        child.createStack = stack
        child.directTeamPost = handle.agent.directTeamPost
        started.push(child.agentId)
        child.status = 'running'
        if (child.agentId === 'poster') queueMicrotask(() => post(child))
      }
      return handle
    }

    async function readCanvas() {
      return JSON.parse(await readFile(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
    }

    async function snap(label) {
      const saved = await readCanvas()
      const project = saved.projects[projectId]
      const node = (id) => project.nodes.find((item) => item.id === id)
      const dependentChildren = h.registry.created.filter((item) => item.agentId === 'dependent')
      return {
        label,
        paused: saved.paused === true,
        producer: node('producer'),
        producerOut: node('producer-out'),
        dependent: node('dependent'),
        eligible: node('eligible'),
        channel: node('channel').channel || [],
        dependentChildren: dependentChildren.length,
        dependentStack: dependentChildren[0]?.createStack || '',
        dependentDirect: dependentChildren.some((item) => item.directTeamPost),
        started: started.filter((id) => id !== 'poster').slice(),
      }
    }

    function shotLine(shot) {
      return JSON.stringify({
        label: shot.label,
        paused: shot.paused,
        producer: shot.producer.status,
        producerBody: shot.producer.body || '',
        producerOut: shot.producerOut.status,
        producerOutBody: shot.producerOut.body || '',
        dependent: shot.dependent.status,
        dependentLive: shot.dependent.liveSessionId || '',
        dependentChildren: shot.dependentChildren,
        eligible: shot.eligible.status,
        started: shot.started,
        channel: shot.channel.length,
      })
    }

    function stillBlocked(shot) {
      return shot.dependentChildren === 0
        && shot.dependent.status === 'idle'
        && !shot.dependent.liveSessionId
        && shot.producer.status !== 'done'
        && noFinishedOutput(shot.producer, shot.producerOut)
    }

    async function holdWhileBlocked(ms, label) {
      const deadline = Date.now() + ms
      let current = null
      while (Date.now() < deadline) {
        current = await snap(label)
        if (!stillBlocked(current)) break
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      return current
    }

    async function post(child) {
      try {
        const tool = child.tools.get('team_post')
        child.post = await tool.execute({ text: 'Start only the ready peer.' })
        await waitFor(() => started.includes('eligible') && h.registry.byAgent.get('eligible')?.status === 'running', 'eligible')
        child.selective = await snap('selective')
        await finish(h.registry.byAgent.get('eligible'), 'Eligible wrote.')
        const peerDeadline = Date.now() + 5000
        let eligibleDoneAt = 0
        let afterPeer = null
        while (Date.now() < peerDeadline) {
          afterPeer = await snap('after-peer')
          if (!stillBlocked(afterPeer)) break
          if (afterPeer.eligible.status === 'done' && !eligibleDoneAt) eligibleDoneAt = Date.now()
          if (eligibleDoneAt && Date.now() - eligibleDoneAt >= 1200) break
          await new Promise((resolve) => setTimeout(resolve, 40))
        }
        child.afterPeer = afterPeer
        await finish(child, 'Poster wrote.')
        child.afterPoster = await holdWhileBlocked(4500, 'after-poster')
      } catch (error) {
        child.failure = error
        child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
        child.status = 'idle'
      } finally {
        settlePost()
      }
    }

    const posted = await h.theater.generate(projectId, 'poster', h.parent.id)
    await postDone
    assert.equal(posted.ok, true)
    const poster = h.registry.byAgent.get('poster')
    assert.equal(poster.failure, undefined, poster.failure && (poster.failure.stack || poster.failure.message))
    assert.equal(poster.post.ok, true)
    assert.equal(poster.post.duplicate, undefined)
    for (const shot of [poster.selective, poster.afterPeer, poster.afterPoster]) {
      const line = shotLine(shot)
      assert.equal(shot.paused, false, line)
      assert.equal(shot.dependent.status, 'idle', line)
      assert.equal(shot.dependent.liveSessionId || '', '', line)
      assert.equal(shot.dependentChildren, 0, line)
      assert.notEqual(shot.producer.status, 'done', line)
      assert.equal(noFinishedOutput(shot.producer, shot.producerOut), true, line)
    }
    assert.deepEqual(poster.selective.started, ['eligible'])
    assert.equal(poster.selective.eligible.status, 'generating')
    assert.deepEqual(poster.afterPeer.started, ['eligible'])
    assert.equal(poster.afterPeer.eligible.status, 'done')
    assert.equal(poster.afterPoster.started.includes('dependent'), false)
    assert.equal(poster.afterPoster.channel.length, 1)
    assert.equal(poster.afterPoster.channel[0].text, 'Start only the ready peer.')

    const release = h.theater.generate(projectId, 'producer', h.parent.id)
    await waitFor(() => h.registry.byAgent.get('producer')?.status === 'running', 'producer release')
    await finish(h.registry.byAgent.get('producer'), 'Producer wrote.')
    const released = await release
    assert.equal(released.ok, true, JSON.stringify(released))
    const deadline = Date.now() + 8000
    let releasedShot = null
    while (Date.now() < deadline) {
      releasedShot = await snap('release')
      if (releasedShot.dependentChildren > 0 && releasedShot.producer.status !== 'done') break
      if (releasedShot.dependentChildren > 1) break
      if (releasedShot.producer.status === 'done' && releasedShot.dependentChildren === 1 && releasedShot.dependent.status === 'generating'
        && h.registry.byAgent.get('dependent')?.status === 'running') break
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    const releasedLine = shotLine(releasedShot)
    assert.equal(releasedShot.paused, false, releasedLine)
    assert.equal(releasedShot.producer.status, 'done', releasedLine)
    assert.equal(releasedShot.dependentChildren, 1, releasedLine)
    assert.equal(releasedShot.dependent.status, 'generating', releasedLine)
    assert.equal(releasedShot.dependent.liveSessionId || '', h.registry.byAgent.get('dependent').id, releasedLine)
    assert.notEqual(releasedShot.dependent.liveSessionId, h.parent.id, releasedLine)
    assert.equal(releasedShot.dependentDirect, false, releasedLine)
    assert.match(releasedShot.dependentStack, /childDraft/)
    assert.match(releasedShot.dependentStack, /runAgentNode/)
    assert.equal(/teamPostTool/.test(releasedShot.dependentStack) && !/childDraft/.test(releasedShot.dependentStack), false)
    assert.equal(releasedShot.channel.length, 1, releasedLine)
    assert.equal(releasedShot.channel[0].text, 'Start only the ready peer.')
    await new Promise((resolve) => setTimeout(resolve, 600))
    const once = await snap('once')
    assert.equal(once.paused, false, shotLine(once))
    assert.equal(once.dependentChildren, 1, shotLine(once))
    assert.equal(once.channel.length, 1, shotLine(once))
    assert.equal(once.producer.status, 'done', shotLine(once))
  } finally {
    await h.close()
  }
})

test('start only the team peers a message selects', async () => {
  const h = await openTheater()
  try {
    const projectId = (await h.theater.state(h.parent.id)).activeProjectId
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'channel', type: 'team', title: '频道' },

      { id: 'open-brief', type: 'record', title: '已填', body: 'FILLED STATIC TEXT' },
      { id: 'eligible', type: 'agent', title: 'Eligible', context: { includeSkills: false } },
      { id: 'eligible-out', type: 'record', title: 'Eligible out', upstream: [{ id: 'eligible', role: 'target' }] },
      { id: 'blocked', type: 'agent', title: 'Blocked', context: { includeSkills: false }, upstream: [{ id: 'open-brief', role: 'source' }] },
      { id: 'blocked-out', type: 'record', title: 'Blocked out', upstream: [{ id: 'blocked', role: 'target' }] },
      { id: 'poster', type: 'agent', title: 'Poster', context: { includeSkills: false } },
      { id: 'poster-out', type: 'record', title: 'Poster out', upstream: [{ id: 'poster', role: 'target' }] },
    ], h.parent.id)
    assert.equal(inserted.ok, true)
    assert.equal((await h.theater.connect(projectId, 'eligible', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'blocked', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'poster', 'channel', h.parent.id, 'source')).ok, true)
    const ready = (await h.theater.state(h.parent.id)).project
    const brief = ready.nodes.find((node) => node.id === 'open-brief')
    assert.notEqual(brief.status, 'done')
    assert.equal(brief.body, 'FILLED STATIC TEXT')
    assert.equal(autoReadyIds(ready).includes('eligible'), true)
    assert.equal(autoReadyIds(ready).includes('blocked'), true)

    const started = []
    let settlePost = () => {}
    const postDone = new Promise((resolve) => { settlePost = resolve })
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const stack = new Error('create').stack || ''
      const handle = await originalCreate(options)
      handle.agent.createStack = stack
      handle.agent.onStart = (child) => {
        child.createStack = stack
        started.push(child.agentId)
        child.status = 'running'
        if (child.agentId === 'poster') queueMicrotask(() => post(child))
      }
      return handle
    }

    async function readCanvas() {
      return JSON.parse(await readFile(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
    }

    async function post(child) {
      try {
        const tool = child.tools.get('team_post')
        child.post = await tool.execute({ text: 'Start only the ready peer.' })
        await waitFor(() => started.includes('eligible') && h.registry.byAgent.get('eligible')?.status === 'running', 'eligible')
        const eligibleChild = h.registry.byAgent.get('eligible')
        const beforeSaved = await readCanvas()
        const beforeProject = beforeSaved.projects[projectId]
        const beforeBlocked = beforeProject.nodes.find((node) => node.id === 'blocked')
        child.beforePeerFinished = {
          paused: beforeSaved.paused === true,
          eligible: beforeProject.nodes.find((node) => node.id === 'eligible').status,
          blocked: beforeBlocked.status,
          blockedLive: beforeBlocked.liveSessionId || '',
          blockedAgent: Boolean(h.registry.byAgent.get('blocked')),
          started: started.filter((id) => id !== 'poster').slice(),
        }
        await finish(eligibleChild, 'Eligible wrote.')
        const selectiveStarted = Date.now()
        let eligibleDoneAt = 0
        let selective = null
        while (Date.now() - selectiveStarted < 5000) {
          const saved = await readCanvas()
          const project = saved.projects[projectId]
          const eligible = project.nodes.find((node) => node.id === 'eligible')
          const blocked = project.nodes.find((node) => node.id === 'blocked')
          selective = {
            paused: saved.paused === true,
            started: started.filter((id) => id !== 'poster').slice(),
            eligible,
            blocked,
            blockedLive: blocked.liveSessionId || '',
            blockedAgent: Boolean(h.registry.byAgent.get('blocked')),
            stack: eligibleChild?.createStack || '',
          }
          if (selective.blockedAgent || blocked.status !== 'idle' || selective.blockedLive) break
          if (eligible.status === 'done' && !eligibleDoneAt) eligibleDoneAt = Date.now()
          if (eligibleDoneAt && Date.now() - eligibleDoneAt >= 1200) break
          await new Promise((resolve) => setTimeout(resolve, 40))
        }
        child.report = selective
        await finish(child, 'Poster wrote.')
        const ordinaryStarted = Date.now()
        let ordinary = null
        while (Date.now() - ordinaryStarted < 4000) {
          const saved = await readCanvas()
          const project = saved.projects[projectId]
          const blocked = project.nodes.find((node) => node.id === 'blocked')
          const blockedChild = h.registry.byAgent.get('blocked')
          const brief = project.nodes.find((node) => node.id === 'open-brief')
          ordinary = {
            paused: saved.paused === true,
            blocked,
            blockedAgent: Boolean(blockedChild),
            stack: blockedChild?.createStack || '',
            channel: project.nodes.find((node) => node.id === 'channel').channel.length,
            briefStatus: brief.status,
            briefBody: brief.body,
          }
          if (ordinary.blockedAgent && blocked.status === 'generating') break
          await new Promise((resolve) => setTimeout(resolve, 40))
        }
        child.afterOrdinary = ordinary
      } catch (error) {
        child.failure = error
        child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
        child.status = 'idle'
      } finally {
        settlePost()
      }
    }

    const posted = await h.theater.generate(projectId, 'poster', h.parent.id)
    await postDone
    assert.equal(posted.ok, true)
    const poster = h.registry.byAgent.get('poster')
    assert.equal(poster.failure, undefined)
    assert.equal(poster.post.ok, true)
    assert.equal(poster.post.duplicate, undefined)
    assert.equal(poster.beforePeerFinished.paused, false)
    assert.equal(poster.beforePeerFinished.eligible, 'generating')
    assert.deepEqual(poster.beforePeerFinished.started, ['eligible'])
    assert.equal(poster.beforePeerFinished.blocked, 'idle')
    assert.equal(poster.beforePeerFinished.blockedLive, '')
    assert.equal(poster.beforePeerFinished.blockedAgent, false)
    assert.equal(poster.report.paused, false)
    assert.deepEqual(poster.report.started, ['eligible'])
    assert.match(poster.report.stack, /childDraft/)
    assert.match(poster.report.stack, /runAgentNode/)
    assert.equal(/teamPostTool/.test(poster.report.stack) && !/childDraft/.test(poster.report.stack), false)
    assert.equal(poster.report.eligible.status, 'done')
    assert.equal(poster.report.blocked.status, 'idle')
    assert.equal(poster.report.blockedLive, '')
    assert.equal(poster.report.blockedAgent, false)
    assert.equal(poster.afterOrdinary.paused, false)
    assert.equal(poster.afterOrdinary.blockedAgent, true)
    assert.equal(poster.afterOrdinary.blocked.status, 'generating')
    assert.notEqual(poster.afterOrdinary.briefStatus, 'done')
    assert.equal(poster.afterOrdinary.briefBody, 'FILLED STATIC TEXT')
    assert.equal(poster.afterOrdinary.channel, 1)
    assert.match(poster.afterOrdinary.stack, /childDraft/)
    assert.match(poster.afterOrdinary.stack, /runAgentNode/)
    assert.equal(/teamPostTool/.test(poster.afterOrdinary.stack) && !/childDraft/.test(poster.afterOrdinary.stack), false)
  } finally {
    await h.close()
  }
})

test('an idle peer with a stale session and no live handle starts once through the single-node path', async () => {
  const h = await openTheater()
  try {
    await h.theater.state(h.parent.id)
    await h.theater.setControls({ paused: true }, h.parent.id)
    const projectId = (await h.theater.state(h.parent.id)).activeProjectId
    const inserted = await h.theater.upsertNodes(projectId, [
      { id: 'channel', type: 'team', title: '频道' },

      { id: 'open-brief', type: 'record', title: '已填', body: 'FILLED STATIC TEXT' },
      { id: 'revived', type: 'agent', title: 'Revived', context: { includeSkills: false } },
      { id: 'revived-out', type: 'record', title: 'Revived out', body: 'old', upstream: [{ id: 'revived', role: 'target' }] },
      { id: 'held', type: 'agent', title: 'Held', context: { includeSkills: false } },
      { id: 'held-out', type: 'record', title: 'Held out', body: 'old', upstream: [{ id: 'held', role: 'target' }] },
      { id: 'poster', type: 'agent', title: 'Poster', context: { includeSkills: false } },
      { id: 'poster-out', type: 'record', title: 'Poster out', upstream: [{ id: 'poster', role: 'target' }] },
    ], h.parent.id)
    assert.equal(inserted.ok, true)
    assert.equal((await h.theater.connect(projectId, 'revived', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'held', 'channel', h.parent.id, 'source')).ok, true)
    assert.equal((await h.theater.connect(projectId, 'poster', 'channel', h.parent.id, 'source')).ok, true)

    let posting = false
    const originalCreate = h.registry.create.bind(h.registry)
    h.registry.create = async function create(options) {
      const stack = new Error('create').stack || ''
      const directTeamPost = /teamPostTool/.test(stack) && !/childDraft/.test(stack)
      const handle = await originalCreate(options)
      handle.agent.createStack = stack
      handle.agent.directTeamPost = directTeamPost
      handle.agent.onStart = (child) => {
        child.createStack = stack
        child.directTeamPost = directTeamPost
        child.status = 'running'
        if (posting && child.agentId === 'poster') queueMicrotask(() => observe(child))
      }
      return handle
    }

    async function leaveIdle(nodeId, outputId) {
      const run = h.theater.generate(projectId, nodeId, h.parent.id)
      await waitFor(() => h.registry.byAgent.get(nodeId)?.status === 'running', nodeId)
      const rejected = await h.theater.upsertNode(projectId, { id: outputId, type: 'record', body: `changed ${nodeId}` }, h.parent.id)
      assert.deepEqual(rejected, { ok: false, error: 'lead-write' })
      const during = (await h.theater.state(h.parent.id)).project
      assert.equal(during.nodes.find((node) => node.id === outputId).body, 'old')
      assert.equal(during.nodes.find((node) => node.id === nodeId).status, 'generating')
      const changed = await h.theater.upsertNode(projectId, { id: outputId, title: `title ${nodeId}` }, h.parent.id)
      assert.equal(changed.ok, true)
      const result = await Promise.race([
        run,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`${nodeId} did not stop`)), 5000)),
      ])
      assert.equal(result.ok, false)
      assert.equal(result.error, 'aborted')
      const saved = JSON.parse(await readFile(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
      const node = saved.projects[projectId].nodes.find((item) => item.id === nodeId)
      assert.equal(node.status, 'idle')
      assert.ok(node.liveSessionId)
      assert.notEqual(node.liveSessionId, h.parent.id)
      return node.liveSessionId
    }

    const oldRevived = await leaveIdle('revived', 'revived-out')
    const oldHeld = await leaveIdle('held', 'held-out')
    const linked = await h.theater.connect(projectId, 'open-brief', 'held', h.parent.id, 'source')
    assert.equal(linked.ok, true)
    assert.notEqual((await h.theater.state(h.parent.id)).project.nodes.find((node) => node.id === 'open-brief').status, 'done')

    await h.reopen()
    const restarted = JSON.parse(await readFile(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8')).projects[projectId]
    assert.equal(restarted.nodes.find((node) => node.id === 'revived').liveSessionId, oldRevived)
    assert.equal(restarted.nodes.find((node) => node.id === 'held').liveSessionId, oldHeld)
    assert.equal(restarted.nodes.find((node) => node.id === 'revived').status, 'idle')
    assert.equal(restarted.nodes.find((node) => node.id === 'held').status, 'idle')

    const createsBeforeRelease = h.registry.created.length
    const released = await h.theater.setControls({ paused: false }, h.parent.id)
    assert.equal(released.paused, false)
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.equal(h.registry.created.length, createsBeforeRelease)

    async function observe(child) {
      try {
        const tool = child.tools.get('team_post')
        const before = h.registry.created.length
        const first = await tool.execute({ text: 'Wake the idle peer.' })
        await waitFor(() => {
          const peers = h.registry.created.filter((item) => item.agentId === 'revived')
          const latest = peers.at(-1)
          return peers.length >= 2 && latest?.id !== oldRevived && latest.status === 'running'
        }, 'revived restart')
        await new Promise((resolve) => setTimeout(resolve, 250))
        const peer = h.registry.byAgent.get('revived')
        const steered = await tool.execute({ text: 'Steer once.' })
        const duplicate = await tool.execute({ text: 'Steer once.' })
        const saved = JSON.parse(await readFile(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
        const project = saved.projects[projectId]
        child.report = {
          before,
          creates: h.registry.created.length,
          first,
          steered,
          duplicate,
          peer,
          revived: project.nodes.find((node) => node.id === 'revived'),
          held: project.nodes.find((node) => node.id === 'held'),
          channel: project.nodes.find((node) => node.id === 'channel').channel,
          directCreates: h.registry.created.filter((item) => item.directTeamPost).map((item) => item.agentId),
          restartIds: h.registry.created.slice(before).map((item) => item.agentId),
        }
        await finish(peer, 'Revived wrote.')
        const afterStart = Date.now()
        let revivedDoneAt = 0
        let after = null
        while (Date.now() - afterStart < 5000) {
          const later = JSON.parse(await readFile(path.join(h.cwd, '.ai-theater', 'canvas.json'), 'utf8'))
          const laterProject = later.projects[projectId]
          const revived = laterProject.nodes.find((node) => node.id === 'revived')
          const held = laterProject.nodes.find((node) => node.id === 'held')
          const heldRestart = h.registry.created.slice(before).some((item) => item.agentId === 'held')
          after = { paused: later.paused === true, revived, held, heldRestart }
          if (held.status !== 'idle' || held.liveSessionId !== oldHeld || heldRestart) break
          if (revived.status === 'done' && !revivedDoneAt) revivedDoneAt = Date.now()
          if (revivedDoneAt && Date.now() - revivedDoneAt >= 1200) break
          await new Promise((resolve) => setTimeout(resolve, 40))
        }
        child.report.after = after
        await finish(child, 'Poster wrote.')
      } catch (error) {
        child.failure = error
        child.events.push({ type: 'turn/end', data: { reason: { kind: 'failed' } } })
        child.status = 'idle'
      }
    }

    posting = true
    const posted = await h.theater.generate(projectId, 'poster', h.parent.id)
    assert.equal(posted.ok, true)
    const poster = h.registry.byAgent.get('poster')
    assert.equal(poster.failure, undefined)
    const report = poster.report
    assert.equal(report.first.ok, true)
    assert.deepEqual(report.first.deliveredSessionIds, [])
    assert.equal(report.first.deliveredSessionIds.includes(oldRevived), false)
    assert.equal(report.first.deliveredSessionIds.includes(oldHeld), false)
    assert.deepEqual(report.directCreates, [])
    assert.deepEqual(report.restartIds, ['revived'])
    assert.equal(report.creates, report.before + 1)
    assert.match(report.peer.createStack, /childDraft/)
    assert.match(report.peer.createStack, /runAgentNode/)
    assert.equal(report.peer.directTeamPost, false)
    assert.equal(report.revived.status, 'generating')
    assert.equal(report.revived.liveSessionId, report.peer.id)
    assert.notEqual(report.revived.liveSessionId, oldRevived)
    assert.equal(report.held.status, 'idle')
    assert.equal(report.held.liveSessionId, oldHeld)
    assert.equal(report.after.paused, false)
    assert.equal(report.after.revived.status, 'done')
    assert.equal(report.after.held.status, 'idle')
    assert.equal(report.after.held.liveSessionId, oldHeld)
    assert.equal(report.after.heldRestart, false)
    assert.equal(report.steered.ok, true)
    assert.equal(report.steered.duplicate, undefined)
    assert.equal(report.duplicate.duplicate, true)
    assert.equal(report.peer.steers.length, 1)
    assert.match(messageText(report.peer.steers[0]), /Steer once/)
    assert.equal(messageText(report.peer.steers[0]).includes('Wake the idle peer.'), false)
    assert.equal(report.peer.followups.length, 1)
    assert.equal(report.channel.length, 2)
    assert.equal(report.channel[0].text, 'Wake the idle peer.')
    assert.equal((report.channel[0].deliveredSessionIds || []).includes(oldRevived), false)
    assert.equal((report.channel[0].deliveredSessionIds || []).includes(oldHeld), false)
    assert.equal(report.channel[1].text, 'Steer once.')
    assert.deepEqual(report.steered.deliveredSessionIds, [report.peer.id])
    assert.equal((report.steered.deliveredSessionIds || []).includes(oldRevived), false)
    assert.equal((report.steered.deliveredSessionIds || []).includes(oldHeld), false)
  } finally {
    await h.close()
  }
})
