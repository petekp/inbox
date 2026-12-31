import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { sessionDisplayName } from '../../core/domain/session-tree'
import type { LastRead } from '../../core/view/degraded'
import { isSessionFile } from '../../core/view/session-files'
import { UNNAMED_SESSION } from '../../core/view/session-short-name'
import { runtimeRoot } from '../tools/paths'
import type { SessionBinding } from './binding'
import { remoteHost } from './remote'

const cachePath = resolve(runtimeRoot, 'session-catalog.json')
let persisted = ''

type Named = { name: string; project: string; location: string; host: string; agent: string }
type SavedSession = { binding: SessionBinding; named: Named; lastRead?: LastRead }

/** The counts a saved list holds of a session's last read, or none when it holds no valid ones. */
export function savedLastRead(value: unknown): LastRead | undefined {
  if (typeof value !== 'object' || value === null || !('asks' in value) || !('prs' in value)) return undefined
  const { asks, prs } = value
  return typeof asks === 'number' && typeof prs === 'number' ? { asks, prs } : undefined
}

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
        lastRead: savedLastRead(value.lastRead),
      },
    ]
  })
}

export async function saveSessions(
  sessions: readonly { binding: SessionBinding; entry: Named; lastRead?: LastRead }[],
) {
  const text = JSON.stringify(
    sessions.map(({ binding, entry: { name, project, location, host, agent }, lastRead }) => ({
      binding,
      entry: { name, project, location, host, agent },
      lastRead,
    })),
  )
  if (text === persisted) return
  await atomicWritePrivateFile(cachePath, text)
  persisted = text
}
