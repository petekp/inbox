import { afterEach, beforeEach, expect, setSystemTime } from 'bun:test'

import { SETTLED_MS } from '../../core/view/timing'
import type { Session } from '../../types'
import { NEVER_STARTED, START_BY_MS } from '../src/out'
import type { PressQueue, Sent } from '../src/press-queue'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import { allOf, hostTasks, typeIn, writtenFiles } from './gpui-stand-in'
import { hostCall } from './host-tasks'
import { buttonIn, nodeIn, type Panel } from './stopped-draws'

export const ROW = 'd11'
export const NOT_SENT = `Not sent: ${NEVER_STARTED}`
export const notSentTextOf = (label: string) => (label === 'Explain' ? NOT_SENT : `${label} not sent: ${NEVER_STARTED}`)

let clock = NOW
export const later = (ms: number) => setSystemTime(new Date((clock += ms)))

export function startEachTestFresh(): void {
  beforeEach(() => {
    later(SETTLED_MS)
    writtenFiles.length = 0
    steps.isCounting = () => true
  })
  afterEach(() => {
    steps.stopAt = Infinity
    hostCall.isRunning = false
  })
}

export const queueOf = (panel: Panel): PressQueue => {
  const queue = panel.panel.scopes.provider.entryOf('herdr:local:s1')?.queue
  if (!queue) throw new Error('the session is not listed')
  return queue
}
export const textsOf = (panel: Panel, row = ROW) =>
  allOf(nodeIn(panel.paint(), n => n.id === `row ${row}`, row)).flatMap(n => (n.text === undefined ? [] : [n.text]))

export const fieldOn = (panel: Panel) => {
  const { input } = panel.panel
  if (input === null) throw new Error('no reply field is open')
  return input.state as unknown as { submit(): void }
}
export const openReply = async (panel: Panel, row: string) => {
  panel.click(buttonIn(panel.paint(), row, 'Reply'))
  await pass(panel, SETTLED_MS)
  typeIn(fieldOn(panel), 'Ship it')
}
export const runStopped = async (panel: Panel, press: () => void) => {
  try {
    press()
    await panel.settle()
  } catch (e) {
    expect(String(e)).toContain('interrupted')
  }
  steps.stopAt = Infinity
  steps.isCounting = () => true
  hostCall.isRunning = false
}

export const rowAt = (panel: Panel): string => {
  panel.paint()
  const selected = panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
  if (!selected) throw new Error('no row is selected')
  return selected.id
}

export const pass = async (panel: Panel, ms: number) => {
  later(ms)
  hostTasks().runWaiting(ms)
  await panel.settle()
  for (const _ of [1, 2]) {
    later(SETTLED_MS)
    panel.paint()
    await panel.settle()
  }
}

export const FRAMES = 4
export const FRAME_MS = 300
export const drawFrames = async (panel: Panel) => {
  for (let i = 0; i < FRAMES; i++) {
    later(FRAME_MS)
    panel.paint()
    await panel.settle()
  }
}

export const untilChecked = async (panel: Panel) => {
  await drawFrames(panel)
  later(START_BY_MS)
  hostTasks().runWaiting(START_BY_MS)
  await panel.settle()
}
export const linesTold = (panel: Panel) => allOf(panel.paint()).filter(n => n.text?.includes(NEVER_STARTED))

export const withFreshPr = (session: Session): Session => {
  const pr = session.prViews.views['acme/visor#29']
  if (!pr) throw new Error('the sample has no PR 29')
  const views = { ...session.prViews.views, [pr.ref]: { ...pr, fetchedAt: clock } }
  return { ...session, prViews: { ...session.prViews, views } }
}

export function wrapSend(queue: PressQueue, wrap: (send: () => Sent) => Sent) {
  const send = queue.send.bind(queue)
  queue.send = (...args) => {
    queue.send = send
    return wrap(() => send(...args))
  }
}

export const stopNow = () => {
  steps.stopAt = steps.count + 1
  hostCall.isRunning = true
}
export const stopBeforeTaken = (send: () => Sent): Sent => (stopNow(), send())
export const STOPS: Record<string, (send: () => Sent) => Sent> = {
  'before it was taken': stopBeforeTaken,
  'before its task started': send => {
    const sent = send()
    stopNow()
    return sent
  },
}
