import type { Session } from '../../types'
import { isSentElsewhere, settleNamedAsks, type RunningSession } from '../domain/named-asks'
import type { SessionHost } from './session-host'

/**
 * Closes the questions and tasks of session `id` that only sent the person to another session, once that one has what
 * they were for. A host runs it once a minute. It reads the other sessions only while such a question or task is open.
 */
export async function closeNamedAsks<S extends Session>(
  host: Pick<SessionHost<S>, 'read' | 'now'> & { update(change: (s: S) => S): Promise<unknown> },
  id: string,
  runningSessions: () => Promise<readonly RunningSession[]>,
): Promise<void> {
  const { ledger } = await host.read()
  if (!ledger.items.some(isSentElsewhere)) return
  const [sessions, now] = await Promise.all([runningSessions(), host.now()])
  if (settleNamedAsks(ledger, id, sessions, now) === ledger) return
  await host.update(s => ({ ...s, ledger: settleNamedAsks(s.ledger, id, sessions, now) }))
}
