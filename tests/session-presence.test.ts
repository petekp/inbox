import { describe, expect } from 'claude-code/testing'
import { noteOf, said, withNote } from './away-helpers'
import { test } from './test-with-timeout'

import { AWAY_MS, lastHereOf, lostTurn, openTurn, UNREAD_NOTE_MS } from '../core/domain/presence'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { RESUMING_REMOTE_ACTIONS, takesRemoteResume } from '../core/remote/remote-actions'
import { sessionSummaryOf } from '../core/remote/summary'
import { sessionKeyOf } from '../core/domain/session-tree'
import { noteShown, personHere, personPressed, turnSeen } from '../core/runtime/session-presence'
import { pressOn } from '../core/runtime/session-presses'
import { cleared, cutOffTurn, messageTyped, startTurn, turnEnded, turnStarted } from '../core/runtime/session-turns'
import { emptySession, upgradeSession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { LastAction, Session, SessionStatus } from '../types'

const T0 = 1_800_000_000_000
const RUNNER = { pid: 100, startedAt: T0 - 60_000, machine: 'mac' }

const status = (first: 'working' | 'done'): SessionStatus => ({
  ...EMPTY_SESSION_STATUS,
  goal: { text: 'Publish 2.4', setAt: 1, metAt: null, was: null, isAwaitingMilestones: false, source: 'inferred' },
  milestones: ['Fix sync', 'Publish'].map((name, n) => {
    const at = n === 0 && first === 'done' ? T0 + 1000 : null
    return { id: `m${n + 1}`, name, status: at ? 'done' : 'working', text: '', was: null, changedAt: T0, closedAt: at }
  }),
})

const withStatus = (s: Session, overview: SessionStatus): Session => ({ ...s, ledger: { ...s.ledger, overview } })
const atLeaving = () => typed(withStatus(emptySession(), status('working')), T0)
const SAID = [said('use-now', ['m1'], 'Sync keeps every edit.')]
const told = (s: Session, coversTo = T0 + 1000) => withNote(s, noteOf(T0, { answer: { sentences: SAID, coversTo } }))
const stepsAt = (s: Session, now: number) => sessionView(s, now, SETTLED_MS).steps
const mergedAt = (at: number): LastAction => ({
  kind: 'mark',
  action: 'pr-dismiss',
  text: 'Dismiss',
  at,
  turnsStarted: 0,
})
const typed = (s: Session, at: number) => messageTyped(s, at, 'What is left?', null)
const pressed = (s: Session, at: number) => personPressed(s, at, false)
const TEXTS = { comparePage: '', compareInBackground: false }
const running = (at = T0) => turnSeen(turnStarted(startTurn(emptySession()), at), RUNNER, at)
const lost = (at = T0) => cutOffTurn(running(at), at + 5 * 60_000, true)

describe('a saved presence with damaged fields', () => {
  const opened = (presence: object) =>
    upgradeSession({ ...atLeaving(), presence: { ...atLeaving().presence, ...presence } as Session['presence'] })
  const turn = { turn: 0, runner: null, at: T0, isLost: true }
  const here = { at: T0 }

  test('draws the Status without them', () => {
    const damaged: object[] = [
      ...[
        'x',
        7,
        [],
        {},
        { turn: 0, isLost: true },
        { ...turn, at: 'x' },
        { ...turn, at: 1e20 },
        { ...turn, runner: 1 },
      ].map(activeTurn => ({ activeTurn })),
      ...['x', {}, { at: 'x' }, { at: null }].flatMap(v => [
        { lastHere: v },
        { back: v },
        { back: { ...here, read: v } },
      ]),
      { back: here },
      { back: { ...here, read: null, endedAt: 'x' } },
      ...['x', {}, { ...noteOf(T0), pieces: 'x' }, { ...noteOf(T0), answer: { sentences: [{}], coversTo: T0 } }].map(
        awayNote => ({ awayNote }),
      ),
      ...['x', { turn: 0, at: T0, how: 'toString' }].map(lastTurnEnd => ({ lastTurnEnd })),
      { lastReplyAt: 'x', turnStartedAt: {}, lastTypedMessageAt: 'x' },
    ]
    for (const presence of damaged) {
      const page = stepsAt(opened(presence), T0 + 2 * AWAY_MS)
      expect(JSON.stringify(page)).not.toMatch(/Invalid|NaN|undefined/)
      expect(page.stop).toBeNull()
      expect(page.steps.map(x => x.name)).toEqual(['Fix sync', 'Publish'])
    }
  })

  test('keeps the ones that are whole', () => {
    const presence = {
      activeTurn: { ...turn, runner: RUNNER, id: 't1' },
      lastTurnEnd: { turn: 0, at: T0, how: 'finished' },
      lastHere: here,
      back: { ...here, read: here, endedAt: T0 + AWAY_MS },
    }
    expect(opened(presence).presence).toMatchObject(presence)
  })
})

describe('what changed while the person was away', () => {
  test('a note shows once four hours pass, stays through the first message, and folds once the Status showed after it', () => {
    const back = T0 + AWAY_MS
    const worked = told(withStatus(atLeaving(), status('done')))
    expect(stepsAt(worked, back - 1).note).toBeNull()
    expect(stepsAt(worked, back).note).toMatchObject({ isOpenAtFirst: true })

    const visit = typed(worked, back)
    expect(stepsAt(visit, back + 1).note).toMatchObject({ isOpenAtFirst: true })
    const glimpsed = noteShown(visit, back, back + LOOK_MIN_MS - 1)
    expect(stepsAt(glimpsed, back + LOOK_MIN_MS).note).toMatchObject({ isOpenAtFirst: true })
    const read = noteShown(visit, back, back + LOOK_MIN_MS)
    expect(stepsAt(read, back + LOOK_MIN_MS).note).toMatchObject({ isOpenAtFirst: false })
  })

  test('a look that ended before the person had been away for four hours reads no note', () => {
    const visit = typed(withStatus(atLeaving(), status('done')), T0 + AWAY_MS)
    expect(noteShown(visit, T0 + 1000, T0 + AWAY_MS - 1)).toBe(visit)
  })

  test('a second message with the Status open since the first one ends the note', () => {
    const back = T0 + AWAY_MS
    const open = { ...status('done'), look: { startedAt: back } } as SessionStatus
    const visit = typed(told(withStatus(atLeaving(), open)), back)
    const next = typed(visit, back + 60_000)
    expect(stepsAt(next, back + 60_001).note).toBeNull()
  })

  test('a note nobody read ends an hour after the person came back, once they have done something since', () => {
    const back = T0 + AWAY_MS
    const visit = typed(told(withStatus(atLeaving(), status('done'))), back)
    const hourOn = back + UNREAD_NOTE_MS
    expect(stepsAt(visit, hourOn + 1).note).not.toBeNull()
    const active = typed(visit, back + 60_000)
    expect(stepsAt(active, hourOn - 1).note).toMatchObject({ isOpenAtFirst: true })
    expect(stepsAt(active, hourOn).note).toBeNull()
    expect(stepsAt(typed(visit, hourOn + 60_000), hourOn + 60_001).note).toBeNull()
  })

  test('a look another app reports late brings back no note that ended under it', () => {
    const back = T0 + AWAY_MS
    const minutes = (n: number) => back + n * 60_000
    const visit = typed(told(withStatus(atLeaving(), status('done'))), back)
    const active = typed(typed(visit, minutes(30)), minutes(90))
    expect(stepsAt(noteShown(active, minutes(40), minutes(95)), minutes(96)).note).toBeNull()
  })

  test('a person who looks twice before they type sees the note both times, and typing ends it', () => {
    const left = told(withStatus(atLeaving(), status('done')))
    const first = T0 + AWAY_MS + 60 * 60_000
    const second = first + 10 * 60_000
    expect(stepsAt(left, first).note).toMatchObject({ isOpenAtFirst: true })
    const once = noteShown(left, first, first + LOOK_MIN_MS)
    expect(stepsAt(once, second).note).toMatchObject({ isOpenAtFirst: true })
    const twice = noteShown(once, second, second + LOOK_MIN_MS)
    expect(stepsAt(typed(twice, second + 60_000), second + 60_001).note).toBeNull()
  })

  test('work that changed after a look made while away still shows once the person types', () => {
    const left = told(withStatus(atLeaving(), status('working')))
    const lookedAt = T0 + AWAY_MS
    const looked = noteShown(left, lookedAt, lookedAt + LOOK_MIN_MS)
    const o = status('done')
    const finishedAt = lookedAt + 60_000
    const milestones = o.milestones.map(m =>
      m.id === 'm1' ? { ...m, changedAt: finishedAt, closedAt: finishedAt } : m,
    )
    const later = told(looked, finishedAt)
    const seenTo = looked.presence.awayNote?.seenTo
    const awayNote = { ...noteOf(T0, { answer: { sentences: SAID, coversTo: finishedAt } }), seenTo }
    const worked = withStatus({ ...later, presence: { ...later.presence, awayNote } }, { ...o, milestones })
    const back = typed(worked, finishedAt + 60_000)
    expect(stepsAt(back, finishedAt + 60_001).note?.sentences.map(x => x.text)).toEqual(['Sync keeps every edit.'])
  })

  test('the note of an evening away is gone by the afternoon, in a session an earlier build saved too', () => {
    const minutes = (n: number) => T0 + n * 60_000
    const cameBack = minutes(11 * 60 + 56)
    const readAt = cameBack + 9 * 60_000
    const lastTyped = readAt + 78 * 60_000
    const at = cameBack + 178 * 60_000
    const visit = typed(told(withStatus(atLeaving(), status('done'))), cameBack)
    const read = noteShown(visit, cameBack, readAt)
    expect(stepsAt(read, readAt + 1).note).toMatchObject({ isOpenAtFirst: false })
    const worked = typed(read, lastTyped)
    expect(stepsAt(worked, at).note).toBeNull()

    const { movedOnAt: _m, ...back } = worked.presence.back ?? { at: T0, read: null }
    const saved = upgradeSession(JSON.parse(JSON.stringify({ ...worked, presence: { ...worked.presence, back } })))
    expect(stepsAt(saved, at).note).toBeNull()
  })

  test('a message soon after the last one starts no visit', () => {
    const later = typed(withStatus(atLeaving(), status('done')), T0 + AWAY_MS - 1)
    expect(later.presence.back).toBeUndefined()
    expect(stepsAt(later, T0 + AWAY_MS).note).toBeNull()
  })

  test('a message another agent types through Herdr does not count as the person being there', () => {
    const worked = told(withStatus(atLeaving(), status('done')))
    const relayed = messageTyped(worked, T0 + AWAY_MS, '<hc from="t1">Merge next.</hc>', null)
    expect(relayed).toBe(worked)
    expect(stepsAt(relayed, T0 + AWAY_MS).note).toMatchObject({ isOpenAtFirst: true })
  })

  test('the prompt that launched a delegate session does not count as the person being there', () => {
    const BRIEF = 'Read /tmp/brief.md and do what it says.'
    const delegate = { parent: 't1' }
    const tagged = messageTyped(emptySession(), T0, `<hc from="t1">${BRIEF}</hc>`, delegate)
    const launched = messageTyped(emptySession(), T0, BRIEF, delegate)
    expect(tagged).toEqual(launched)
    expect(lastHereOf(launched)).toBeNull()
    expect(launched.presence.lastTypedMessageAt).toBeNull()
    expect(lastHereOf(upgradeSession(launched))).toBeNull()

    const worked = told(withStatus(launched, status('done')))
    expect(stepsAt(worked, T0 + AWAY_MS - 1).note).toBeNull()
    expect(stepsAt(worked, T0 + AWAY_MS).note).toMatchObject({ isOpenAtFirst: true })
    const steered = messageTyped(worked, T0 + 60_000, 'Use the other branch.', delegate)
    expect(lastHereOf(steered)?.at).toBe(T0 + 60_000)
    const visited = messageTyped(turnEnded(worked, T0 + 60_000), T0 + AWAY_MS, 'How far are you?', delegate)
    expect(visited.presence.back?.at).toBe(T0)
  })

  test('the first prompt counts as the person in their own session, and when nothing says whose session it is', () => {
    for (const delegate of [null, 'unread'] as const)
      expect(lastHereOf(messageTyped(emptySession(), T0, 'Fix the sync.', delegate))?.at).toBe(T0)
  })

  test('a PR the inbox closed by itself does not count as the person being there', () => {
    const s = atLeaving()
    const merged = { 'pr-acme/visor#31': mergedAt(T0 + 1000) }
    const worked = told(withStatus({ ...s, lastActions: merged }, status('done')))
    expect(stepsAt(worked, T0 + AWAY_MS).note).not.toBeNull()
  })

  test('/clear forgets the absence, the last visit and the lost turn', () => {
    const { activeTurn, back, lastHere, lastTurnEnd } = cleared(lost()).presence
    expect([activeTurn, back, lastHere, lastTurnEnd]).toEqual([null, null, null, null])
  })

  test('/clear forgets the sentences, so new work under the same id does not bring them back', () => {
    const typed = messageTyped(atLeaving(), T0, 'Fix the sync.', null)
    const worked = withStatus(typed, status('done'))
    const answer = { sentences: [said('use-now', ['m1'], 'Your sync works again.')], coversTo: T0 + 2 * AWAY_MS }
    const told = withNote(worked, noteOf(T0, { answer }))
    const sentencesOf = (s: Session) => stepsAt(s, T0 + AWAY_MS).note?.sentences.map(x => x.text) ?? []
    expect(sentencesOf(told)).toEqual(['Your sync works again.'])
    expect(sentencesOf(withStatus(cleared(told), status('done')))).toEqual([])
  })
})

describe('a choice the agent made alone', () => {
  const madeAt = T0 + 60_000
  const chosen = { ...status('working'), decided: [{ at: madeAt, what: 'Photos stay out', why: '' }] }
  const choicesAt = (s: Session, now: number) => stepsAt(s, now).note?.decided.map(d => d.text) ?? []
  const worked = withStatus(atLeaving(), chosen)

  test('shows with no absence until the person has looked at it, and stays in the note of a later absence', () => {
    expect(stepsAt(worked, madeAt + 1).note).toMatchObject({ title: 'Decided without you', isOpenAtFirst: true })
    const glimpsed = noteShown(worked, madeAt, madeAt + LOOK_MIN_MS - 1)
    expect(choicesAt(glimpsed, madeAt + LOOK_MIN_MS)).toEqual(['Photos stay out.'])
    const lookedJustAsItCame = noteShown(worked, T0, madeAt + 1)
    expect(choicesAt(lookedJustAsItCame, madeAt + LOOK_MIN_MS)).toEqual(['Photos stay out.'])

    const seen = noteShown(worked, madeAt, madeAt + LOOK_MIN_MS)
    expect(stepsAt(seen, madeAt + LOOK_MIN_MS).note).toBeNull()
    expect(choicesAt(seen, T0 + AWAY_MS)).toEqual(['Photos stay out.'])
    expect(choicesAt(upgradeSession(seen), madeAt + LOOK_MIN_MS)).toEqual([])
  })

  test('still shows after the first message or press made with the Status open the whole time, and not after the second', () => {
    const open = { ...chosen, look: { startedAt: T0 } } as SessionStatus
    for (const act of [typed, pressed]) {
      const first = act(withStatus(atLeaving(), open), madeAt + 60_000)
      expect(choicesAt(first, madeAt + 60_001)).toEqual(['Photos stay out.'])
      expect(choicesAt(act(first, madeAt + 120_000), madeAt + 120_001)).toEqual([])
    }
  })

  test('leaves with the note that told of it at a press, and a press on it keeps that note', () => {
    const back = T0 + AWAY_MS
    const visit = typed(told(worked), back)
    const { overview } = visit.ledger
    if (!overview) throw new Error('no status')
    const looking = withStatus(visit, { ...overview, look: { startedAt: back } } as SessionStatus)
    const readAt = back + 60_000
    expect(stepsAt(pressed(looking, readAt), readAt + 1).note).toBeNull()
    expect(choicesAt(personPressed(looking, readAt, true), readAt + 1)).toEqual(['Photos stay out.'])

    const lookedAway = noteShown(told(worked), back, back + LOOK_MIN_MS)
    expect(stepsAt(pressed(lookedAway, readAt), readAt + 1).note).toBeNull()
    expect(choicesAt(personPressed(lookedAway, readAt, true), readAt + 1)).toEqual(['Photos stay out.'])
  })
})

describe('a turn whose process ended', () => {
  test('a running turn saves that it is active at most once a minute', () => {
    const s = running()
    expect(turnSeen(s, RUNNER, T0 + 59_999)).toBe(s)
    expect(turnSeen(s, RUNNER, T0 + 60_000).presence.activeTurn?.at).toBe(T0 + 60_000)
    expect(turnSeen(emptySession(), RUNNER, T0).presence.activeTurn).toBeUndefined()
  })

  test('it reads as stopped, and the next turn clears it', () => {
    const s = lost()
    expect(stepsAt(s, T0 + AWAY_MS).stop).toMatchObject({ at: T0, why: null, canContinue: true })
    expect(stepsAt(turnStarted(startTurn(s), T0 + AWAY_MS), T0 + AWAY_MS).stop).toBeNull()
  })

  test('a turn cut off with no word on its process, and one that ended, never read as stopped', () => {
    for (const how of ['finished', 'failed', 'cancelled'] as const)
      expect(lostTurn(turnEnded(running(), T0 + 1, undefined, how).presence)).toBeNull()
    expect(lostTurn(cutOffTurn(running(), T0 + 1).presence)).toBeNull()
  })

  test('Continue goes once, and a host that lists only Resume is offered no button', () => {
    const s = lost()
    const now = T0 + AWAY_MS
    const window = { settleWindowMs: 0, holds: NO_HOLDS }
    const pressed = pressOn(s, { action: 'resume', id: 'session' }, now, window, TEXTS)
    if ('stale' in pressed) throw new Error('the press was refused')
    expect(pressed.effects).toContainEqual(expect.objectContaining({ kind: 'send', text: 'Continue' }))
    const after = { ...s, lastActions: pressed.lasts }
    expect(pressOn(after, { action: 'resume', id: 'session' }, now + 1, window, TEXTS)).toHaveProperty('stale')

    expect(takesRemoteResume(s, ['resume'])).toBe(false)
    expect(takesRemoteResume(s, RESUMING_REMOTE_ACTIONS)).toBe(true)
    expect(takesRemoteResume(emptySession(), RESUMING_REMOTE_ACTIONS)).toBe(false)
  })

  test('a list of sessions shows it as one stopped ask outside the API error stops', () => {
    const s = lost()
    const summary = sessionSummaryOf({
      ...{ sessionKey: sessionKeyOf('herdr', 'local', 's'), sessionId: 's', provider: 'herdr', client: 'omp' },
      ...{ host: 'local', name: 's', project: null, agent: 'omp', writtenAt: T0, session: s },
      view: sessionView(s, T0 + 1000, SETTLED_MS),
      remoteActions: RESUMING_REMOTE_ACTIONS,
    })
    expect(summary).toMatchObject({ state: 'stopped', isStopped: true, counts: { needsYou: 1 } })
    expect(summary.asks[0]).toMatchObject({ kind: 'stop', title: 'Stopped before it finished', actions: ['Resume'] })
    expect(summary.asks[0]?.stopKind).toBeUndefined()
  })
})

describe('sessions other builds saved', () => {
  const saved = (s: Session) => upgradeSession(JSON.parse(JSON.stringify(s)))

  test('one from before these fields loads with no stop, and tells of no absence', () => {
    const { activeTurn: _a, back: _b, lastHere: _h, lastTurnEnd: _e, ...presence } = atLeaving().presence
    const old = saved({ ...withStatus(emptySession(), status('done')), presence: { ...presence, isTurnRunning: true } })
    expect(openTurn(old.presence)).toBeNull()
    expect(lostTurn(cutOffTurn(old, T0 + 1, true).presence)).toBeNull()
    expect(stepsAt(old, T0 + AWAY_MS).note).toBeNull()
  })

  test('one an older build went on with drops the stop once that build started or ended a turn', () => {
    const s = saved(lost())
    const presence = { ...s.presence, turnsStarted: s.presence.turnsStarted + 1 }
    expect(lostTurn({ ...presence, isTurnRunning: true })).toBeNull()
    expect(lostTurn({ ...presence, isTurnRunning: false, lastReplyAt: T0 + 1000 })).toBeNull()
    expect(openTurn({ ...presence, isTurnRunning: true, activeTurn: running().presence.activeTurn })).toBeNull()
  })

  test('one an older build took a message in counts that message as the last visit', () => {
    const s = saved(atLeaving())
    const later = { ...s, presence: { ...s.presence, lastTypedMessageAt: T0 + 1000 } }
    expect(personHere(later, T0 + 1000 + AWAY_MS).presence.back).toMatchObject({ at: T0 + 1000 })
  })
})
