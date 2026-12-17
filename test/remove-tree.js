import { rm } from 'node:fs/promises'

const options = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }

export async function removeTree(target) {
  const retries = 3
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await rm(target, options)
      return
    } catch (error) {
      if (error?.code !== 'ENOTEMPTY' || attempt === retries) throw error
    }
  }
}
