import type { Closed, Item, Session } from '../../types'
import type { ClientId } from './client-features'
import { answersInFlight, ledgerTold } from './closed-answers'
import { shortText } from './earlier-answers'
import type { AnswerDoc } from './earlier-answers'
import { OVERTAKEN_OUTCOMES } from './ledger-close'
import { isReplyAction } from './presses'

/**
 * The question history: one file per session in a folder every host shares, written only by that session's host. It
 * holds the answers the person gave, which `core/domain/earlier-answers.ts` searches when an agent records a question.
 */
const HISTORY_VERSION = 1

/**
 * A question the person answered. `isAfterReply` marks an update close that followed a reply they typed. `rec` is the
 * option the agent recommended as it closed, or null for none. Absent in an answer an earlier build saved.
 */
type HistoryQuestion = {
  id: string
  ask: string
  options: string[]
  askedAt: number | null
  answer: string
  answeredAt: number
  how: 'answered' | 'update'
  isAfterReply: boolean
  rec?: string | null
}

/** An answer in the history that no longer stands. `changedAt` is when the history first saw that. */
type ChangedAnswer = HistoryQuestion & {
  changedAt: number
  /** Whether the question opened again, or closed with another answer. */
  change: 'reopened' | 'replaced'
}

/** `created` is when the host first wrote the file, so the oldest file's tells when the history began. */
export type HistoryFile = {
  version: typeof HISTORY_VERSION
  host: string
  session: string
  repo: string | null
  created: number
  savedAt: number
  questions: HistoryQuestion[]
  /**
   * The answers that no longer stand, oldest change first. They are apart from `questions`, whose every answer an agent
   * can get as the person's. Absent when none changed, and in a file an earlier build saved.
   */
  changed?: ChangedAnswer[]
}

const DAY_MS = 24 * 60 * 60_000
/** How long an answer stays in the history. */
export const HISTORY_KEEP_MS = 180 * DAY_MS
/** How long after the history began the `record` answer starts to list earlier answers. */
export const RECORD_LIST_AFTER_MS = 21 * DAY_MS

/** An update close that is not an answer: the forms the ledger prompt gives a close of work done or overtaken. */
const NOT_AN_ANSWER = new RegExp(`^(?:done:|fix sent for |(?:closed by \\w+: )?(?:${OVERTAKEN_OUTCOMES}))`, 'i')

export function historyFileName(host: ClientId, session: string): string {
  return `${host}-${session.replace(/[^\w.-]/g, '_')}.json`
}

/** Whether a close is an answer the person gave, as the history keeps it. */
function isAnswer(c: Closed): c is Closed & { how: 'answered' | 'update' } {
  if (c.kind !== 'question') return false
  if (c.how === 'answered') return true

  return c.how === 'update' && !NOT_AN_ANSWER.test(c.outcome.trim())
}

const keyOf = (q: { id: string; askedAt: number | null }) => `${q.id}@${q.askedAt ?? ''}`

const sameAnswer = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The words the `record` answer asks for when the agent closes a question an earlier answer settles. */
const ANSWERED_BEFORE = /^answered before:\s*/i

/** An outcome that repeats an earlier answer, without ANSWERED_BEFORE, the quotes around it and its last period. */
const bareAnswer = (text: string) =>
  shortText(
    text
      .trim()
      .replace(ANSWERED_BEFORE, '')
      .replace(/^["“](.*?)["”]?\.?$/s, '$1')
      .replace(/\.$/, ''),
  )

/**
 * Whether `c` closed with an answer from before its question was asked. It says so, or the agent closed the question in
 * the inbox turn it was asked in. Every message the person sends starts a turn, so within one they can answer only in
 * the agent's dialog, whose answers `dialogQuestions` keeps.
 */
export function mayReuseEarlier(c: Closed, s: Pick<Session, 'ledger' | 'dialogQuestions'>): boolean {
  if (!isAnswer(c)) return false
  if (ANSWERED_BEFORE.test(c.outcome.trim())) return true
  const { turn } = s.ledger
  const isAnsweredInDialog = s.dialogQuestions.some(
    q => q.turn === turn && q.answer !== undefined && sameAnswer(bareAnswer(q.answer), bareAnswer(c.outcome)),
  )

  return c.closedBy === 'agent' && c.item?.turn === turn && !isAnsweredInDialog
}

type Answer = Pick<HistoryQuestion, 'answer' | 'answeredAt'>

/**
 * What the person answered to `c` and when: the earlier answer it reuses, with that answer's date, or its own outcome.
 * `saved` is what an earlier save wrote for `c`, which keeps the date in later turns. Null for a close that says it
 * reuses an answer when none of `earlier` is that answer, since the date is then unknown.
 */
function answerOf(
  c: Closed,
  isReuse: boolean,
  saved: HistoryQuestion | undefined,
  earlier: readonly Answer[],
): Answer | null {
  const isRepeat = (a: Answer) => a.answeredAt < c.at && sameAnswer(bareAnswer(a.answer), bareAnswer(c.outcome))
  const reused = saved && isRepeat(saved) ? saved : isReuse ? earlier.find(isRepeat) : undefined
  if (reused) return { answer: reused.answer, answeredAt: reused.answeredAt }

  return ANSWERED_BEFORE.test(c.outcome.trim()) ? null : { answer: c.outcome, answeredAt: c.at }
}

const isSameGiven = (a: Answer, b: Answer) => a.answeredAt === b.answeredAt && sameAnswer(a.answer, b.answer)

/**
 * The answers of `previous` that `questions`, the answers that stand now, no longer has, with those that changed before.
 * One that stands again leaves, as when the person opens the question again and gives the same answer.
 */
function changedAnswers(
  previous: HistoryFile | null,
  questions: readonly HistoryQuestion[],
  isOpen: (q: HistoryQuestion) => boolean,
  now: number,
): ChangedAnswer[] {
  const standing = new Map(questions.map(q => [keyOf(q), q]))
  const isChanged = (q: HistoryQuestion) => {
    const stands = standing.get(keyOf(q))
    return stands === undefined || !sameAnswer(stands.answer, q.answer)
  }
  const earlier = previous?.changed ?? []
  const isNew = (q: HistoryQuestion) => !earlier.some(c => keyOf(c) === keyOf(q) && isSameGiven(c, q))
  const added = (previous?.questions ?? []).filter(isNew).map((q): ChangedAnswer => ({
    ...q,
    changedAt: now,
    change: isOpen(q) ? 'reopened' : 'replaced',
  }))

  return [...earlier, ...added].filter(q => isChanged(q) && now - q.answeredAt <= HISTORY_KEEP_MS)
}

/**
 * `previous` with the session's answered questions merged in. An answer whose question is open again leaves, and so
 * does one older than `HISTORY_KEEP_MS`. An answer whose message is unsent or still sending stays out, and leaves when
 * an earlier save wrote it, since Undo can still take it back and another session's `record` answer would quote it.
 * An answer the agent reused from before keeps the date the person gave it. `listedFor` gives the earlier answers the
 * `record` answer lists for a question.
 */
export function questionHistory(
  previous: HistoryFile | null,
  s: Session,
  place: { host: ClientId; session: string; repo: string | null },
  now: number,
  listedFor: (item: Item) => readonly AnswerDoc[] = () => [],
): HistoryFile {
  const inFlight = answersInFlight(s.ledger.closed, s)
  const saved = new Map((previous?.questions ?? []).map(q => [keyOf(q), q]))
  const answerTo = (c: Closed) => {
    const { item } = c
    const isReuse = mayReuseEarlier(c, s)
    const found = item && isReuse ? listedFor(item) : []
    const known = found.map(e => ({ answer: e.answer, answeredAt: e.at }))

    return answerOf(c, isReuse, saved.get(keyOf({ id: c.id, askedAt: item?.at ?? null })), known)
  }
  const answered = ledgerTold(s.ledger, s.lastActions)
    .closed.filter(isAnswer)
    .filter(c => !inFlight.has(c.id))
    .flatMap((c): HistoryQuestion[] => {
      const given = answerTo(c)
      if (!given) return []

      return [
        {
          id: c.id,
          ask: c.ask,
          options: c.item?.options ?? [],
          askedAt: c.item?.at ?? null,
          ...given,
          how: c.how,
          isAfterReply: c.how === 'update' && isReplyAction(s.lastActions[c.id]?.action),
          rec: c.item?.rec ?? null,
        },
      ]
    })
  const open = new Set(s.ledger.items.map(i => keyOf({ id: i.id, askedAt: i.at })))
  const byKey = new Map(saved)
  for (const c of s.ledger.closed)
    if (inFlight.has(c.id)) byKey.delete(keyOf({ id: c.id, askedAt: c.item?.at ?? null }))
  for (const q of answered) byKey.set(keyOf(q), q)
  const questions = [...byKey.values()]
    .filter(q => !open.has(keyOf(q)) && now - q.answeredAt <= HISTORY_KEEP_MS)
    .sort((a, b) => a.answeredAt - b.answeredAt)
  const changed = changedAnswers(previous, questions, q => open.has(keyOf(q)), now)

  return {
    version: HISTORY_VERSION,
    host: place.host,
    session: place.session,
    repo: place.repo ?? previous?.repo ?? null,
    created: previous?.created ?? now,
    savedAt: now,
    questions,
    ...(changed.length > 0 ? { changed } : {}),
  }
}

/** Whether the session's answers differ from what its history file holds, so the file needs writing. */
export function isHistoryChanged(previous: HistoryFile | null, next: HistoryFile): boolean {
  if (!previous) return next.questions.length > 0
  const said = (f: HistoryFile) => JSON.stringify([f.repo, f.questions, f.changed ?? []])

  return said(previous) !== said(next)
}

/** A history file as this build reads it, or null when it is not one. */
export function upgradeHistoryFile(raw: unknown): HistoryFile | null {
  if (!raw || typeof raw !== 'object') return null
  const f = raw as Partial<HistoryFile>
  const knownFile =
    f.version === HISTORY_VERSION &&
    typeof f.session === 'string' &&
    typeof f.host === 'string' &&
    Number.isFinite(f.created)
  if (!knownFile || !Array.isArray(f.questions)) return null
  const readable = f.questions.every(
    q =>
      typeof q?.id === 'string' &&
      typeof q.ask === 'string' &&
      typeof q.answer === 'string' &&
      Number.isFinite(q.answeredAt),
  )
  if (!readable) return null

  return f as HistoryFile
}

/**
 * Every answer the files hold from the last `HISTORY_KEEP_MS`, as the search ranks them. A file keeps an older answer
 * until its session writes it again, and no host deletes a file.
 */
export function historyDocs(files: readonly HistoryFile[], now: number): AnswerDoc[] {
  return files.flatMap(f =>
    f.questions
      .filter(q => now - q.answeredAt <= HISTORY_KEEP_MS)
      .map(q => ({
        key: answerKey(f.host, f.session, q.id),
        ask: q.ask,
        answer: q.answer,
        at: q.answeredAt,
        repo: f.repo,
      })),
  )
}

export function answerKey(host: string, session: string, id: string): string {
  return `${host}:${session}:${id}`
}

/** When the history began: the oldest file's `created`, or `now` when there is none. */
export function historyStart(files: readonly Pick<HistoryFile, 'created'>[], now: number): number {
  return files.reduce((start, f) => Math.min(start, f.created), now)
}

/** The inbox's state folder: `$XDG_STATE_HOME/inbox`, else `~/.local/state/inbox`. Null with neither. */
export function inboxStateFolder(env: Readonly<Record<string, string | undefined>>): string | null {
  const state = env.XDG_STATE_HOME?.trim() || (env.HOME?.trim() ? `${env.HOME.trim()}/.local/state` : '')

  return state ? `${state.replace(/\/+$/, '')}/inbox` : null
}

/** The history folder: `$XDG_STATE_HOME/inbox/questions`, else `~/.local/state/inbox/questions`. Null with neither. */
export function historyFolder(env: Readonly<Record<string, string | undefined>>): string | null {
  const inbox = inboxStateFolder(env)

  return inbox ? `${inbox}/questions` : null
}
