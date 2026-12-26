import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { mapFiles } from '../core/runtime/file-batches'
import { historyFolder } from '../core/domain/question-history'
import type { HistoryFs, HistoryPlace } from '../core/runtime/history-store'
import { isSessionFile, missingAsNull } from '../core/view/session-files'
import type { Session } from '../types'
import { atomicWritePrivateFile } from './atomic-write'

/** The question history's files through `node:fs`. A write goes to a private temporary file first with cleanup on failure. */
const nodeFs: HistoryFs = {
  list: async folder => {
    const names = ((await readdir(folder).catch(missingAsNull)) ?? []).filter(name => name.endsWith('.json'))
    const listed = await mapFiles(names, async name => {
      const info = await stat(join(folder, name)).catch(() => null)
      return info?.isFile() ? { name, mtimeMs: info.mtimeMs } : null
    })
    return listed.filter(x => x !== null)
  },
  read: path => readFile(path, 'utf8').catch(missingAsNull),
  write: atomicWritePrivateFile,
}

/** The question history for `host` sessions saved under `dir`, or null when the environment names no home. */
export function questionHistoryPlace<S extends Session>(
  env: Readonly<Record<string, string | undefined>>,
  dir: string,
  host: HistoryPlace['host'],
  readState: (dir: string, id: string) => Promise<S>,
): HistoryPlace | null {
  const folder = historyFolder(env)
  if (!folder) return null

  return {
    fs: nodeFs,
    folder,
    host,
    keptSessions: async () => {
      const names = (await readdir(join(dir, 'sessions')).catch(() => [])).filter(isSessionFile)
      const read = await mapFiles(names, async name => {
        const id = name.slice(0, -'.json'.length)
        const session = await readState(dir, id).catch(() => null)
        return session ? { id, session } : null
      })
      return read.filter(x => x !== null)
    },
  }
}
