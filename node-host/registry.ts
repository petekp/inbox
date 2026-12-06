import { readdir, readFile, rename } from 'node:fs/promises'

import type { RegistryFiles } from '../core/runtime/session-registry'
import { missingAsNull } from '../core/view/session-files'
import { removeFile, writePrivateFile } from './atomic-write'
import { isPidRunning } from './pid'

/** Node's file calls for the session registry. The move is a rename, which replaces the file in one step. */
export const registryFiles = (log: (text: string) => void): RegistryFiles => ({
  list: folder => readdir(folder).catch(() => []),
  read: path => readFile(path, 'utf8').catch(missingAsNull),
  write: writePrivateFile,
  move: (from, to) => rename(from, to),
  remove: removeFile,
  livePids: async pids => new Set(pids.filter(isPidRunning)),
  log,
})
