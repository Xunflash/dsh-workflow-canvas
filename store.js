import { mkdir, readFile, writeFile, rename, rm, open } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { agentTimeoutMs, blankProject, normalizeProject } from './logic.js'
import { sniffMedia } from './src/runtime/upload.js'
import { createSerialQueue } from './src/runtime/serial-queue.js'

function dataDir() {
  const base = process.env.DSH_PROFILE_DIR || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(base, 'ai-theater-canvas')
}

function defaultSettings(config = {}) {
  return {
    agentTimeoutMs: agentTimeoutMs(config.agentTimeoutMs),
    planInterview: config.planInterview !== false,
  }
}

function mediaKind(kind, mime = '') {
  if (kind === 'video' || mime.startsWith('video/')) return 'video'
  if (kind === 'audio' || mime.startsWith('audio/')) return 'audio'
  return 'image'
}

export function createStore(config = {}) {
  const enqueue = createSerialQueue()
  const dir = dataDir()
  const mediaDir = path.join(dir, 'media')
  const file = path.join(dir, 'canvas.json')
  let data = null
  let loading = null

  async function ensure() {
    if (data) return data
    if (!loading) loading = load()
    await loading
    return data
  }

  async function load() {
    await mkdir(mediaDir, { recursive: true })
    const defaults = defaultSettings(config)
    try {
      const raw = await readFile(file, 'utf8')
      const parsed = JSON.parse(raw)
      data = hydrate(parsed, defaults)
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        const broken = `${file}.bad-${Date.now()}`
        await rename(file, broken).catch(() => {})
      }
      const project = blankProject('未命名剧场')
      data = {
        version: 1,
        revision: 1,
        activeProjectId: project.id,
        settings: defaults,
        projects: { [project.id]: project },
      }
      await persist()
    }
  }

  function hydrate(parsed, defaults) {
    const projects = {}
    const source = parsed?.projects && typeof parsed.projects === 'object' ? parsed.projects : {}
    for (const value of Object.values(source)) {
      const project = normalizeProject(value)
      projects[project.id] = project
    }
    if (!Object.keys(projects).length) {
      const project = blankProject('未命名剧场')
      projects[project.id] = project
    }
    const active = projects[parsed?.activeProjectId] ? parsed.activeProjectId : Object.keys(projects)[0]
    const settings = {
      ...defaults,
      ...(parsed?.settings && typeof parsed.settings === 'object' ? {
        agentTimeoutMs: agentTimeoutMs(parsed.settings.agentTimeoutMs ?? defaults.agentTimeoutMs),
        planInterview: parsed.settings.planInterview !== false,
      } : {}),
    }
    return {
      version: 1,
      revision: Number(parsed?.revision) || 1,
      activeProjectId: active,
      settings,
      projects,
    }
  }

  async function persist() {
    data.revision += 1
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
    await mkdir(dir, { recursive: true })
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 })
    await rename(tmp, file)
  }

  async function update(mutator) {
    return enqueue(async () => {
      const current = await ensure()
      await mutator(current)
      await persist()
      return current
    })
  }

  return {
    dir,
    current() {
      return data
    },
    async snapshot() {
      return ensure()
    },
    update,
    async readMedia(id, { signal, maxBytes = Infinity } = {}) {
      if (!/^[a-zA-Z0-9-]{16,80}$/.test(id)) return null
      try {
        const meta = JSON.parse(await readFile(path.join(mediaDir, `${id}.json`), 'utf8'))
        signal?.throwIfAborted()
        const handle = await open(path.join(mediaDir, `${id}.bin`), 'r')
        let buffer
        try {
          const info = await handle.stat()
          if (!info.isFile() || info.size > maxBytes) return null
          buffer = await handle.readFile({ signal })
        } finally { await handle.close() }
        const mime = MEDIA_OK(meta?.mime) ? meta.mime : sniffMedia(buffer)
        if (!mime) return null
        return { buffer, mime, kind: mediaKind(meta?.kind, mime) }
      } catch {
        return null
      }
    },
    async saveBuffer(buffer, mime, kind, remoteUrl = '') {
      const sniffed = sniffMedia(buffer, mime)
      if (!sniffed) return null
      const resolvedKind = mediaKind(kind, sniffed)
      const id = randomUUID()
      await mkdir(mediaDir, { recursive: true })
      await writeFile(path.join(mediaDir, `${id}.bin`), buffer, { mode: 0o600 })
      await writeFile(path.join(mediaDir, `${id}.json`), JSON.stringify({ mime: sniffed, kind: resolvedKind, remoteUrl }), { mode: 0o600 })
      return { id, kind: resolvedKind, mime: sniffed, remoteUrl }
    },
    async saveRemote(url, kind) {
      if (!/^https?:\/\//i.test(url)) return null
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) })
      if (!response.ok) return null
      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length > 80 * 1024 * 1024) return null
      return this.saveBuffer(buffer, response.headers.get('content-type') || '', kind, url)
    },
    async removeMedia(id) {
      if (!/^[a-zA-Z0-9-]{16,80}$/.test(id)) return
      await rm(path.join(mediaDir, `${id}.bin`), { force: true })
      await rm(path.join(mediaDir, `${id}.json`), { force: true })
    },
  }
}

function MEDIA_OK(mime) {
  return mime === 'image/png'
    || mime === 'image/jpeg'
    || mime === 'image/webp'
    || mime === 'image/gif'
    || mime === 'video/mp4'
    || mime === 'video/webm'
    || mime === 'audio/mpeg'
    || mime === 'audio/wav'
    || mime === 'audio/ogg'
}
