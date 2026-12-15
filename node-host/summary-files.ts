import { constants } from 'node:fs'
import { copyFile, link, readdir, readFile, rename, rmdir, unlink } from 'node:fs/promises'

import type { SummaryFiles } from '../core/remote/session-summary'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'
import { isPidRunning } from './pid'

const codeOf = (error: unknown) => (error as { code?: unknown }).code

/**
 * Places `from` at `to` unless a file is at `to`. A hard link fails when its target exists, where a rename replaces it.
 * On a filesystem without hard links, such as FAT or exFAT, it copies to a file it creates only when none is there.
 */
async function placeNoReplace(from: string, to: string): Promise<boolean> {
  try {
    await link(from, to)
    return true
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false
    if (codeOf(error) === 'ENOENT') throw error
  }
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL)
    return true
  } catch (error) {
    if (codeOf(error) === 'EEXIST') return false
    throw error
  }
}

/** Moves `from` to `to` unless a file is at `to`. */
export async function moveNoReplace(from: string, to: string): Promise<boolean> {
  const isPlaced = await placeNoReplace(from, to)
  if (isPlaced) await unlink(from)

  return isPlaced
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
