import { publishedSessionPath } from '../../core/remote/herdr'
import { readSession, readSessionFile } from '../../core/remote/herdr-read'
import type { ReadSession } from '../../core/remote/herdr-read'
import { unreadableOf } from '../../core/remote/unreadable'
import type { Unreadable } from '../../core/remote/unreadable'
import { unreadableSummaryText } from '../../core/view/degraded'
import type { SessionBinding } from './binding'
import {
  HostUnreachableError,
  MissingSessionError,
  readPublished,
  SessionReadError,
  TooLargeSessionError,
} from './remote'

/** The host answers, but its session file cannot be used, for the cause `unreadable` gives. */
export class UnreadableInbox extends Error {
  constructor(readonly unreadable: Unreadable) {
    super('The agent’s Inbox could not be read.')
    this.name = 'UnreadableInbox'
  }
}

/** The host answers, and this session has not written a published Inbox file yet. */
export class MissingInbox extends Error {
  constructor() {
    super('This session has not published an Inbox yet.')
    this.name = 'MissingInbox'
  }
}

type ReadInboxOptions = {
  fresh?: boolean
  retryTorn?: boolean
  verifiedConnected?: boolean
}

const REMOTE_TORN_RETRY_MS = 30

function unwrapRead(read: ReadSession): Extract<ReadSession, { is: 'read' }> {
  if (read.is === 'read') return read
  if (read.is === 'missing') throw new MissingInbox()
  throw new UnreadableInbox(unreadableOf(read) ?? { cause: 'read-failed', why: read.is })
}

async function readRemoteInbox(
  binding: SessionBinding,
  options: { fresh: boolean; retryTorn: boolean; verifiedConnected: boolean },
): Promise<Extract<ReadSession, { is: 'read' }>> {
  const attempt = async (fresh: boolean, verifiedConnected: boolean): Promise<ReadSession> => {
    try {
      const text = await readPublished(binding, fresh, { verifiedConnected })
      return readSession(text)
    } catch (error) {
      if (error instanceof MissingSessionError) return { is: 'missing' }
      if (error instanceof TooLargeSessionError) return { is: 'too-large' }
      if (error instanceof SessionReadError) return { is: 'read-failed', reason: error.reason }
      if (error instanceof HostUnreachableError) throw error
      throw new HostUnreachableError()
    }
  }
  let got = await attempt(options.fresh, options.verifiedConnected)
  if (got.is === 'torn' && options.retryTorn) {
    await Bun.sleep(REMOTE_TORN_RETRY_MS)
    got = await attempt(true, true)
  }
  return unwrapRead(got)
}

/**
 * Reads the session file `binding` names. A missing file throws `MissingInbox`; a file that cannot be used (too large,
 * newer format, damaged, or unreadable on a connected host) throws `UnreadableInbox`. A remote computer that did not
 * answer throws `HostUnreachableError`.
 */
export async function readInbox(
  binding: SessionBinding,
  freshOrOptions: boolean | ReadInboxOptions = false,
): Promise<Extract<ReadSession, { is: 'read' }>> {
  const options =
    typeof freshOrOptions === 'boolean'
      ? { fresh: freshOrOptions, retryTorn: true, verifiedConnected: false }
      : {
          fresh: freshOrOptions.fresh ?? false,
          retryTorn: freshOrOptions.retryTorn ?? true,
          verifiedConnected: freshOrOptions.verifiedConnected ?? false,
        }
  if (binding.machine) return readRemoteInbox(binding, options)
  const readText = async (): Promise<string | null> => {
    try {
      return await readPublished(binding, options.fresh)
    } catch (error) {
      if (error instanceof MissingSessionError) return null
      throw error
    }
  }
  let fatal: Unreadable | null = null
  const read = await readSessionFile(
    async () => {
      try {
        return await readText()
      } catch (error) {
        if (error instanceof TooLargeSessionError) {
          fatal = { cause: 'too-large', why: 'over the size Herdr reads' }
          return null
        }
        if (error instanceof SessionReadError) {
          fatal = { cause: 'read-failed', why: error.reason }
          return null
        }
        throw error
      }
    },
    publishedSessionPath(binding.appHome, binding.session),
    Bun.sleep,
  )
  if (fatal !== null) throw new UnreadableInbox(fatal)
  return unwrapRead(read)
}

/** Maps a read failure onto safe catalog state and user-facing text, never leaking private host paths. */
export function classifySessionReadFailure(
  error: unknown,
  agent: string,
): { state: 'unavailable' | 'disconnected'; reason: string; unreadable?: Unreadable; missing?: boolean } {
  if (error instanceof UnreadableInbox)
    return {
      state: 'unavailable',
      reason: unreadableSummaryText(error.unreadable.cause, agent, 'exact'),
      unreadable: error.unreadable,
    }
  if (error instanceof MissingInbox) return { state: 'unavailable', reason: error.message, missing: true }
  if (error instanceof HostUnreachableError) return { state: 'disconnected', reason: error.message }
  return {
    state: 'unavailable',
    reason: unreadableSummaryText('read-failed', agent, 'exact'),
    unreadable: { cause: 'read-failed', why: 'could not read session' },
  }
}
