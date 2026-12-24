import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'

import { SETTLED_MS } from '../../core/view/timing'
import { START_BY_MS } from '../src/out'
import type { PressQueue } from '../src/press-queue'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import { allOf, hostTasks, writtenFiles } from './gpui-stand-in'
import { hostCall } from './host-tasks'
import { buttonIn, nodeIn, openOn, pressesSent, type Panel } from './stopped-draws'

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

const queueOf = (panel: Panel): PressQueue => panel.panel.page.queue
const textsOf = (panel: Panel) =>
  allOf(nodeIn(panel.paint(), n => n.id === `row ${ROW}`, ROW)).flatMap(n => (n.text === undefined ? [] : [n.text]))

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

function wrapSend(queue: PressQueue, wrap: (sent: ReturnType<PressQueue['send']>) => ReturnType<PressQueue['send']>) {
  const send = queue.send.bind(queue)
  queue.send = (...args) => {
    queue.send = send
    return wrap(send(...args))
  }
}

const BUTTONS = [
  { key: 'e', label: 'Explain' },
  { key: 'x', label: 'Dismiss' },
]
for (const { key, label } of BUTTONS)
  for (const by of ['key', 'click']) {
    test(`${label} by ${by} that Herdr stopped before it was sent reads "Not sent", and can be pressed again`, async () => {
      const panel = await openOn('session')
      const press = () => {
        const root = panel.paint()
        if (by === 'key') panel.press(key, root)
        else panel.click(buttonIn(root, ROW, label))
      }
      wrapSend(queueOf(panel), sent => {
        steps.stopAt = steps.count + 1
        hostCall.isRunning = true
        return sent
      })
      expect(press).toThrow('interrupted')
      hostCall.isRunning = false
      await pass(panel, START_BY_MS)

      expect(queueOf(panel).outs).toHaveLength(0)
      expect(textsOf(panel)).toContain(NOT_SENT)
      expect(pressesSent()).toEqual([])

      later(SETTLED_MS)
      press()
      await panel.settle()
      await pass(panel, START_BY_MS)
      expect(pressesSent()).toHaveLength(1)
    })
  }

for (const { seconds, isSent } of [
  { seconds: 4.9, isSent: true },
  { seconds: 5.1, isSent: false },
]) {
  const outcome = isSent ? 'is sent once and never reads' : 'is not sent and reads'
  test(`a press whose task starts ${seconds} seconds late ${outcome} "Not sent"`, async () => {
    const panel = await openOn('session')
    let start = () => {}
    const started = new Promise<void>(resolve => (start = resolve))
    wrapSend(queueOf(panel), sent =>
      sent.is === 'refused' ? sent : { ...sent, finish: (...args) => started.then(() => sent.finish(...args)) },
    )
    panel.press('e', panel.paint())
    await pass(panel, seconds * 1_000)
    start()
    await panel.settle()
    await pass(panel, START_BY_MS)

    expect(pressesSent()).toHaveLength(isSent ? 1 : 0)
    expect(textsOf(panel).includes(NOT_SENT)).toBe(!isSent)
  })
}
