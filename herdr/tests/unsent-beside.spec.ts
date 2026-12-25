import './gpui-stand-in'
import { afterEach, expect, test } from 'bun:test'

import { finishedResult } from '../../core/runtime/press-effects'
import { pendingResult } from '../../core/view/pressed'
import { SETTLED_MS } from '../../core/view/timing'
import type { QueueIo } from '../src/queue-io'
import { PressQueue } from '../src/press-queue'
import { GIVE_UP_MS, NEVER_STARTED, besideUnsent, neverStartedLine } from '../src/out'
import { toAll } from './agents'
import { fakeIo, opts, rowId, target } from './queue-fixtures'
import { PAGES, buttonIn, nodeIn, openOn, sessionOf, type PageOn, type Panel } from './stopped-draws'
import {
  ROW,
  STOPS,
  drawFrames,
  later,
  linesTold,
  openReply,
  pass,
  queueOf,
  rowAt,
  runStopped,
  startEachTestFresh,
  stopBeforeTaken,
  textsOf,
  untilChecked,
  withFreshPr,
  wrapSend,
} from './stopped-presses'

startEachTestFresh()

const UNSENT = `Reply not sent: ${NEVER_STARTED}`
const WHY = 'This changed before your press'

async function withStoppedReply(on: PageOn, row: string, stop: (typeof STOPS)[string]): Promise<Panel> {
  const panel = await openOn(on)
  if (on === 'all') panel.panel.scopes.all.expandedFolds.add('all-finds')
  if (rowAt(panel) !== row) panel.click(nodeIn(panel.paint(), n => n.id === `row ${row}`, row))
  await pass(panel, SETTLED_MS)
  await openReply(panel, row)
  const root = panel.paint()
  wrapSend(queueOf(panel), stop)
  await runStopped(panel, () => panel.click(buttonIn(root, row, 'Send')))
  await drawFrames(panel)
  return panel
}

let restoreWrite = () => {}
afterEach(() => restoreWrite())

function writeAs(panel: Panel, write: QueueIo['write']) {
  const { io } = queueOf(panel) as unknown as { io: QueueIo }
  const was = io.write
  io.write = write
  restoreWrite = () => void (io.write = was)
}

async function flick(panel: Panel, row: string) {
  panel.click(buttonIn(panel.paint(), row, 'Flick'))
  await drawFrames(panel)
}

async function flickRefused(panel: Panel, row: string) {
  await flick(panel, row)
  const id = queueOf(panel).outs.at(-1)?.pressId
  if (id === undefined) throw new Error('the answer is not out')
  return async () => {
    await panel.publish(sessionOf(panel), { lastPress: { id, outcome: 'refused', why: WHY } })
    await drawFrames(panel)
  }
}

async function flickUnwritten(panel: Panel, row: string) {
  let fail = () => {}
  writeAs(panel, () => new Promise(resolve => (fail = () => resolve('disk full'))))
  await flick(panel, row)
  return async () => {
    restoreWrite()
    fail()
    await panel.settle()
    await drawFrames(panel)
  }
}

const FAILURES = {
  'that the host refused': [flickRefused, WHY],
  'whose file was not written': [flickUnwritten, 'disk full'],
} as const

for (const { name, on, idOf } of PAGES)
  for (const [how, [flickFailed, why]] of Object.entries(FAILURES))
    for (const isFailedFirst of [true, false])
      test(`a reply on ${name} stopped before it was taken shows beside an answer ${how} ${isFailedFirst ? 'before' : 'after'} the reply's check`, async () => {
        const row = idOf(ROW)
        const panel = await withStoppedReply(on, row, stopBeforeTaken)
        const fail = await flickFailed(panel, row)
        if (isFailedFirst) await fail()
        await untilChecked(panel)
        if (!isFailedFirst) await fail()

        const told = textsOf(panel, row).filter(t => t?.includes(UNSENT))
        expect(told).toHaveLength(1)
        expect(told[0]).toMatch(new RegExp(`${why}.* · ${UNSENT}$`))
      })

for (const { name, on, idOf } of PAGES)
  test(`a reply on ${name} shows beside an answer that Herdr stopped too, and both go at the next press`, async () => {
    const row = idOf(ROW)
    const panel = await withStoppedReply(on, row, stopBeforeTaken)
    const root = panel.paint()
    wrapSend(queueOf(panel), stopBeforeTaken)
    await runStopped(panel, () => panel.click(buttonIn(root, row, 'Flick')))
    await untilChecked(panel)
    await drawFrames(panel)
    expect(textsOf(panel, row)).toContain(`Not sent: ${NEVER_STARTED} · ${UNSENT}`)

    await flick(panel, row)
    expect(JSON.stringify(panel.panel.blocks)).not.toContain(NEVER_STARTED)
    expect(queueOf(panel).lines).toEqual({})
  })

test('a reply on the All page shows beside a Fix whose remote write was not confirmed', async () => {
  const row = 'scoped:herdr:local:s1/d23'
  const panel = await withStoppedReply('all', row, stopBeforeTaken)
  writeAs(panel, async () => ({ unsure: 'ssh timeout' }))
  panel.click(buttonIn(panel.paint(), row, 'Fix'))
  await drawFrames(panel)
  restoreWrite()
  await untilChecked(panel)
  later(GIVE_UP_MS)
  await panel.publish(sessionOf(panel))
  await drawFrames(panel)

  expect(textsOf(panel, row)).toContain(`Remote host did not confirm write. · ${UNSENT}`)
})

test('the row of a Merge that Herdr stopped shows on the All page how an Open PR pressed there went', async () => {
  const panel = await openOn('session')
  panel.click(nodeIn(panel.paint(), n => n.id === 'tab prs', 'the PRs tab'))
  await panel.publish(withFreshPr(sessionOf(panel)))
  await drawFrames(panel)
  const merge = nodeIn(panel.paint(), n => n.id === 'button acme/visor#29 0', 'Merge')
  wrapSend(queueOf(panel), stopBeforeTaken)
  await runStopped(panel, () => panel.click(merge))
  await untilChecked(panel)
  panel.panel.scopes.all.expandedFolds.add('all-prs')
  toAll(panel)
  await drawFrames(panel)
  const lineOf = () => {
    panel.paint()
    const pr = panel.panel.blocks.find(b => b.kind === 'pr' && b.id.endsWith('pr:acme/visor#29'))
    return JSON.stringify(pr)
  }
  expect(lineOf()).toContain(`Merge not sent: ${NEVER_STARTED}`)

  panel.click(nodeIn(panel.paint(), n => n.id === 'button herdr:local:s1/pr:acme/visor#29 pr-open', 'Open PR'))
  await panel.settle()
  expect(lineOf()).toContain('✓ Opened PR #29')
})

test('a press whose file was not written leaves its row to a press made after it that is still out', async () => {
  const { io } = fakeIo({ write: async () => 'disk full' })
  const queue = new PressQueue(io)
  const older = queue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1))
  const newer = queue.send(target, { action: 'done', id: rowId }, opts('Done', 'local', 2))
  if (older.is !== 'sent' || newer.is !== 'sent') throw new Error('refused')
  await older.finish(
    async (_effects, pending) => pending,
    () => {},
  )
  expect([queue.outs.map(o => o.uiPressId), queue.lines]).toEqual([[2], {}])

  await newer.finish(
    async (_effects, pending) => pending,
    () => {},
  )
  expect([queue.outs, queue.lines[rowId]?.text]).toEqual([[], 'Not applied: disk full'])
})

test('a reply that Herdr stopped is named in the banner of the page the person went to since', async () => {
  const panel = await withStoppedReply('session', ROW, stopBeforeTaken)
  toAll(panel)
  await untilChecked(panel)

  expect(linesTold(panel).map(n => n.text)).toEqual([UNSENT, UNSENT])
})

test('a line that says a press went well gives way to one that says a reply was not sent', () => {
  const unsent = neverStartedLine({ action: 'type', id: ROW, text: 'Ship it' })
  const effect = { kind: 'open', target: 'plan.md', name: 'plan.md' } as const
  const result = finishedResult(pendingResult([effect], 1000), [null], 2000)
  const done = { text: '✓ Opened plan.md', tone: 'muted', source: { is: 'local', result } } as const

  expect(besideUnsent(done, unsent).text).toBe(UNSENT)
})
