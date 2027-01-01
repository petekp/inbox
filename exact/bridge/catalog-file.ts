import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { sessionDisplayName } from '../../core/domain/session-tree'
import { isSessionFile } from '../../core/view/session-files'
import { UNNAMED_SESSION } from '../../core/view/session-short-name'
import { runtimeRoot } from '../tools/paths'
import type { SessionBinding } from './binding'
import { remoteHost } from './remote'

const cachePath = resolve(runtimeRoot, 'session-catalog.json')
let persisted = ''

type Named = { name: string; project: string; location: string; host: string; agent: string }
/** `endedFileAt` is when the file of a session that ended last changed. Undefined for a session that had not ended. */
type SavedSession = { binding: SessionBinding; named: Named; endedFileAt?: number | null }

/** The Herdr sessions the helper listed before it last stopped, of those the `selected` connection can still reach. */
export async function savedSessions(selected: SessionBinding): Promise<SavedSession[]> {
  const raw = await readFile(cachePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '[]'
    throw error
  })
  const saved: unknown = JSON.parse(raw)
  if (!Array.isArray(saved)) throw new Error('Saved sessions could not be read.')

  return saved.flatMap((value): SavedSession[] => {
    if (!value || typeof value !== 'object') return []
    const { binding: b, entry: e } = value
    if (
      !b ||
      !e ||
      b.socket !== selected.socket ||
      (b.machine
        ? remoteHost(b.terminal)?.appHome !== b.appHome || remoteHost(b.terminal)?.id !== b.machineId
        : b.appHome !== (selected.localAppHome ?? selected.appHome)) ||
      typeof b.terminal !== 'string' ||
      typeof b.session !== 'string'
    )
      return []
    if (b.session !== '' && !isSessionFile(`${b.session}.json`)) return []
    if (!['name', 'project', 'host', 'agent'].every(k => typeof e[k] === 'string')) return []

    return [
      {
        binding: {
          source: selected.source,
          socket: selected.socket,
          appHome: b.appHome,
          session: b.session,
          terminal: b.terminal,
          ...(b.machine ? { machine: b.machine, machineId: b.machineId } : {}),
        },
        named: {
          name: sessionDisplayName(e.name, UNNAMED_SESSION),
          project: e.project,
          location: typeof e.location === 'string' ? e.location : '',
          host: e.host,
          agent: e.agent,
        },
        ...(value.endedFileAt === null || typeof value.endedFileAt === 'number'
          ? { endedFileAt: value.endedFileAt }
          : {}),
      },
    ]
  })
}

export async function saveSessions(
  sessions: readonly { binding: SessionBinding; entry: Named; endedFileAt?: number | null }[],
) {
  const text = JSON.stringify(
    sessions.map(({ binding, entry: { name, project, location, host, agent }, endedFileAt }) => ({
      binding,
      entry: { name, project, location, host, agent },
      endedFileAt,
    })),
  )
  if (text === persisted) return
  await atomicWritePrivateFile(cachePath, text)
  persisted = text
}
