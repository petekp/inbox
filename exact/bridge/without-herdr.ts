import { summaryAskCount } from '../../core/remote/summary'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { LastRead } from '../../core/view/degraded'
import type { SessionView } from '../../core/view/session-view'
import type { SessionBinding } from './binding'
import { fileChangedAt, lastReadOf, noteLastRead } from './last-read'
import { viewOfRead } from './listed-session'
import { readInbox, UnreadableInbox } from './read-inbox'
import { publishedTerminal } from './remote'

/** A session as its file has it. `counts` is null when the agent could not read its saved inbox. */
type FromFile = { read: Extract<ReadSession, { is: 'read' }>; view: SessionView; counts: LastRead | null }

/** Whether the session's file is on this computer, so it can be read while Herdr does not answer. */
export const hasFileHere = (binding: SessionBinding): boolean => binding.machine === undefined && binding.session !== ''

/**
 * Reads a session of this computer from its file alone, for while Herdr does not say what its terminal runs. Throws as
 * `readInbox` does, and when another session or terminal published the file.
 */
export async function readWithoutHerdr(binding: SessionBinding): Promise<FromFile> {
  const changedAt = await fileChangedAt(binding)
  const read = await readInbox(binding)
  const { sessionId, terminal, agent } = read.envelope
  if (sessionId !== binding.session || terminal !== publishedTerminal(binding))
    throw new UnreadableInbox({ cause: 'damaged', why: 'published session does not match terminal' })
  const view = viewOfRead(read, Date.now())
  const asks = summaryAskCount(read.session, view, read.openDialog, agent)
  const counts = read.isReadFailed ? null : { asks, prs: view.prs.count }
  const isWorking = read.session.presence.isTurnRunning
  await noteLastRead(binding, counts && { ...counts, isWorking }, changedAt)

  return { read, view, counts }
}

/** What waits in a session no page shows: from its file when that is here and can be read, else as it was last read. */
export async function lastKnownOf(binding: SessionBinding): Promise<LastRead | undefined> {
  if (hasFileHere(binding)) await readWithoutHerdr(binding).catch(() => null)

  return lastReadOf(binding)
}
