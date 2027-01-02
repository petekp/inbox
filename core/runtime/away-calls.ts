import type {
  AwayAnswer,
  AwayCall,
  AwayNote,
  AwaySentence,
  AwayWorkRead,
  CallKind,
  LastHere,
  Session,
} from '../../types'
import { awayCallDue, emptyAwayNote, isAwayCallRunning, isNoteWatched } from '../domain/away-note'
import {
  answerTaken,
  AWAY_SYSTEM,
  awayPrompt,
  awayWorkRead,
  checkedSentences,
  parseAwaySentences,
} from '../domain/away-sentences'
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

/** What tells the person of the absence that began at `since`, wherever it is kept now. */
function noteAbout({ presence }: Session, since: LastHere['at']): AwayNote | null {
  const note = presence.back?.at === since ? presence.back.note : presence.awayNote

  return note?.since === since ? note : null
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

type Watched = { now: number; looks: readonly number[] }

/**
 * `s` with `call` as the newest one about the absence that began at `since`, and what it wrote. While the person looks
 * at the note, that is held, so nothing moves under them.
 */
function withCallMade<S extends Session>(
  s: S,
  since: number,
  call: AwayCall,
  written: AwayAnswer | null,
  watched: Watched,
): S {
  const o = s.ledger.overview
  const absence = absenceOf(s, watched.now)
  const isWatched = o !== null && absence?.at === since && isNoteWatched(o, absence, watched.looks)

  return withNoteChanged(s, since, note => {
    if (written === null) return { ...note, call }

    return isWatched ? { ...note, call, held: written } : { ...note, call, answer: written, held: null }
  })
}

/**
 * The session with the answer of its running call: the sentences the saved work bears out, or the ones it had when the
 * call failed or none of the new ones pass. `readAt` is when the call read the saved work, and `read` that work, for a
 * host whose windows share the answer.
 */
function answered<S extends Session>(
  s: S,
  since: number,
  answer: AwaySentence[] | null,
  readAt: number,
  watched: Watched,
  read: AwayWorkRead[] | null,
): S {
  const o = s.ledger.overview
  const note = noteAbout(s, since)
  const call = note?.call ?? null
  if (note === null || call === null) return s
  const passing = answer === null || o === null ? [] : checkedSentences(answer, o, note.pieces)
  const hasFailed = answer === null || (answer.length > 0 && passing.length === 0)
  const endedAt = watched.now
  if (hasFailed) return withCallMade(s, since, { ...call, outcome: 'failed', endedAt }, null, watched)

  const isPartial = passing.length < answer.length
  const written = {
    sentences: passing,
    coversTo: readAt,
    ...(isPartial ? { isPartial } : {}),
    ...(read === null ? {} : { read }),
  }

  return withCallMade(s, since, { ...call, outcome: 'answered', endedAt }, written, watched)
}

/** A call about one absence, and what it wrote. */
export type SharedAwayCall = { since: number; call: AwayCall; written: AwayAnswer | null }

/**
 * The session's newest call, for a host where each window that has the session open keeps its own copy of it. Without
 * it, each window would make the call.
 */
export type SharedAwayCalls = {
  read(): Promise<SharedAwayCall | null>
  /** Claims a call for this window. False when another window made one about the same absence that `known` came before. */
  claim(claimed: SharedAwayCall, known: AwayCall | null): Promise<boolean>
  /** Saves what this window's call wrote. */
  write(made: SharedAwayCall): Promise<void>
}

/** Whether `shared` is a newer call than `known`, or the same one with its outcome. */
export function isCallNews(shared: AwayCall, known: AwayCall | null): boolean {
  if (known === null || shared.askedAt > known.askedAt) return true

  return shared.askedAt === known.askedAt && shared.outcome !== 'running' && known.outcome === 'running'
}

type AwayStore<S extends Session> = Pick<UpdateHost<S>, 'now' | 'read'> & { viewers?: Pick<ViewerStore, 'read'> }

type AwayHost<S extends Session> = AwayStore<S> &
  Pick<UpdateHost<S>, 'update' | 'ask' | 'inOrder'> & { shared?: SharedAwayCalls }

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
    const read = host.shared ? awayWorkRead(o, absence) : null
    const saved = await host.update(x => answered(x, absence.at, answer, at, { now, looks }, read))
    const note = noteAbout(saved, absence.at)
    const written = note?.held ?? note?.answer ?? null
    if (note?.call) await host.shared?.write({ since: absence.at, call: note.call, written })
  })
}

/** Whether the call `claimed` holds is this window's to make. `before` is the session without it. */
async function isClaimedForAll<S extends Session>(host: AwayHost<S>, before: S, claimed: S, now: number) {
  const since = absenceOf(claimed, now)?.at
  if (host.shared === undefined || since === undefined) return true
  const call = noteAbout(claimed, since)?.call
  if (!call) return false

  return host.shared.claim({ since, call, written: null }, noteAbout(before, since)?.call ?? null)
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
 * Takes over the newer call another window made about the same absence, with what it wrote, unless this window holds an
 * answer that covers as much, as when that call failed and its window shared the answer it had. One that did not read
 * all of this window's work does not count as the call for a return here, so that this window makes its own. Once the
 * return has had its call here, later ones are shared each hour, as the calls before the return are.
 */
async function takeShared<S extends Session>(host: AwayHost<S>, shared: SharedAwayCalls): Promise<void> {
  const [s, now] = await Promise.all([host.read(), host.now()])
  const absence = absenceOf(s, now)
  if (absence === null || absence.read !== null) return
  const isWaiting = absence.note?.call?.outcome === 'running'
  if (!isWaiting && (await dueNow(host)) === null) return
  const theirs = await shared.read()
  const isNews = theirs?.since === absence.at && isCallNews(theirs.call, absence.note?.call ?? null)
  if (theirs === null || !isNews) return
  const looks = await viewerLooks(host, now)
  await host.update(x => {
    const o = x.ledger.overview
    const own = noteAbout(x, absence.at)
    const held = own?.held ?? own?.answer ?? null
    const isHeldAlready = theirs.written !== null && held !== null && held.coversTo >= theirs.written.coversTo
    const taken = theirs.written && o ? answerTaken(theirs.written, held, o, absence) : theirs.written
    const answer = isHeldAlready ? held : taken
    const isWorkMissed = answer?.missesFrom !== undefined
    const isOwnMade = own?.call?.isOnReturn === true
    const call = isWorkMissed ? { ...theirs.call, isOnReturn: isOwnMade } : theirs.call

    return withCallMade(x, absence.at, call, isHeldAlready ? null : taken, { now, looks })
  })
}

/**
 * Writes the sentences for a person who is away or just came back, when a call is due. A host runs it after each save
 * and once a minute, since time alone can make a call due. Never run it inside the host's own `inOrder`.
 */
export async function tellAway<S extends Session>(host: AwayHost<S>): Promise<void> {
  if (host.shared) await takeShared(host, host.shared)
  const due = await dueNow(host)
  if (due === null) return
  let isClaimed = false
  await host.update(async x => {
    const claimed = claimedAwayCall(x, due.now, due.looks)
    isClaimed = claimed !== x && (await isClaimedForAll(host, x, claimed, due.now))

    return isClaimed ? claimed : x
  })
  if (isClaimed) await writeSentences(host)
}
