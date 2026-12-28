import type { remoteViewerReceipts } from '../runtime/remote-viewers'
import type { remoteReceipts } from '../runtime/remote-command-state'
import type { Dialog, HerdrPressOutcome, Session } from '../../types'
import type { ClientId } from '../domain/client-features'
import type { HooksTrust } from '../view/hooks-trust'
import { presentedSession } from '../view/session-presentation'
import { HERDR_FORMAT } from './herdr'
import { isAbsolutePath } from '../domain/local-paths'

/**
 * Who publishes a session for the Herdr look, and when. `agent` is the name the shared texts use, as in "Tell Claude".
 * `projectFolder` is the folder the host opens a relative path against, so the look can open one itself.
 */
export type EnvelopeSource = {
  receipts?: ReturnType<typeof remoteReceipts>
  viewers?: ReturnType<typeof remoteViewerReceipts>
  remoteProtocol?: 2
  remoteActions?: readonly string[]
  remoteHistoryAfter?: number
  host: ClientId
  agent: string
  sessionId: string
  terminal: string
  writtenAt: number
  projectFolder?: string
  /** Whether the host has a PR fetch running for the session, which the saved session does not hold. */
  isFetchingPrs?: boolean
  /** Whether the host could not read the session's saved inbox, so its asks and findings may be missing. */
  isReadFailed?: boolean
  /** Whether Claude Code holds the inbox's messages after the person stopped the session, until they write to it. */
  isSendHeld?: boolean
  /** The kind of the agent's own dialog that waits on the person, while one is open. */
  openDialog?: Dialog['kind']
  /** What that dialog asks: the question, or a permission title's words after "Allow", as "Claude to run npm test". */
  openDialogText?: string
  /** The command that permission is for, when the text does not quote it. */
  openDialogCommand?: string
  /** When Codex first failed to read whether the running turn still runs, so the look draws its working marks still. */
  turnReadFailedAt?: number
  /** Whether the host had not read the session's Herdr press folder for 30 seconds when it published. */
  isNotTakingPresses?: boolean
  /** The inbox build the host runs, which Help names. A file from an older host has none, and Help then names none. */
  version?: string
  /** Whether the host's folder holds `NEXT_BUILD_MARK`, which adds "next" to the version. */
  isNextBuild?: boolean
  /** Why Codex does not run the inbox's hooks, while Codex's own list of hooks names a cause. Only Codex sets it. */
  hooksTrust?: HooksTrust
}

/** The fields that publish the agent's open dialog, or none while no dialog is open. */
export const publishedDialog = (
  dialog: Pick<Dialog, 'kind' | 'text' | 'command'> | null | undefined,
): Pick<EnvelopeSource, 'openDialog' | 'openDialogText' | 'openDialogCommand'> =>
  dialog
    ? {
        openDialog: dialog.kind,
        openDialogText: dialog.text,
        ...(dialog.command ? { openDialogCommand: dialog.command } : {}),
      }
    : {}

/**
 * The file a host publishes for the Herdr look. It has `projectFolder` only when that is an absolute path. `trimmed` is set when the host left out closed items the view does not
 * draw in place, to keep the file under `PUBLISH_LIMIT_BYTES`. `lastPress` is the session's `lastHerdrPress`.
 * `isFetchingPrs` is set only while a fetch runs, so a file without it, as from an older host, reads as not fetching.
 * `isReadFailed` is set only while the host could not read the saved inbox. `isSendHeld` is set only while Claude Code
 * holds the inbox's messages. `isNotTakingPresses` is set only while the host had stopped reading its press folder.
 * `isNextBuild` is set only on a next build. `recordsLookCopies` is set on every file a host that saves the opens and
 * copies a look ran as the press's result writes, and a file without it comes from an older host.
 */
export type HerdrEnvelope = Omit<
  EnvelopeSource,
  'isFetchingPrs' | 'isReadFailed' | 'isSendHeld' | 'isNotTakingPresses' | 'isNextBuild'
> & {
  format: typeof HERDR_FORMAT
  trimmed?: true
  isFetchingPrs?: true
  isReadFailed?: true
  isSendHeld?: true
  isNotTakingPresses?: true
  isNextBuild?: true
  recordsLookCopies?: true
  lastPress?: HerdrPressOutcome
  receipts?: ReturnType<typeof remoteReceipts>
  session: Session
}

/** Publishes shared presentation state, without command history, viewer leases, host fields or model answers. */
export function herdrEnvelope(source: EnvelopeSource, session: Session, isTrimmed = false): HerdrEnvelope {
  const shared = presentedSession(session)

  const { lastHerdrPress } = session
  const { projectFolder, isFetchingPrs, isReadFailed, isSendHeld, isNotTakingPresses, isNextBuild, ...rest } = source

  return {
    format: HERDR_FORMAT,
    ...rest,
    ...(projectFolder && isAbsolutePath(projectFolder) && { projectFolder }),
    ...(isTrimmed && { trimmed: true }),
    ...(isFetchingPrs && { isFetchingPrs: true }),
    ...(isReadFailed && { isReadFailed: true }),
    ...(isSendHeld && { isSendHeld: true }),
    ...(isNotTakingPresses && { isNotTakingPresses: true }),
    ...(isNextBuild && { isNextBuild: true }),
    recordsLookCopies: true,
    ...(lastHerdrPress && { lastPress: lastHerdrPress }),
    session: shared as Session,
  }
}
