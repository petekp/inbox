import { link, readdir, readFile, rename, rmdir, unlink } from 'node:fs/promises'

import type { SummaryFiles } from '../core/remote/session-summary'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'
import { isPidRunning } from './pid'

/** Moves `from` to `to` unless a file is at `to`. A hard link fails when its target exists, where a rename replaces it. */
export async function moveNoReplace(from: string, to: string): Promise<boolean> {
  const isLinked = await link(from, to).then(
    () => true,
    (error: unknown) => {
      if ((error as { code?: unknown }).code === 'EEXIST') return false
      throw error
    },
  )
  if (isLinked) await unlink(from)

  return isLinked
}

/** Node's file calls for session summaries. The move is a rename, which replaces the file in one step. */
export const summaryFiles = (log: (text: string) => void): SummaryFiles => ({
  list: folder => readdir(folder).catch(() => []),
  read: path => readFile(path, 'utf8').catch(missingAsNull),
  write: writePrivateFile,
  move: (from, to) => rename(from, to),
  moveNoReplace,
  removeFiles: async paths => void (await Promise.all(paths.map(removeFile))),
  removeEmptyFolder: folder => rmdir(folder),
  livePids: async pids => new Set(pids.filter(isPidRunning)),
  log,
})
