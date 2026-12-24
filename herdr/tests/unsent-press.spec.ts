import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'

import { SETTLED_MS } from '../../core/view/timing'
import { START_BY_MS } from '../src/out'
import type { PressQueue, Sent } from '../src/press-queue'
import { PressStart } from '../src/press-start'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import { allOf, hostTasks, writtenFiles } from './gpui-stand-in'
import { hostCall } from './host-tasks'
import { PAGES, buttonIn, nodeIn, openOn, pressesSent, sessionOf, withItem, type Panel } from './stopped-draws'

const ROW = 'd11'
const NOT_SENT = 'Not sent: Herdr was too busy to send this.'

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
  steps.isCounting = () => true
})
afterEach(() => {
  steps.stopAt = Infinity
  hostCall.isRunning = false
})

const queueOf = (panel: Panel): PressQueue => {
  const queue = panel.panel.scopes.provider.entryOf('herdr:local:s1')?.queue
  if (!queue) throw new Error('the session is not listed')
  return queue
}
const textsOf = (panel: Panel, row = ROW) =>
  allOf(nodeIn(panel.paint(), n => n.id === `row ${row}`, row)).flatMap(n => (n.text === undefined ? [] : [n.text]))

const rowAt = (panel: Panel): string => {
  panel.paint()
  const selected = panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
  if (!selected) throw new Error('no row is selected')
  return selected.id
}

const pass = async (panel: Panel, ms: number) => {
  later(ms)
  hostTasks().runWaiting(ms)
  await panel.settle()
  for (const _ of [1, 2]) {
    later(SETTLED_MS)
    panel.paint()
    await panel.settle()
  }
}

function wrapSend(queue: PressQueue, wrap: (send: () => Sent) => Sent) {
  const send = queue.send.bind(queue)
  queue.send = (...args) => {
    queue.send = send
    return wrap(() => send(...args))
  }
}

const stopNow = () => {
  steps.stopAt = steps.count + 1
  hostCall.isRunning = true
}
const STOPS: Record<string, (send: () => Sent) => Sent> = {
  'before it was taken': send => (stopNow(), send()),
  'before its task started': send => {
    const sent = send()
    stopNow()
    return sent
  },
}
const PRESSES = [
  { page: PAGES[0], by: 'key', key: 'e', label: 'Explain' },
  { page: PAGES[0], by: 'key', key: 'x', label: 'Dismiss' },
  { page: PAGES[0], by: 'click', key: 'e', label: 'Explain' },
  { page: PAGES[0], by: 'click', key: 'x', label: 'Dismiss' },
  { page: PAGES[1], by: 'key', key: 'x', label: 'Dismiss' },
  { page: PAGES[1], by: 'click', key: 'x', label: 'Dismiss' },
  { page: PAGES[2], by: 'key', key: 'x', label: 'Dismiss' },
]

for (const { page, by, key, label } of PRESSES)
  for (const [when, stop] of Object.entries(STOPS)) {
    if (!page) throw new Error('no such page')
    test(`${label} by ${by} on ${page.name} that Herdr stopped ${when} reads "Not sent", and can be pressed again`, async () => {
      const panel = await openOn(page.on)
      panel.press('j')
      const row = rowAt(panel)
      const press = async () => {
        if (rowAt(panel) !== row) panel.click(nodeIn(panel.paint(), n => n.id === `row ${row}`, row))
        const root = panel.paint()
        try {
          if (by === 'key') panel.press(key, root)
          else panel.click(buttonIn(root, row, label))
          await panel.settle()
        } catch (e) {
          expect(String(e)).toContain('interrupted')
        }
        steps.stopAt = Infinity
        hostCall.isRunning = false
      }
      const queue = queueOf(panel)
      wrapSend(queue, stop)
      await press()
      await pass(panel, START_BY_MS)

      expect(queue.outs).toHaveLength(0)
      expect(textsOf(panel, row)).toContain(NOT_SENT)
      expect(pressesSent()).toEqual([])

      later(SETTLED_MS)
      await press()
      await pass(panel, START_BY_MS)
      expect(pressesSent()).toHaveLength(1)
    })
  }

test('a press on the All page that Herdr stopped just after it went out never reads "Not sent" once applied', async () => {
  const panel = await openOn('all')
  const queue = queueOf(panel)
  wrapSend(queue, send => {
    const sent = send()
    if (sent.is === 'refused') return sent
    const finish: typeof sent.finish = (...args) => {
      const finished = sent.finish(...args)
      stopNow()
      return finished
    }
    return { ...sent, finish }
  })
  panel.press('x', panel.paint())
  await panel.settle()
  steps.stopAt = Infinity
  hostCall.isRunning = false
  expect(pressesSent()).toHaveLength(1)
  const id = queue.outs[0]?.pressId
  if (id === undefined) throw new Error('the press is not out')
  await panel.publish(sessionOf(panel), { lastPress: { id, outcome: 'applied' } })
  await pass(panel, START_BY_MS)

  expect(queue.outs).toHaveLength(0)
  expect(JSON.stringify(panel.panel.blocks)).not.toContain(NOT_SENT)
})

test('a press whose session left the list before its task started reads "Not sent"', () => {
  let check = () => {}
  const timer = { after: (_ms: number, fn: (cx: null) => void) => void (check = () => fn(null)) }
  const ended: boolean[] = []
  const press = { queue: undefined, sender: 'scoped' as const, uiPressId: 1, rowId: ROW }
  const start = new PressStart<null>(press, { timer }, (_cx, isNotSent) => ended.push(isNotSent))
  check()

  expect(ended).toEqual([true])
  expect(start.isOver).toBe(true)
})

for (const { seconds, isSent } of [
  { seconds: 4.9, isSent: true },
  { seconds: 5.1, isSent: false },
]) {
  const outcome = isSent ? 'is sent once and never reads' : 'is not sent and reads'
  test(`a press whose task starts ${seconds} seconds late ${outcome} "Not sent"`, async () => {
    const panel = await openOn('session')
    let start = () => {}
    const started = new Promise<void>(resolve => (start = resolve))
    wrapSend(queueOf(panel), send => {
      const sent = send()
      if (sent.is === 'refused') return sent
      return { ...sent, finish: (...args) => started.then(() => sent.finish(...args)) }
    })
    panel.press('e', panel.paint())
    await pass(panel, seconds * 1_000)
    start()
    await panel.settle()
    await pass(panel, START_BY_MS)

    expect(pressesSent()).toHaveLength(isSent ? 1 : 0)
    expect(textsOf(panel).includes(NOT_SENT)).toBe(!isSent)
  })
}

test('a press while a changed session file waits works out no page', async () => {
  const panel = await openOn('session')
  const root = panel.paint()
  const change = withItem(sessionOf(panel), 'd12', item => ({ ...item, title: 'Changed' }))
  await panel.publish(change)
  steps.count = 0
  panel.press('e', root)

  expect(steps.count).toBeLessThan(5_000)
  await panel.settle()
  expect(pressesSent()).toHaveLength(1)
})
