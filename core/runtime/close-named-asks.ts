import type { Session } from '../../types'
import { isSentElsewhere, settleNamedAsks, type RunningSession } from '../domain/named-asks'
import type { SessionHost } from './session-host'

type LookHost<S extends Session> = Pick<SessionHost<S>, 'read' | 'now'> & {
  update(change: (s: S) => S): Promise<unknown>
}
type ReadRunning = () => Promise<readonly RunningSession[]>

/**
 * Closes the questions and tasks of session `id` that only sent the person to another session, once what they were for
 * is settled there. A host runs it once a minute. It reads the other sessions only while such a question or task is open.
 */
export async function closeNamedAsks<S extends Session>(
  host: LookHost<S>,
  id: string,
  runningSessions: ReadRunning,
): Promise<void> {
  const { ledger } = await host.read()
  if (!ledger.items.some(isSentElsewhere)) return
  const [sessions, now] = await Promise.all([runningSessions(), host.now()])
  if (settleNamedAsks(ledger, id, sessions, now) === ledger) return
  await host.update(s => ({ ...s, ledger: settleNamedAsks(s.ledger, id, sessions, now) }))
}

/**
 * Runs `closeNamedAsks` as soon as a session has a new question or task that sends the person elsewhere, so it finds what
 * that one means before the person answers it. A host calls it after each change of a session.
 */
export function newNamedAsksLook() {
  const looked = new Set<string>()

  return async <S extends Session>(host: LookHost<S>, id: string, runningSessions: ReadRunning): Promise<void> => {
    const { ledger } = await host.read()
    const unseen = ledger.items
      .filter(isSentElsewhere)
      .map(item => JSON.stringify([id, item.id, item.ask]))
      .filter(key => !looked.has(key))
    if (unseen.length === 0) return
    for (const key of unseen) looked.add(key)
    await closeNamedAsks(host, id, runningSessions)
  }
}
