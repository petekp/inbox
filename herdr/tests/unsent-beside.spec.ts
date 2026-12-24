import './gpui-stand-in'
import { expect, test } from 'bun:test'

import { SETTLED_MS } from '../../core/view/timing'
import type { QueueIo } from '../src/queue-io'
import { NEVER_STARTED, besideUnsent, neverStartedLine } from '../src/out'
import { PAGES, buttonIn, nodeIn, openOn, sessionOf, type PageOn, type Panel } from './stopped-draws'
import {
  ROW,
  STOPS,
  drawFrames,
  openReply,
  pass,
  queueOf,
  rowAt,
  runStopped,
  startEachTestFresh,
  stopBeforeTaken,
  textsOf,
  untilChecked,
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

function writeAs(panel: Panel, write: QueueIo['write']): () => void {
  const { io } = queueOf(panel) as unknown as { io: QueueIo }
  const was = io.write
  io.write = write
  return () => void (io.write = was)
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
  const restoreWrite = writeAs(panel, () => new Promise(resolve => (fail = () => resolve('disk full'))))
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
  for (const [when, stop] of Object.entries(STOPS))
    for (const [how, [flickFailed, why]] of Object.entries(FAILURES))
      for (const isFailedFirst of [true, false])
        test(`a reply on ${name} stopped ${when} shows beside an answer ${how} ${isFailedFirst ? 'before' : 'after'} the reply's check`, async () => {
          const row = idOf(ROW)
          const panel = await withStoppedReply(on, row, stop)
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
  const restoreWrite = writeAs(panel, async () => ({ unsure: 'ssh timeout' }))
  panel.click(buttonIn(panel.paint(), row, 'Fix'))
  await drawFrames(panel)
  restoreWrite()
  await untilChecked(panel)

  expect(textsOf(panel, row)).toContain(`Remote host did not confirm write. · ${UNSENT}`)
})

test('a line that says a press went well gives way to one that says a reply was not sent', () => {
  const unsent = neverStartedLine({ action: 'type', id: ROW, text: 'Ship it' })
  const done = { text: '✓ Opened plan.md', tone: 'done', source: unsent.source } as const

  expect(besideUnsent(done, unsent).text).toBe(UNSENT)
})
