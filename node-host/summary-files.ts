import { readdir, readFile, rename, rmdir } from 'node:fs/promises'

import type { SummaryFiles } from '../core/remote/session-summary'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'
import { isPidRunning } from './pid'

/** Node's file calls for session summaries. The move is a rename, which replaces the file in one step. */
export const summaryFiles = (log: (text: string) => void): SummaryFiles => ({
  list: folder => readdir(folder).catch(() => []),
  read: path => readFile(path, 'utf8').catch(missingAsNull),
  write: writePrivateFile,
  move: (from, to) => rename(from, to),
  removeFiles: async paths => void (await Promise.all(paths.map(removeFile))),
  removeEmptyFolder: folder => rmdir(folder),
  livePids: async pids => new Set(pids.filter(isPidRunning)),
  log,
})
