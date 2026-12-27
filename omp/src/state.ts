import { readFile, stat, unlink } from 'node:fs/promises'

import { emptySession, missingAsNull, upgradeSession } from '../../core/view/session-files'
import { atomicWritePrivateFile } from '../../node-host/atomic-write'
import { sessionsToPrune, statePath } from '../../node-host/session-files'
import { pruned } from '../../core/runtime/session-presses'
import { followCommandRows, movedLegacyCommands } from '../../core/runtime/command-store'
import { isCommandLogChanging, ompCommandStore, withCommandLog } from './command-log'
import { commandsPath, removeCommands } from '../../node-host/command-log'
import { herdrLog } from '../../node-host/herdr-log'
import { memoryViewerStores } from '../../core/runtime/remote-viewers'
import type { AnswerDoc } from '../../core/domain/earlier-answers'
import { historyStep, recordMatches } from '../../core/runtime/history-store'
import type { HistoryPlace } from '../../core/runtime/history-store'
import type { Session } from '../../types'
import type { SavedSession } from '../../core/view/session-files'
import { orderedKeys } from '../../core/runtime/session-host'
import { checkVersion, SESSION_VERSION } from '../../core/domain/session-version'
import { typedWords } from '../../core/view/typed-words'
import { freshUi } from '../../core/view/ui-controller-types'
import type { UiState } from '../../core/view/ui-controller-types'
import { OMP_LOOK } from './panel'

export type OmpState = Session & {
  version: typeof SESSION_VERSION
  sessionId: string
  /** The panel's state from the shared controller, which a later panel starts from: its drafts, cursors and folds. */
  ui: UiState | null
}

export function emptyState(sessionId: string): OmpState {
  return { version: SESSION_VERSION, sessionId, ...emptySession(), ui: null }
}

export { statePath }

type Saved = SavedSession & Partial<Pick<OmpState, 'version' | 'sessionId'>> & { ui?: Partial<UiState> | null }

/** State saved by an earlier build, with any field it lacks filled in. A build before the shared controller saved no `ui`. */
function upgraded(saved: Saved, sessionId: string): OmpState {
  checkVersion(saved)
  const ui = saved.ui ? { ...freshUi(OMP_LOOK), ...saved.ui, config: OMP_LOOK } : null

  return { version: SESSION_VERSION, sessionId, ...upgradeSession(saved), ui }
}

/** `s` with its panel's state without the replies the session shows arrived. */
function withTypedSettled(s: OmpState): OmpState {
  if (s.ui === null || Object.keys(s.ui.sentReplies).length === 0) return s
  const typed = typedWords(s.ui, s.lastActions)
  const sentReplies = Object.fromEntries(Object.entries(s.ui.sentReplies).filter(([row]) => typed?.sent[row]))

  return { ...s, ui: { ...s.ui, drafts: typed?.drafts ?? {}, sentReplies } }
}

async function readSaved(dir: string, sessionId: string): Promise<{ state: OmpState; isSaved: boolean }> {
  const saved = await readFile(statePath(dir, sessionId), 'utf8').catch(missingAsNull)

  return saved === null
    ? { state: emptyState(sessionId), isSaved: false }
    : { state: upgraded(JSON.parse(saved), sessionId), isSaved: true }
}

/** A session's saved state. A missing file is a new session; a file that cannot be read or converted throws. */
export async function readState(dir: string, sessionId: string): Promise<OmpState> {
  return (await readSaved(dir, sessionId)).state
}

/** The viewer leases of the Herdr looks that show a session, kept in this process and out of its saved state. */
export const viewerLeases = memoryViewerStores()

const updates = orderedKeys()
const results = orderedKeys()
const exclusiveRuns = orderedKeys()

export function statusCallsInOrder<T>(dir: string, sessionId: string, fn: () => Promise<T>): Promise<T> {
  return results.run(statePath(dir, sessionId), fn)
}

let questionHistory: HistoryPlace | null = null

/**
 * Turns on the question history for this process's saves: each save then searches it for the questions it adds and
 * records the questions it closes. Only the entry points turn it on, so a test never reaches the person's history.
 */
export function useQuestionHistory(place: HistoryPlace | null): void {
  questionHistory = place
}

/** The earlier answers the `record` answer lists for a call, from this process's question history. */
export function recordMatchesNow(input: Record<string, unknown>, now: number): Promise<AnswerDoc[]> {
  return recordMatches(questionHistory, input, now)
}

/** Changes a session in turn with every other change to it in this process. Every save prunes it with `pruned`. */
export async function updateState(
  dir: string,
  sessionId: string,
  change: (s: OmpState) => OmpState | Promise<OmpState>,
  now: () => number = Date.now,
): Promise<OmpState> {
  const path = statePath(dir, sessionId)

  return updates.run(path, async () => {
    const { state: current, isSaved } = await readSaved(dir, sessionId)
    const { session: changed, record } = await historyStep(
      questionHistory,
      sessionId,
      current,
      await change(current),
      Date.now(),
    )
    if (isSaved && changed === current) return current
    const commands = ompCommandStore(dir, sessionId, now)
    const log = herdrLog(dir)
    const next = await movedLegacyCommands(
      commands,
      withTypedSettled(pruned(changed, now(), viewerLeases.peek(sessionId))),
      log,
    )
    await atomicWritePrivateFile(path, JSON.stringify(next))
    await record?.(changed)
    await followCommandRows(commands, commandsPath(dir, sessionId), next, log)

    return next
  })
}

/** A resumed session may still be waiting for its previous owner to release a deferred update. */
export async function exclusiveRun<T>(
  dir: string,
  sessionId: string,
  fn: () => Promise<T>,
  busy: 'skip' | 'wait' = 'skip',
) {
  const path = statePath(dir, sessionId)
  if (busy === 'skip' && exclusiveRuns.isHeld(path)) return { acquired: false as const }
  const value = await exclusiveRuns.run(path, fn)
  return { acquired: true as const, value }
}

/**
 * Deletes the oldest saved sessions beyond the newest `KEPT_SESSIONS`, ranked by when the file was last saved.
 * Only readable files of a version this build supports count and can go, and the `keep` session never does. A session
 * stays while its state, Status, or command log is changing in this process, when an update is waiting or
 * running, or when its file was saved again since the ranking. The prune holds the session's per-reply update, its
 * turn among the state's changes and its command log's lock while it deletes the two files, in the order `updateState`
 * and `exclusiveRun` take them.
 */
export async function pruneSessions(dir: string, keep: string): Promise<void> {
  for (const { sessionId, path, mtimeMs } of await sessionsToPrune(dir, keep, upgraded)) {
    const isBusy =
      updates.isHeld(path) || exclusiveRuns.isHeld(path) || results.isHeld(path) || isCommandLogChanging(dir, sessionId)
    if (isBusy) continue
    try {
      await exclusiveRuns.run(path, () =>
        results.run(path, () =>
          updates.run(path, () =>
            withCommandLog(dir, sessionId, async () => {
              if ((await stat(path)).mtimeMs !== mtimeMs) return
              await unlink(path)
              await removeCommands(dir, sessionId)
            }),
          ),
        ),
      )
    } catch {
      continue
    }
  }
}
