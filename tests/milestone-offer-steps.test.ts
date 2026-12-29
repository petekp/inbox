import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { sessionSummaryOf } from '../core/remote/summary'
import { noteActivity } from '../core/runtime/session-turns'
import { drawnPreconditions } from '../core/view/press-preconditions'
import { allRows } from '../core/view/rows'
import { withPressesShown } from '../core/view/shown-press'
import { sessionView } from '../core/view/session-view'
import type { Session } from '../types'
import { offerWorld, READY, START_IMPORT } from './milestone-offer-world'

const PUSH_LINE = 'NEW: decide | - | Push notes-export now? | Push / Not yet | -'
const OTHER_LINE = 'NEW: decide | - | Keep the old CSV columns? | Keep / Drop | -'
const FINISHED = {
  reply: 'Phase 1 is done and not pushed. Ready for phase 2, or to push `notes-export` first.',
  ledger: `${PUSH_LINE}\n${READY}`,
  status: 'DONE: m1 | exports work',
}
const BOTH = `i1 ${START_IMPORT} [Start / Push first] rec Start`
const START_ALONE = `i1 ${START_IMPORT} [Start] rec Start`
const PUSH = 'i2 Push notes-export now? [Push / Not yet]'
const OTHER = 'i3 Keep the old CSV columns? [Keep / Drop]'

const offered = async () => {
  const w = await offerWorld()
  await w.turn(FINISHED)
  expect(w.rows()).toEqual([BOTH])
  return w
}
const working = (s: Session) => noteActivity(s, 'edited import.ts')

test('a push the person has to allow is a button of the start row, and pressing it answers its question', async () => {
  const w = await offered()
  expect(w.read().ledger.items.map(i => i.id)).toEqual(['i1', 'i2'])
  await w.tap('Push first')
  expect(w.rows()).toEqual([])
  const sent = await w.send()
  expect(sent).toBe('Re "Push notes-export now?": Push')
  await w.turn({ prompt: sent, reply: 'Pushed.', during: working })

  expect(w.rows()).toEqual([START_ALONE])
  expect(w.delivered).toEqual([sent])
  expect(w.read().ledger.closed.map(c => [c.id, c.outcome])).toEqual([['i2', 'Push']])
})

test('Cancel puts the push back on the start row, and a push that was not sent keeps a row of its own', async () => {
  const w = await offered()
  await w.tap('Push first')
  await w.press({ action: 'undo', id: 'i2' })
  expect(w.rows()).toEqual([BOTH])

  w.refuse('The session is closed')
  await w.tap('Push first')
  await w.send()
  expect(w.rows()).toEqual([START_ALONE, PUSH])
})

const HIDING: [string, Parameters<Awaited<ReturnType<typeof offerWorld>>['turn']>[0], string[]][] = [
  ['an unrelated question', { ledger: `${PUSH_LINE}\n${OTHER_LINE}\n${READY}` }, [PUSH, OTHER]],
  ['a command still running', { isWorkLeft: true }, [PUSH]],
  ['a phase not in the plan', { ledger: `${PUSH_LINE}\nOFFER: m9 | Push first` }, [PUSH.replace('i2', 'i1')]],
]
for (const [what, given, rows] of HIDING)
  test(`${what} hides the start and leaves the push in its own row, through the next reply too`, async () => {
    const w = await offerWorld()
    await w.turn({ ...FINISHED, ...given })
    expect(w.rows()).toEqual(rows)

    await w.turn({ reply: 'Phase 2 covers old notes.', isWorkLeft: given?.isWorkLeft ?? false })
    expect(w.rows()).toEqual(expect.arrayContaining(rows))
  })

test('a push that names no branch is still kept', async () => {
  const w = await offerWorld()
  await w.turn({
    ...FINISHED,
    ledger: `NEW: decide | - | Push the branch now? | Push / Not yet | -\n${OTHER_LINE}\n${READY}`,
  })

  expect(w.rows()).toEqual(['i2 Push the branch now? [Push / Not yet]', OTHER])
})

test('the push has its own row once the start is dismissed, and when the dismissed phase is offered again', async () => {
  const w = await offered()
  await w.press({ action: 'dismiss', id: 'i1' })
  expect(w.rows()).toEqual([PUSH])
  await w.turn(FINISHED)

  expect(w.rows()).toEqual([PUSH])
})

test('the push has its own row while the start is on its way, and after it', async () => {
  const w = await offered()
  await w.tap('Start')
  expect(w.rows()).toEqual([PUSH])
  await w.press({ action: 'undo', id: 'i1' })
  expect(w.rows()).toEqual([BOTH])

  await w.tap('Start')
  await w.turn({ prompt: await w.send(), reply: 'Reading the old format.', during: working })
  expect(w.rows()).toEqual([PUSH])
})

test('the push leaves the start row once a later reply does not offer it, and keeps its own', async () => {
  const w = await offered()
  await w.start('What does phase 2 cover?')
  expect(w.rows()).toEqual([PUSH])
  await w.end({ reply: 'It reads old notes.' })

  expect(w.rows()).toEqual([START_ALONE, PUSH])
})

test('a push question that says more than the step shows beside the start row, whose button still answers it', async () => {
  const w = await offerWorld()
  await w.start('Go on')
  await w.call('record', {
    kind: 'question',
    ask: 'Push notes-export now?',
    options: ['Push', 'Not yet'],
    context: 'CI runs for 20 minutes on each push.',
  })
  await w.end({ ...FINISHED, ledger: READY })
  expect(w.rows()).toEqual(['i1 Push notes-export now? [Push / Not yet]', BOTH.replace('i1', 'i2')])

  await w.tap('Push first')
  expect(await w.send()).toBe('Re "Push notes-export now?": Push')
})

test('a push question the code cannot match to the step shows beside the start row', async () => {
  const w = await offerWorld()
  const line = 'NEW: decide | - | Push to the fork or to origin? | Fork / Origin | -'
  await w.turn({ ...FINISHED, ledger: `${line}\n${READY}` })

  expect(w.rows()).toEqual([BOTH, 'i2 Push to the fork or to origin? [Fork / Origin]'])
})

test('a question the person already types a reply to keeps its own row', async () => {
  const w = await offerWorld()
  await w.set(s => ({ ...s, heldRows: ['i2'] }))
  await w.turn(FINISHED)

  expect(w.rows()).toEqual([START_ALONE, PUSH])
})

test('a page of one session draws one row, and a page of several lists the push on its own', async () => {
  const w = await offered()
  const view = await w.view()
  const summary = sessionSummaryOf({
    sessionKey: 'mod:s1',
    sessionId: 's1',
    provider: 'claude',
    client: 'terminal',
    host: '',
    name: 'Notes',
    project: null,
    agent: 'Claude',
    writtenAt: 1,
    session: w.read(),
    view,
  })

  expect(allRows(view).map(r => r.id)).toEqual(['i1'])
  expect(summary.asks.map(a => [a.id, a.options, typeof a.rowVersion])).toEqual([
    ['i1', ['Start'], 'string'],
    ['i2', ['Push', 'Not yet'], 'string'],
  ])
  expect(summary.handedOff ?? []).toEqual([])
})

test('a look that draws a press at once shows the push settled and no start row', async () => {
  const w = await offered()
  const view = await w.view()
  const push = allRows(view)
    .flatMap(row => row.actions)
    .find(a => a.label === 'Push first')?.press
  expect(push).toEqual({ action: 'answer', id: 'i2', option: 'Push' })
  if (push?.action !== 'answer') throw new Error('the row draws no push')
  expect(drawnPreconditions(view, push)).toHaveLength(1)
  const shown = withPressesShown(w.read(), [{ press: push, at: 1_000_500 }], { holdMs: 1000 })

  expect(allRows(sessionView(shown, 1_000_600, 1000)).map(r => [r.id, r.state.is])).toEqual([['i2', 'settled']])
})

test('work on what the person typed ends the offer, unless its reply makes it again', async () => {
  const w = await offered()
  await w.turn({ prompt: 'go', reply: 'The import reads old notes now.', during: working })
  expect(w.rows()).toEqual([PUSH])
  expect(w.read().ledger.milestoneOffer).toBeUndefined()

  const again = await offered()
  await again.turn({ prompt: 'Fix the typo first', reply: 'Fixed. Ready for phase 2.', ledger: READY, during: working })
  expect(again.rows()).toEqual([BOTH])

  const unread = await offered()
  await unread.turn({ prompt: 'go', reply: 'Done.', ledger: null, during: working })
  expect(unread.rows()).toEqual([PUSH])
  await unread.turn({ prompt: 'What is left?', reply: 'Search.' })
  expect(unread.rows()).toEqual([PUSH])
})

test('a typed question that a call of the inbox alone answered keeps the offer', async () => {
  const w = await offered()
  await w.turn({
    prompt: 'What does phase 2 cover?',
    reply: 'Old notes.',
    during: s => noteActivity(s, 'called inbox__record'),
  })

  expect(w.rows()).toEqual([START_ALONE, PUSH])
})

test('a held Start is not sent once its phase left the plan, and its row says so', async () => {
  const w = await offered()
  await w.tap('Start')
  await w.call('set_milestones', {
    milestones: [
      { id: 'm1', name: 'Phase 1: export' },
      { id: 'm3', name: 'Phase 3: search' },
    ],
    remove: ['m2'],
  })
  const row = allRows(await w.view()).find(r => r.id === 'i1')
  expect(row?.state).toMatchObject({ is: 'settled', label: 'Not sent, since the plan changed' })
  await w.send()

  expect(w.delivered).toEqual([])
  expect(w.rows()).toEqual([PUSH])
})
