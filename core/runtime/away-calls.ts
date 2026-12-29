import type { AwayCall, AwayNote, AwaySentence, CallKind, LastHere, Session } from '../../types'
import { awayCallDue, emptyAwayNote, isAwayCallRunning, isNoteWatched } from '../domain/away-note'
import { AWAY_SYSTEM, awayPrompt, checkedSentences, parseAwaySentences } from '../domain/away-sentences'
import { absenceOf, leftAtOf } from '../domain/presence'
import { heardCall } from './call-record'
import type { UpdateHost } from './session-host'
import { statusShownSince } from './remote-viewers'
import type { ViewerStore } from './remote-viewers'
import { readForStatus } from './status-records'

const AWAY_CALL: CallKind = { call: 'away', reads: 'absence' }

/** `s` with `change` made to what tells the person of the absence that began at `since`, wherever it is kept now. */
function withNoteChanged<S extends Session>(s: S, since: LastHere['at'], change: (note: AwayNote) => AwayNote): S {
  const { back, awayNote } = s.presence
  if (back?.at === since)
    return { ...s, presence: { ...s.presence, back: { ...back, note: change(back.note ?? emptyAwayNote(since)) } } }
  if (leftAtOf(s)?.at !== since) return s
  const note = awayNote?.since === since ? awayNote : emptyAwayNote(since)

  return { ...s, presence: { ...s.presence, awayNote: change(note) } }
}

/** `s` with the call that writes the sentences claimed at `now`, or `s` itself when none is due. */
export function claimedAwayCall<S extends Session>(s: S, now: number, viewerLooks: readonly number[] = []): S {
  const due = awayCallDue(s, now, viewerLooks)
  const absence = absenceOf(s, now)
  if (due === null || absence === null) return s
  const isOnReturn = due === 'return'
  const call: AwayCall = { askedAt: now, turn: s.presence.turnsStarted, isOnReturn, outcome: 'running' }

  return withNoteChanged(s, absence.at, note => ({ ...note, call }))
}

/**
 * The session with the answer of its running call: the sentences the saved work bears out, or the ones it had when the
 * call failed or none of the new ones pass. `readAt` is when the call read the saved work. While the person looks at the
 * note, the new ones are held, so nothing moves under them.
 */
function answered<S extends Session>(
  s: S,
  since: number,
  answer: AwaySentence[] | null,
  readAt: number,
  watched: { now: number; looks: readonly number[] },
): S {
  const o = s.ledger.overview
  const absence = absenceOf(s, watched.now)
  const isWatched = o !== null && absence?.at === since && isNoteWatched(o, absence, watched.looks)

  return withNoteChanged(s, since, note => {
    if (note.call === null) return note
    const passing = answer === null || o === null ? [] : checkedSentences(answer, o)
    const hasFailed = answer === null || (answer.length > 0 && passing.length === 0)
    if (hasFailed) return { ...note, call: { ...note.call, outcome: 'failed' } }

    const written = { sentences: passing, coversTo: readAt }
    const call: AwayCall = { ...note.call, outcome: 'answered' }

    return isWatched ? { ...note, call, held: written } : { ...note, call, answer: written, held: null }
  })
}

type AwayStore<S extends Session> = Pick<UpdateHost<S>, 'now' | 'read'> & { viewers?: Pick<ViewerStore, 'read'> }

type AwayHost<S extends Session> = AwayStore<S> & Pick<UpdateHost<S>, 'update' | 'ask' | 'inOrder'>

const viewerLooks = async <S extends Session>({ viewers }: AwayStore<S>, now: number): Promise<number[]> =>
  statusShownSince((await viewers?.read()) ?? {}, now)

/** Runs the claimed call once the session's earlier Status calls have finished, and saves its answer. */
function writeSentences<S extends Session>(host: AwayHost<S>): Promise<void> {
  return host.inOrder(async () => {
    const { s, at } = await readForStatus(host)
    const absence = absenceOf(s, at)
    const o = s.ledger.overview
    if (o === null || absence === null || !isAwayCallRunning(absence.note, at)) return
    const heard = await heardCall(host.ask, awayPrompt(o, absence, at), AWAY_SYSTEM, AWAY_CALL, () => host.now())
    const answer = heard.text === null ? null : parseAwaySentences(heard.text)
    const now = await host.now()
    const looks = await viewerLooks(host, now)
    await host.update(x => answered(x, absence.at, answer, at, { now, looks }))
  })
}

/** When a call is due at `now`, the looks it is due for. Null when none is. */
async function dueNow<S extends Session>(host: AwayStore<S>): Promise<{ now: number; looks: number[] } | null> {
  const [s, now] = await Promise.all([host.read(), host.now()])
  const absence = absenceOf(s, now)
  if (absence === null || absence.read !== null) return null
  const looks = await viewerLooks(host, now)

  return awayCallDue(s, now, looks) === null ? null : { now, looks }
}

/** Whether a call that writes the sentences is due, for a host that runs it in another process. */
export const isAwayCallDue = async <S extends Session>(host: AwayStore<S>): Promise<boolean> =>
  (await dueNow(host)) !== null

/**
 * Writes the sentences for a person who is away or just came back, when a call is due. A host runs it after each save
 * and once a minute, since time alone can make a call due. Never run it inside the host's own `inOrder`.
 */
export async function tellAway<S extends Session>(host: AwayHost<S>): Promise<void> {
  const due = await dueNow(host)
  if (due === null) return
  let isClaimed = false
  await host.update(x => {
    const claimed = claimedAwayCall(x, due.now, due.looks)
    isClaimed = claimed !== x

    return claimed
  })
  if (isClaimed) await writeSentences(host)
}
