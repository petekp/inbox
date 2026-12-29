import { describe, expect } from 'claude-code/testing'
import { noteOf, said, withNote } from './away-helpers'
import { test } from './test-with-timeout'

import { AWAY_MS, lastHereOf, lostTurn, openTurn } from '../core/domain/presence'
import { LOOK_MIN_MS } from '../core/domain/status-children'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { RESUMING_REMOTE_ACTIONS, takesRemoteResume } from '../core/remote/remote-actions'
import { sessionSummaryOf } from '../core/remote/summary'
import { sessionKeyOf } from '../core/domain/session-tree'
import { noteShown, personHere, turnSeen } from '../core/runtime/session-presence'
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

  test('a second message with the Status open since the first one folds the note', () => {
    const back = T0 + AWAY_MS
    const open = { ...status('done'), look: { startedAt: back } } as SessionStatus
    const visit = typed(told(withStatus(atLeaving(), open)), back)
    const next = typed(visit, back + 60_000)
    expect(stepsAt(next, back + 60_001).note).toMatchObject({ isOpenAtFirst: false })
  })

  test('a message soon after the last one starts no visit', () => {
    const later = typed(withStatus(atLeaving(), status('done')), T0 + AWAY_MS - 1)
    expect(later.presence.back).toBeUndefined()
    expect(stepsAt(later, T0 + AWAY_MS).note).toBeNull()
  })

  test('a message another agent types through Herdr does not count as the person being there', () => {
    const worked = withStatus(atLeaving(), status('done'))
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

    const worked = withStatus(launched, status('done'))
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
    const worked = withStatus({ ...s, lastActions: merged }, status('done'))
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

  test('still shows after the first message sent with the Status open the whole time, and not after the second', () => {
    const open = { ...chosen, look: { startedAt: T0 } } as SessionStatus
    const first = typed(withStatus(atLeaving(), open), madeAt + 60_000)
    expect(choicesAt(first, madeAt + 60_001)).toEqual(['Photos stay out.'])
    expect(choicesAt(typed(first, madeAt + 120_000), madeAt + 120_001)).toEqual([])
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

  test('one from before these fields loads with no stop, and says that what finished since its last message is not covered yet', () => {
    const { activeTurn: _a, back: _b, lastHere: _h, lastTurnEnd: _e, ...presence } = atLeaving().presence
    const old = saved({ ...withStatus(emptySession(), status('done')), presence: { ...presence, isTurnRunning: true } })
    expect(openTurn(old.presence)).toBeNull()
    expect(lostTurn(cutOffTurn(old, T0 + 1, true).presence)).toBeNull()
    const page = stepsAt(old, T0 + AWAY_MS)
    expect(page.note).toMatchObject({ isEmpty: true, title: expect.stringMatching(/isn't covered yet\.$/) })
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
