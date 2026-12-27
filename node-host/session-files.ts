import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { KEPT_SESSIONS } from '../core/domain/ledger'
import { mapFiles } from '../core/runtime/file-batches'
import { isSessionFile, missingAsNull, sessionFile, staleSessionFiles } from '../core/view/session-files'

export function statePath(dir: string, sessionId: string): string {
  return join(dir, 'sessions', sessionFile(sessionId))
}

export async function sessionsToPrune<Saved>(
  dir: string,
  keep: string,
  upgrade: (saved: Saved, id: string) => unknown,
) {
  const folder = join(dir, 'sessions')
  const names = ((await readdir(folder).catch(missingAsNull)) ?? []).filter(isSessionFile)
  if (names.length <= KEPT_SESSIONS) return []
  const readable = await mapFiles(names, async name => {
    const path = join(folder, name)
    const sessionId = name.slice(0, -'.json'.length)
    try {
      const { mtimeMs } = await stat(path)
      upgrade(JSON.parse(await readFile(path, 'utf8')), sessionId)
      return { name, path, sessionId, mtimeMs }
    } catch {
      return null
    }
  })

  return staleSessionFiles(
    readable.filter(f => f !== null),
    keep,
  )
}
