import type { HerdrPressOutcome, Session } from '../../types'
import { isClientId } from '../domain/client-features'
import type { SignInHost } from '../view/banners'
import { HERDR_FORMAT } from './herdr'
import type { HerdrEnvelope } from './herdr-envelope'
import type { OpenDialog } from '../view/dialog-row'
import { asSaved, upgradeSession } from '../view/session-files'
import type { SavedSession } from '../view/session-files'
import { isAbsolutePath } from '../domain/local-paths'

/**
 * A published session file, read. `missing`: no file, as before the host's first write or after the session ended.
 * `torn`: not JSON, which a read mid-write can give, so the look reads again. `newer`: a format from a newer host.
 * `too-large`: over the size Herdr's `readTextFile` reads. `refused`: its content is not a session this build knows, with
 * what is wrong. `read-failed`: the read itself failed, with Herdr's error.
 * `signInHost`: the host the look names in a sign-in step, or the host's agent when the look does not know its id.
 * `isTrimmed`: the host left out older closed items to keep the file under the 1 MiB Herdr's `readTextFile` reads.
 * `published`: the session as its host holds it, which a look hashes a row's version from, as `asSaved` says. `session`
 * is in this build's shape, so a look newer than the host draws it.
 * `lastPress`: the last press file the host handled, and whether it applied, found its row already changed, or was
 * refused, with why.
 * `projectFolder`: the absolute folder the host opens a relative path against, or null when the host gave none.
 * `isFetchingPrs`: the host had a PR fetch running. A file from a host that does not say reads as not fetching.
 * `isReadFailed`: the host could not read the saved inbox. A file from a host that does not say reads as read.
 * `isSendHeld`: Claude Code holds the inbox's messages after the person stopped the session. A file from a host that
 * does not say reads as not held.
 * `isNotTakingPresses`: the host had stopped reading its press folder when it published. A file from a host that does
 * not say reads as taking presses.
 * `turnReadFailedAt`: when Codex first failed to read whether the running turn still runs, or null.
 * `openDialog`: the agent's own dialog that waits on the person, or null. Its text is null from a host that names only
 * its kind.
 * `recordsLookCopies`: the host saves the opens and copies a look ran as a press's result. A file from a host that does
 * not say reads as not recording them.
 * `savesCollapses`: the session carries `collapsed`, so its host saves the collapses the look writes. An older host
 * deletes a collapse file unread.
 */
export type ReadSession =
  | {
      is: 'read'
      envelope: ReadEnvelope
      signInHost: SignInHost
      session: Session
      published: Session
      isTrimmed: boolean
      savesCollapses: boolean
      recordsLookCopies: boolean
      lastPress: LastPress | null
      projectFolder: string | null
      isFetchingPrs: boolean
      isReadFailed: boolean
      isSendHeld: boolean
      isNotTakingPresses: boolean
      turnReadFailedAt: number | null
      openDialog: OpenDialog | null
    }
  | { is: 'missing' }
  | { is: 'torn' }
  | { is: 'newer'; format: number }
  | { is: 'too-large' }
  | { is: 'refused'; reason: string }
  | { is: 'read-failed'; reason: string }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

const SOURCE_FIELDS = ['host', 'agent', 'sessionId', 'terminal'] as const

/** A published envelope as a look reads it. A host newer than the look publishes a `host` id the look does not know. */
export type ReadEnvelope = Omit<HerdrEnvelope, 'host'> & { host: string }

export type LastPress = HerdrPressOutcome

function lastPressOf(x: unknown): LastPress | null {
  if (!isRecord(x) || typeof x.id !== 'string') return null
  if (x.outcome === 'refused') return typeof x.why === 'string' ? { id: x.id, outcome: 'refused', why: x.why } : null
  return x.outcome === 'applied' || x.outcome === 'stale' ? { id: x.id, outcome: x.outcome } : null
}

/** A session file's text, read and checked, with its session in the current shape. */
export function readSession(text: string | null): ReadSession {
  if (text === null) return { is: 'missing' }
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return { is: 'torn' }
  }
  if (!isRecord(file)) return { is: 'refused', reason: 'not an object' }
  const { format } = file
  if (typeof format === 'number' && format > HERDR_FORMAT) return { is: 'newer', format }
  if (format !== HERDR_FORMAT) return { is: 'refused', reason: `unknown format ${String(format)}` }
  const missing = SOURCE_FIELDS.find(field => typeof file[field] !== 'string' || file[field].trim() === '')
  if (missing) return { is: 'refused', reason: `no ${missing}` }
  if (typeof file.writtenAt !== 'number') return { is: 'refused', reason: 'no writtenAt' }
  if (!isRecord(file.session)) return { is: 'refused', reason: 'no session' }
  const envelope = file as ReadEnvelope
  const saved = file.session as SavedSession
  const session = upgradeSession(saved)

  return {
    is: 'read',
    envelope,
    signInHost: isClientId(envelope.host) ? envelope.host : { agent: envelope.agent },
    session,
    published: asSaved(saved, session),
    isTrimmed: file.trimmed === true,
    savesCollapses: 'collapsed' in file.session,
    recordsLookCopies: file.recordsLookCopies === true,
    lastPress: lastPressOf(file.lastPress),
    projectFolder:
      typeof file.projectFolder === 'string' && isAbsolutePath(file.projectFolder) ? file.projectFolder : null,
    isFetchingPrs: file.isFetchingPrs === true,
    isReadFailed: file.isReadFailed === true,
    isSendHeld: file.isSendHeld === true,
    isNotTakingPresses: file.isNotTakingPresses === true,
    turnReadFailedAt: typeof file.turnReadFailedAt === 'number' ? file.turnReadFailedAt : null,
    openDialog:
      file.openDialog === 'question' || file.openDialog === 'permission'
        ? {
            kind: file.openDialog,
            text: typeof file.openDialogText === 'string' ? file.openDialogText : null,
            ...(typeof file.openDialogCommand === 'string' ? { command: file.openDialogCommand } : {}),
          }
        : null,
  }
}

/** A read mid-write gives torn JSON: the look reads again this soon, this many times. */
const TORN_RETRY_MS = 30
const TORN_RETRIES = 5

/** Herdr's `readTextFile` fails with these words when a file is over its limit, on this computer, another or WSL. */
export const isTooLargeError = (error: unknown): boolean => /exceeds (?:the )?1 MiB/.test(String(error))

const failedRead = (error: unknown): ReadSession =>
  isTooLargeError(error) ? { is: 'too-large' } : { is: 'read-failed', reason: String(error) }

/** Reads the session file at `path`, again after a torn read. `parse` can give an answer of its own, which ends the read. */
export async function readSessionFile<Other extends { is: string } = never>(
  read: (path: string) => Promise<string | null>,
  path: string,
  sleep: (ms: number) => Promise<unknown>,
  parse: (text: string | null) => ReadSession | Promise<ReadSession | Other> = readSession,
): Promise<ReadSession | Other> {
  for (let n = 0; ; n++) {
    const got = await read(path).then(parse, failedRead)
    if (got.is !== 'torn' || n >= TORN_RETRIES) return got
    await sleep(TORN_RETRY_MS)
  }
}
