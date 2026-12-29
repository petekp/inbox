import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { PublishFiles } from '../core/remote/herdr-app'

export async function ensurePrivateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
}

export async function writePrivateFile(path: string, text: string | Uint8Array): Promise<void> {
  try {
    await writeFile(path, text, { mode: 0o600 })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    await ensurePrivateDir(dirname(path))
    await writeFile(path, text, { mode: 0o600 })
  }
}

export async function removeFile(path: string): Promise<void> {
  await rm(path, { force: true })
}

/** Writes `text` to a private temporary file beside `path` and atomically renames it into place, cleaning up on failure. */
export async function atomicWritePrivateFile(path: string, text: string): Promise<void> {
  const tmp = join(dirname(path), `.inbox-${randomUUID()}.tmp`)
  try {
    await writePrivateFile(tmp, text)
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => undefined)
    throw error
  }
}

/** Node's private file calls for publishing a session. The move is a rename, which replaces the file in one step. */
export const nodePublishFiles: PublishFiles = {
  write: writePrivateFile,
  move: (from, to) => rename(from, to),
  remove: removeFile,
  removeFolder: path => rm(path, { recursive: true, force: true }),
}
