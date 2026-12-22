import { publishedSessionPath } from '../../core/remote/herdr'
import { isTooLargeError, readSessionFile } from '../../core/remote/herdr-read'
import type { ReadSession } from '../../core/remote/herdr-read'
import { unreadableOf } from '../../core/remote/unreadable'
import type { Unreadable } from '../../core/remote/unreadable'
import type { SessionBinding } from './binding'
import { readPublished } from './remote'

/** The host answers, but its session file cannot be used, for the cause `unreadable` gives. */
export class UnreadableInbox extends Error {
  constructor(readonly unreadable: Unreadable) {
    super('The agent’s Inbox could not be read.')
  }
}

/**
 * Reads the session file `binding` names. A file it cannot use throws `UnreadableInbox`. A read another computer did
 * not answer throws the error it gave.
 */
export async function readInbox(binding: SessionBinding, fresh = false): Promise<Extract<ReadSession, { is: 'read' }>> {
  let unanswered: { error: unknown } | null = null
  let isRetry = false
  const readText = async () => {
    try {
      return await readPublished(binding, fresh || isRetry)
    } catch (error) {
      if (binding.machine && !isTooLargeError(error)) unanswered = { error }
      throw error
    } finally {
      isRetry = true
    }
  }
  const read = await readSessionFile(readText, publishedSessionPath(binding.appHome, binding.session), Bun.sleep)
  if (unanswered !== null) throw (unanswered as { error: unknown }).error
  if (read.is === 'read') return read
  throw new UnreadableInbox(unreadableOf(read) ?? { cause: 'read-failed', why: read.is })
}
