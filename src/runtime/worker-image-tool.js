import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { resolveWorkspacePath } from './worker-tools.js'

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

export function readImageTool(cwd, { attachments, llm, route } = {}) {
  return {
    name: 'read_image',
    description: 'Read an existing workspace PNG/JPEG/WebP/GIF image as an actual image attachment. Use this to inspect browser screenshots; text summaries or brightness grids do not replace visual inspection. No generation or file modification.',
    timeoutMs: 30000,
    parameters: { type: 'object', additionalProperties: false, properties: { path: { type: 'string' } }, required: ['path'] },
    output: { schema: { type: 'object', additionalProperties: true }, render(_args, value) {
      if (!value?.ok) return [{ type: 'text', text: JSON.stringify(value) }]
      return [{ type: 'text', text: JSON.stringify({ path: value.path, width: value.image.width, height: value.image.height }) }, { type: 'image', attachment: value.image }]
    } },
    async execute(args, exec = {}) {
      const target = await resolveWorkspacePath(cwd, args?.path)
      if (!target) return { ok: false, error: 'bad-path' }
      const mediaType = IMAGE_TYPES[path.extname(target).toLowerCase()]
      if (!mediaType) return { ok: false, error: 'unsupported-image' }
      if (!attachments?.saveImage) return { ok: false, error: 'attachment-runtime-required' }
      if (!route?.provider || !route?.model || !llm?.resolveModelInfo) return { ok: false, error: 'image-route-required' }
      try {
        const info = await llm.resolveModelInfo(route.provider, route.model, exec.signal)
        if (!info?.inputModalities?.includes('image')) return { ok: false, error: 'image-input-unavailable', detail: 'The selected model does not accept images. Report this limitation; do not claim visual inspection.' }
        const cap = Math.min(8 * 1024 * 1024, attachments.imageLimits?.maxImageBytes ?? Infinity, attachments.imageLimits?.maxMessageImageBytes ?? Infinity)
        const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW)
        try {
          const root = await realpath(cwd)
          const actual = await realpath(`${process.platform === 'linux' ? '/proc/self/fd' : '/dev/fd'}/${file.fd}`)
          const relative = path.relative(root, actual)
          if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)
            || relative.split(path.sep).some((part) => ['.git', '.ai-theater', 'node_modules'].includes(part))) return { ok: false, error: 'bad-path' }
          const stats = await file.stat()
          if (!stats.isFile()) return { ok: false, error: 'no-file' }
          if (stats.size > cap) return { ok: false, error: 'too-large' }
          const buffer = Buffer.alloc(cap + 1)
          const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
          if (bytesRead > cap) return { ok: false, error: 'too-large' }
          if (exec.signal?.aborted) return { ok: false, error: 'aborted' }
          const image = await attachments.saveImage({ data: buffer.subarray(0, bytesRead), mediaType, name: path.basename(target) })
          return { ok: true, path: target, image }
        } finally { await file.close() }
      } catch (error) {
        return { ok: false, error: 'image-read-failed', detail: String(error?.message || error).slice(0, 400) }
      }
    },
  }
}
