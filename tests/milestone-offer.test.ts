import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { carryText } from '../core/domain/inbox-text'
import { ledgerTold } from '../core/domain/closed-answers'
import { setTypedGoal } from '../core/domain/status-goal-ops'
import { cutOffTurn, startTurn, turnEnded, turnStarted } from '../core/runtime/session-turns'
import { emptySession, upgradeSession } from '../core/view/session-files'
import { delegate } from '../evals/replays/builders'
import type { Session, SessionStatus } from '../types'
import { broughtBack } from '../hooks/mod/mod-sessions'
import { offerWorld, PLAN, READY, START_IMPORT } from './milestone-offer-world'

const ROW = `i1 ${START_IMPORT} [Start / Push first] rec Start`
const START_ALONE = `i1 ${START_IMPORT} [Start] rec Start`
const FINISHED = { reply: 'Phase 1 is done. Ready for phase 2.', ledger: READY, status: 'DONE: m1 | exports work' }
const CALL_BACK = `Re "${START_IMPORT}": Start`

const offered = async () => {
  const w = await offerWorld()
  await w.turn(FINISHED)
  expect(w.rows()).toEqual([ROW])
  return w
}
const withStatus = (s: Session, change: (o: SessionStatus) => SessionStatus): Session => {
  const o = s.ledger.overview
  if (o === null) throw new Error('the session has no Status')
  return { ...s, ledger: { ...s.ledger, overview: change(o) } }
}
const changesOf = (draws: string[]) => draws.filter((d, at) => d !== draws[at - 1])

test('a reply that finished a phase and left the next one to the person adds one row, after the Status call and without a flash', async () => {
  const w = await offerWorld()
  const before = w.drawn.length
  await w.turn({ ...FINISHED, ledger: `NEW: decide | - | Push the branch now? | Push / Not yet | -\n${READY}` })

  expect(w.rows()).toEqual([ROW])
  expect(changesOf(w.drawn.slice(before))).toEqual(['', ROW])
})

test('the row hides while a turn runs and comes back once in its place, without the steps an older reply offered', async () => {
  const w = await offered()
  const { at, turn } = w.read().ledger.items[0] ?? {}
  const before = w.drawn.length
  await w.turn({ prompt: 'What does phase 2 cover?', reply: 'It reads old notes.' })

  expect(changesOf(w.drawn.slice(before))).toEqual(['', START_ALONE])
  expect(w.read().ledger.items[0]).toMatchObject({ at, turn })
})

test('a turn the person cancelled brings the row back as it was', async () => {
  const w = await offered()
  await w.turn({ prompt: 'wait', how: 'cancelled' })
  expect(w.rows()).toEqual([ROW])

  await w.start('wait again')
  await w.set(s => cutOffTurn(s, 2_000_000))
  expect(w.rows()).toEqual([ROW])
})

test('Start sends one message, and the row is gone once the agent has it, whatever the Status says of the phase', async () => {
  const w = await offered()
  await w.press({ action: 'answer', id: 'i1', option: 'Start' })
  expect(await w.send()).toBe(CALL_BACK)
  await w.turn({ prompt: CALL_BACK, reply: 'Reading the old format first.' })

  expect(w.rows()).toEqual([])
  expect(w.delivered).toEqual([CALL_BACK])
  expect(w.read().ledger.milestoneOffer).toBeUndefined()
})

test('Cancel puts the row back, and a press on Start after a turn began sends nothing', async () => {
  const w = await offered()
  await w.press({ action: 'answer', id: 'i1', option: 'Start' })
  expect(w.rows()).toEqual([])
  await w.press({ action: 'undo', id: 'i1' })
  expect(w.rows()).toEqual([ROW])

  await w.start('go')
  await w.press({ action: 'answer', id: 'i1', option: 'Start' })
  await w.send()
  expect(w.delivered).toEqual([])
})

test('Start pressed just before a turn begins sends its message once', async () => {
  const w = await offered()
  await w.press({ action: 'answer', id: 'i1', option: 'Start' })
  await w.start('go')
  await w.send()
  await w.send()

  expect(w.delivered).toEqual([CALL_BACK])
})

test('the other step runs first, and the same row then offers the start without it', async () => {
  const w = await offered()
  await w.press({ action: 'answer', id: 'i1', option: 'Push first' })
  const sent = await w.send()
  expect(sent).toBe(`Re "${START_IMPORT}": Push first`)
  await w.turn({ prompt: sent, reply: 'Pushed.' })
  expect(w.rows()).toEqual([START_ALONE])
  expect(w.read().ledger.closed).toEqual([])

  await w.turn({ reply: 'Ready for phase 2.', ledger: 'OFFER: m2 | Run the slow tests' })
  expect(w.rows()).toEqual([`i1 ${START_IMPORT} [Start / Run the slow tests] rec Start`])
})

test('a typed reply on the row ends the offer until a later reply makes it again', async () => {
  const w = await offered()
  await w.press({ action: 'type', id: 'i1', text: 'After lunch' })
  const sent = await w.send()
  await w.turn({ prompt: sent, reply: 'Fine.' })
  expect(w.rows()).toEqual([])

  await w.turn({ reply: 'Ready for phase 2.', ledger: 'OFFER: m2 | -' })
  expect(w.rows()).toEqual([`i2 ${START_IMPORT} [Start] rec Start`])
})

test('a dismissed offer is not made again for its phase, Undo brings it back, and the phase after it is still offered', async () => {
  const w = await offered()
  await w.press({ action: 'dismiss', id: 'i1' })
  expect(w.rows()).toEqual([])
  await w.press({ action: 'undo', id: 'i1' })
  expect(w.rows()).toEqual([ROW])
  await w.press({ action: 'dismiss', id: 'i1' })
  await w.turn({ reply: 'Still ready for phase 2.', ledger: READY })
  expect(w.rows()).toEqual([])

  await w.turn({ ledger: 'OFFER: m3 | -', status: 'DONE: m2 | imports work' })
  expect(w.rows()).toEqual(['i2 Start “Phase 3: search”? [Start] rec Start'])
})

test('only a line that asks for nothing but the go is left out beside the row', async () => {
  const w = await offerWorld()
  await w.turn({
    ...FINISHED,
    ledger: [
      READY,
      'NEW: decide | - | Push the branch now? | Yes / Not yet | -',
      'TODO: Start phase 2',
      'NEW: decide | - | Which remote should I push to? | - | -',
      "NEW: decide | - | Force-push over the reviewer's commits? | Yes / No | -",
      'NEW: decide | - | Import which notes first? | All / Last year | -',
      'NEW: decide | - | Start phase 2: import? | All notes / Only last year / Not yet | -',
      'NEW: decide | - | Commit the import first? | Yes / No | -',
    ].join('\n'),
  })

  expect(w.read().ledger.items.map(i => i.ask)).toEqual([
    'Which remote should I push to?',
    "Force-push over the reviewer's commits?",
    'Import which notes first?',
    'Start phase 2: import?',
    'Commit the import first?',
  ])
})

test('a question the agent or the model asks about the phase after Explain is one of its own', async () => {
  const w = await offered()
  await w.press({ action: 'explain', id: 'i1' })
  await w.start(w.delivered[0] ?? '')
  await w.call('record', { kind: 'question', ask: 'Start phase 2: import?', options: ['Import all', 'Last year only'] })
  await w.end({ reply: 'It reads the old format. All notes, or last year only?' })
  expect(w.rows()).toEqual(['i2 Start phase 2: import? [Import all / Last year only]'])

  const read = await offered()
  await read.press({ action: 'explain', id: 'i1' })
  await read.turn({
    prompt: read.delivered[0] ?? '',
    reply: 'It reads the old format. All notes, or last year only?',
    ledger: 'NEW: decide | - | Start phase 2: import with which notes? | All / Last year | -',
  })
  expect(read.rows()).toEqual(['i2 Start phase 2: import with which notes? [All / Last year]'])
})

test('an unrelated question of a later turn leaves the row, and one of the turn that offers it again hides it', async () => {
  const w = await offered()
  await w.start('Tidy up')
  await w.call('record', { kind: 'question', ask: 'Rename the logo file?', options: ['Rename', 'Keep'] })
  await w.end({ reply: 'Tidied.' })
  expect(w.rows()).toEqual([START_ALONE, 'i2 Rename the logo file? [Rename / Keep]'])

  await w.start('Go on')
  await w.call('record', { kind: 'question', ask: 'Keep the old CSV columns?', options: ['Keep', 'Drop'] })
  await w.end({ reply: 'Ready for phase 2.', ledger: READY })
  expect(w.read().ledger.items.map(i => i.id)).toEqual(['i2', 'i3'])
})

test('a turn that starts with no prompt counts as a later one', async () => {
  const w = await offered()
  await w.set(s => turnStarted(startTurn(s), 1_500_000))
  await w.call('record', { kind: 'question', ask: 'Rename the logo file?', options: ['Rename', 'Keep'] })
  await w.end({ reply: 'The tests passed.' })
  expect(w.rows()).toEqual([START_ALONE, 'i2 Rename the logo file? [Rename / Keep]'])

  const failed = await offered()
  await failed.set(s => turnStarted(startTurn(s), 1_500_000))
  await failed.end({ reply: 'Phase 2 is under way.', status: null })
  expect(failed.rows()).toEqual([])
})

test('a quit before a dismissed dialog is queued to read brings the row back', async () => {
  const w = await offered()
  await w.start('next')
  await w.set(s => {
    const ended = turnEnded(s, 1_500_000, undefined, 'cancelled')
    const { lastTurnEnd } = ended.presence
    return lastTurnEnd
      ? { ...ended, presence: { ...ended.presence, lastTurnEnd: { ...lastTurnEnd, isStillRead: true as const } } }
      : ended
  })
  expect(w.rows()).toEqual([])

  await w.set(s => cutOffTurn(upgradeSession(JSON.parse(JSON.stringify(s))), 2_000_000))
  expect(w.rows()).toEqual([ROW])
})

test('a session resumed in a new process shows the row, though the command its last turn left never told its end', async () => {
  const w = await offerWorld()
  await w.turn({ ...FINISHED, isWorkLeft: true })
  expect(w.rows()).toEqual([])

  await w.set(s => broughtBack(emptySession(), s, false))
  expect(w.rows()).toEqual([ROW])
})

test('Explain keeps the row on screen until its reply is read', async () => {
  const w = await offered()
  await w.press({ action: 'explain', id: 'i1' })
  const before = w.drawn.length
  await w.turn({ prompt: w.delivered[0] ?? '', reply: 'Phase 2 reads the old format.' })

  expect(changesOf(w.drawn.slice(before))).toEqual([ROW])
})

test('the row leaves once its phase starts, and takes the name the agent gives the phase', async () => {
  const w = await offered()
  await w.call('set_milestones', {
    milestones: [
      { id: 'm1', name: 'Phase 1: export' },
      { id: 'm2', name: 'Phase 2: import of old notes' },
    ],
    remove: ['m3'],
  })
  expect(w.rows()).toEqual(['i1 Start “Phase 2: import of old notes”? [Start / Push first] rec Start'])
  await w.set(s => withStatus(s, o => ({ ...o, milestones: o.milestones.map(m => ({ ...m, status: 'working' })) })))
  expect(w.rows()).toEqual([])
})

const RUNNING = delegate('c1', 't9', 'Docs', 's1', -1)
const HELD_BACK: [
  string,
  Parameters<typeof offerWorld>[0],
  Parameters<Awaited<ReturnType<typeof offerWorld>>['turn']>[0],
][] = [
  ['a phase already under way', { plan: [PLAN[0], { ...PLAN[1], status: 'working' }].flatMap(m => m ?? []) }, {}],
  ['a phase the plan does not have', {}, { ledger: 'OFFER: m9 | -' }],
  ['a delegate session', { isDelegate: true }, {}],
  ['a plan the agent did not set', {}, { during: s => withStatus(s, o => setTypedGoal(o, 'Taxes filed', 2_000_000)) }],
  [
    'a session the agent started and that still runs',
    {},
    { during: s => withStatus(s, o => ({ ...o, children: [RUNNING] })) },
  ],
]
for (const [what, given, turn] of HELD_BACK)
  test(`${what} adds no row`, async () => {
    const w = await offerWorld(given)
    await w.turn({ ...FINISHED, ...turn })

    expect(w.rows()).toEqual([])
  })

test('the row waits for a session that still runs, and for another question of the same turn', async () => {
  const w = await offerWorld()
  await w.turn({ ...FINISHED, during: s => withStatus(s, o => ({ ...o, children: [RUNNING] })) })
  await w.set(s => withStatus(s, o => ({ ...o, children: o.children.map(c => ({ ...c, endedAt: 3 })) })))
  expect(w.rows()).toEqual([ROW])

  const asking = await offerWorld()
  await asking.start('Go on')
  await asking.call('record', { kind: 'question', ask: 'Keep the old CSV columns?', options: ['Keep', 'Drop'] })
  await asking.end(FINISHED)
  expect(asking.rows()).toEqual(['i1 Keep the old CSV columns? [Keep / Drop]'])
})

test('a command the turn left running holds the row back until the next turn ends or the session starts again', async () => {
  const w = await offerWorld()
  await w.turn({ ...FINISHED, isWorkLeft: true })
  expect(w.rows()).toEqual([])
  await w.turn({ reply: 'The dev server is still up.', isWorkLeft: true })
  expect(w.rows()).toEqual([START_ALONE])

  const quit = await offerWorld()
  await quit.turn({ ...FINISHED, isWorkLeft: true })
  await quit.set(s => cutOffTurn(upgradeSession(JSON.parse(JSON.stringify(s))), 2_000_000))
  expect(quit.rows()).toEqual([ROW])
})

test('a Status call that failed after a later reply hides an older offer, and shows one that same reply made', async () => {
  const w = await offered()
  await w.turn({ reply: 'Looking at imports.', status: null })
  expect(w.rows()).toEqual([])

  const fresh = await offerWorld()
  await fresh.turn({ ...FINISHED, status: null })
  expect(fresh.rows()).toEqual([ROW])
})

test('no model and no agent reads the row, and only the ledger call of a session with a phase to start reads the plan', async () => {
  const w = await offered()
  await w.turn({ reply: 'Nothing new.' })
  const { ledger, lastActions } = w.read()

  expect(w.prompts.filter(p => p.includes(START_IMPORT))).toEqual([])
  expect(carryText(ledgerTold(ledger, lastActions), 'inbox:', new Set()) ?? '').not.toContain(START_IMPORT)
  expect(w.prompts.map(p => p.includes('m2 | Phase 2: import\n'))).toEqual([true, false, true, false])

  const lead = await offerWorld({ isDelegate: true })
  await lead.turn()
  expect(lead.prompts.some(p => p.includes('<plan>'))).toBe(false)
})

test('the goal the person typed and the agent plan under it stay as they are through an offer', async () => {
  const w = await offerWorld()
  await w.set(s => withStatus(s, o => setTypedGoal(o, 'Notes 3.0 in the store by May', 2_000_000)))
  const goal = w.read().ledger.overview?.goal
  await w.turn(FINISHED)

  expect(w.rows()).toEqual([ROW])
  expect(w.read().ledger.overview?.goal).toMatchObject({ text: goal?.text, source: 'typed' })
})

test('a saved session keeps its offer through a restart, and one saved before offers loads with none', async () => {
  const w = await offered()
  const saved = JSON.parse(JSON.stringify(w.read()))
  expect(upgradeSession(saved).ledger).toEqual(w.read().ledger)

  const { milestoneOffer: _offer, ...older } = saved.ledger
  expect(upgradeSession({ ...saved, ledger: { ...older, items: [] } }).ledger.milestoneOffer).toBeUndefined()
})
