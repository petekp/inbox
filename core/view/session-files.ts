import { EMPTY, KEPT_SESSIONS, upgradeLedger } from '../domain/ledger'
import { TOLD_NOTHING } from '../domain/inbox-text'
import { upgradeLastActions } from '../domain/last-actions'
import { upgradeHostTasks } from '../domain/host-tasks'
import { withCheckKeys } from './saved-check-keys'
import { withOtherPrsApart } from './saved-other-prs'
import { savedPresence } from './saved-presence'
import { withApiError } from '../domain/stops'
import type {
  ApiError,
  CallAnswer,
  CallKind,
  Ledger,
  PrView,
  PrViews,
  Session,
  Stop,
  Told,
  ToolFields,
  TurnDialogQuestion,
} from '../../types'

const NO_PRS: PrViews = { views: {}, branchRef: null, isFetching: false }

const NO_FAILURE = { lastFailure: null, recoveredAt: null }
export const NO_CALL_FAILURES: Session['callFailures'] = { ledger: NO_FAILURE, status: NO_FAILURE }
const NO_ANSWERS: Session['lastAnswers'] = { ledger: null, status: null }

export const NO_TURN: Session['turn'] = { person: null, trigger: null, activity: [], press: null }

export function emptySession(): Session {
  return {
    ledger: EMPTY,
    turn: NO_TURN,
    told: TOLD_NOTHING,
    presence: {
      turnsStarted: 0,
      turnsApplied: 0,
      ledgerState: 'current',
      hasDroppedReply: false,
      failedAttempts: 0,
      isConversationUnreadable: false,
      isUpdating: false,
      isTurnRunning: false,
      turnStartedAt: null,
      lastReplyAt: null,
      lastTypedMessageAt: null,
    },
    place: null,
    pending: [],
    sent: [],
    lastActions: {},
    remoteCommandFloor: 0,
    commandWrite: null,
    typed: null,
    heldRows: [],
    collapsed: {},
    shownSince: null,
    prViews: NO_PRS,
    stop: null,
    overviewFailure: null,
    callFailures: NO_CALL_FAILURES,
    lastAnswers: NO_ANSWERS,
    lastOverviewCallAt: null,
    overviewTurn: 0,
    hostTasks: [],
    dialogQuestions: [],
    toolFields: null,
  }
}

const SESSION_ID = /^[\w-]{1,100}$/
const SESSION_FILE = /^[\w-]{1,100}\.json$/

/** The name of a session's saved file. Throws for an id that is not safe in a file name. */
export function sessionFile(sessionId: string): string {
  if (!SESSION_ID.test(sessionId)) throw new Error(`Not a session id: ${sessionId}`)

  return `${sessionId}.json`
}

export const isSessionFile = (name: string): boolean => SESSION_FILE.test(name)

/** For a read's `catch`: a file that is not there reads as null, and any other failure throws. */
export function missingAsNull(err: unknown): null {
  if ((err as { code?: unknown }).code === 'ENOENT') return null
  throw err
}

/**
 * The saved sessions that may be deleted: the oldest beyond the newest `KEPT_SESSIONS`, ranked by when the file
 * was last saved, never the `keep` session. `files` are the session files, with their save times.
 */
export function staleSessionFiles<F extends { name: string; mtimeMs: number }>(files: F[], keep: string): F[] {
  const ranked = [...files].sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name))

  return ranked.filter(f => f.name !== `${keep}.json`).slice(0, Math.max(0, ranked.length - KEPT_SESSIONS))
}

/** A session's shared fields as any earlier build saved them, each possibly missing. */
export type SavedSession = Partial<
  Omit<Session, 'turn' | 'told' | 'presence' | 'sent' | 'prViews' | 'dialogQuestions' | 'stop'>
> & {
  turn?: Partial<Session['turn']>
  /** Stops saved before `apiError` have none. */
  stop?: (Omit<Stop, 'apiError'> & { apiError?: ApiError | null }) | null
  /** Codex saved its dialog questions with no descriptions. */
  dialogQuestions?: (Omit<TurnDialogQuestion, 'descriptions'> & Partial<Pick<TurnDialogQuestion, 'descriptions'>>)[]
  told?: Partial<Told>
  presence?: Partial<Session['presence']>
  sent?: (Pick<Session['sent'][number], 'text' | 'press' | 'at'> & Partial<Session['sent'][number]>)[]
  prViews?: Partial<PrViews>
  /** Answers saved before `startedAt` have none. */
  lastAnswers?: Partial<Record<CallKind['call'], SavedAnswer | null>>
}

/**
 * A saved session's `toolFields`: `saved` when it holds a list of field names for each inbox tool, and null otherwise.
 * One saved before `set_milestones` has none for it.
 */
function savedToolFields(saved: unknown): ToolFields | null {
  const isNames = (v: unknown) => Array.isArray(v) && v.every(f => typeof f === 'string')
  const fields = saved as Partial<ToolFields> | null | undefined

  const hasMilestoneNames = fields?.set_milestones === undefined || isNames(fields.set_milestones)

  return fields && isNames(fields.record) && isNames(fields.close) && isNames(fields.order_prs) && hasMilestoneNames
    ? (fields as ToolFields)
    : null
}

/**
 * A saved session's shared fields in the current shape. A sent record saved before the
 * row and delivery fields existed changes no row when its message arrives.
 */
export function upgradeSession(saved: SavedSession): Session {
  const views = saved.prViews?.views ?? {}

  const session = withCheckKeys(sessionFields(saved, views), views)
  const isSavedWithOtherPrs = (saved.ledger as Partial<Ledger> | undefined)?.otherPrs !== undefined

  return isSavedWithOtherPrs ? session : withOtherPrsApart(session)
}

/**
 * Saved session `saved` as its host holds it, to hash a row's version from and never to draw: what a version reads,
 * `ledger`, `stop`, `presence`, `lastActions` and `prViews`, stays as saved, with only missing fields filled, and the
 * rest is `upgraded`. A host checks a press against its own session, and an older host never made this build's
 * conversions. So its `stop` may lack `apiError`, as an earlier build saved it.
 */
export function asSaved(saved: SavedSession, upgraded: Session): Session {
  const base = emptySession()

  return {
    ...upgraded,
    ledger: { ...base.ledger, ...saved.ledger, items: saved.ledger?.items ?? [] },
    stop: (saved.stop ?? null) as Session['stop'],
    presence: { ...base.presence, ...saved.presence },
    lastActions: saved.lastActions ?? {},
    prViews: { ...NO_PRS, ...saved.prViews },
  }
}

function sessionFields(saved: SavedSession, views: Record<string, PrView>): Session {
  const base = emptySession()

  return {
    ledger: saved.ledger
      ? { ...base.ledger, ...upgradeLedger({ ...saved.ledger, items: saved.ledger.items ?? [] }) }
      : base.ledger,
    turn: { ...base.turn, ...saved.turn },
    told: { ...base.told, ...saved.told },
    presence: { ...base.presence, ...savedPresence(saved.presence) },
    place: saved.place ?? null,
    pending: (saved.pending ?? []).map(p => ({ ...p, ex: { ...p.ex, tasks: p.ex.tasks ?? [] } })),
    sent: (saved.sent ?? []).map(x => ({
      ...x,
      row: x.row ?? null,
      queuedId: x.queuedId ?? null,
      pressedAt: x.pressedAt ?? null,
      deliveryId: x.deliveryId ?? null,
      phase: x.phase ?? 'accepted',
    })),
    lastActions: upgradeLastActions(saved.lastActions ?? {}),
    ...(saved.remoteCommands && { remoteCommands: saved.remoteCommands }),
    remoteCommandFloor: saved.remoteCommandFloor ?? 0,
    commandWrite: saved.commandWrite ?? null,
    ...(saved.lastHerdrPress && { lastHerdrPress: saved.lastHerdrPress }),
    typed: saved.typed ?? null,
    heldRows: saved.heldRows ?? [],
    collapsed: saved.collapsed ?? {},
    shownSince: saved.shownSince ?? null,
    prViews: {
      ...NO_PRS,
      ...saved.prViews,
      // Views saved before `isYours` and `wasSeenOpen`, and threads saved before their times and `isLinesChanged` existed.
      views: Object.fromEntries(
        Object.entries(views).map(([ref, pr]) => [
          ref,
          {
            ...pr,
            isYours: pr.isYours ?? null,
            wasSeenOpen: pr.wasSeenOpen ?? pr.state === 'OPEN',
            threads: pr.threads.map(t => ({
              ...t,
              isLinesChanged: t.isLinesChanged ?? false,
              at: t.at ?? null,
              reply: t.reply && { ...t.reply, at: t.reply.at ?? null },
            })),
          },
        ]),
      ),
      isFetching: false,
    },
    stop: saved.stop ? withApiError(saved.stop) : null,
    overviewFailure: saved.overviewFailure ?? null,
    callFailures: { ...NO_CALL_FAILURES, ...saved.callFailures },
    lastAnswers: {
      ledger: savedAnswer(saved.lastAnswers?.ledger),
      status: savedAnswer(saved.lastAnswers?.status),
    },
    lastOverviewCallAt: saved.lastOverviewCallAt ?? null,
    overviewTurn: saved.overviewTurn ?? 0,
    hostTasks: upgradeHostTasks(saved.hostTasks),
    dialogQuestions: (saved.dialogQuestions ?? []).map(q => ({ ...q, descriptions: q.descriptions ?? {} })),
    toolFields: savedToolFields(saved.toolFields),
  }
}

type SavedAnswer = Omit<CallAnswer, 'startedAt'> & { startedAt?: number | null }

function savedAnswer(saved: SavedAnswer | null | undefined): CallAnswer | null {
  return saved ? { ...saved, startedAt: saved.startedAt ?? null } : null
}
