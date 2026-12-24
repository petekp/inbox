import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'

import { SETTLED_MS } from '../../core/view/timing'
import type { Session } from '../../types'
import { NEVER_STARTED, START_BY_MS } from '../src/out'
import type { PressQueue, Sent } from '../src/press-queue'
import { PressStart } from '../src/press-start'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import { allOf, hostTasks, typeIn, writtenFiles } from './gpui-stand-in'
import { hostCall } from './host-tasks'
import { PAGES, buttonIn, nodeIn, openOn, pressesSent, sessionOf, withItem, type Panel } from './stopped-draws'

const ROW = 'd11'
const NOT_SENT = `Not sent: ${NEVER_STARTED}`
const notSentTextOf = (label: string) => (label === 'Explain' ? NOT_SENT : `${label} not sent: ${NEVER_STARTED}`)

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

const fieldOn = (panel: Panel) => {
  const { input } = panel.panel
  if (input === null) throw new Error('no reply field is open')
  return input.state as unknown as { submit(): void }
}
const openReply = async (panel: Panel, row: string) => {
  panel.click(buttonIn(panel.paint(), row, 'Reply'))
  await pass(panel, SETTLED_MS)
  typeIn(fieldOn(panel), 'Ship it')
}
const runStopped = async (panel: Panel, press: () => void) => {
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

const FRAMES = 4
const FRAME_MS = 300
const drawFrames = async (panel: Panel) => {
  for (let i = 0; i < FRAMES; i++) {
    later(FRAME_MS)
    panel.paint()
    await panel.settle()
  }
}

const untilChecked = async (panel: Panel) => {
  await drawFrames(panel)
  later(START_BY_MS)
  hostTasks().runWaiting(START_BY_MS)
  await panel.settle()
}
const linesTold = (panel: Panel) => allOf(panel.paint()).filter(n => n.text?.includes(NEVER_STARTED))

const withFreshPr = (session: Session): Session => {
  const pr = session.prViews.views['acme/visor#29']
  if (!pr) throw new Error('the sample has no PR 29')
  const views = { ...session.prViews.views, [pr.ref]: { ...pr, fetchedAt: clock } }
  return { ...session, prViews: { ...session.prViews, views } }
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

for (const by of ['key', 'click'])
  for (const [when, stop] of Object.entries(STOPS))
    test(`Undo by ${by} on a session page that Herdr stopped ${when} says why and sends no Undo`, async () => {
      const panel = await openOn('session')
      if (rowAt(panel) !== ROW) panel.click(nodeIn(panel.paint(), n => n.id === `row ${ROW}`, ROW))
      await pass(panel, SETTLED_MS)
      panel.press('x', panel.paint())
      await drawFrames(panel)
      const root = panel.paint()
      const undo = buttonIn(root, ROW, 'Undo')
      wrapSend(queueOf(panel), stop)
      await runStopped(panel, () => (by === 'key' ? panel.press('u', root) : panel.click(undo)))
      await untilChecked(panel)

      expect(queueOf(panel).outs.map(o => o.action)).not.toContain('undo')
      expect(linesTold(panel)).toHaveLength(1)
      expect(pressesSent()).toMatchObject([{ press: { action: 'dismiss' } }])
    })

for (const [when, stop] of Object.entries(STOPS))
  test(`a click on Merge that Herdr stopped ${when} reads "Not sent", and can be pressed again`, async () => {
    const panel = await openOn('session')
    panel.click(nodeIn(panel.paint(), n => n.id === 'tab prs', 'the PRs tab'))
    const merge = async () => {
      await panel.publish(withFreshPr(sessionOf(panel)))
      await drawFrames(panel)
      const button = nodeIn(panel.paint(), n => n.label === 'Merge', 'Merge')
      return runStopped(panel, () => panel.click(button))
    }
    wrapSend(queueOf(panel), stop)
    await merge()
    await pass(panel, START_BY_MS)

    expect(queueOf(panel).outs).toHaveLength(0)
    expect(allOf(panel.paint()).map(n => n.text)).toContain(notSentTextOf('Merge'))
    expect(pressesSent()).toEqual([])

    await merge()
    await pass(panel, START_BY_MS)
    expect(pressesSent()).toMatchObject([{ press: { action: 'pr-merge' } }])
  })

for (const { page, by, label } of [
  { page: PAGES[1], by: 'key', label: 'Dismiss' },
  { page: PAGES[1], by: 'click', label: 'Flick' },
  { page: PAGES[1], by: 'key', label: 'Reply' },
  { page: PAGES[2], by: 'click', label: 'Dismiss' },
  { page: PAGES[2], by: 'key', label: 'Flick' },
  { page: PAGES[2], by: 'click', label: 'Reply' },
]) {
  if (!page) throw new Error('no such page')
  test(`${label} by ${by} on ${page.name}, pressed again 2 seconds after Herdr stopped it, never reads "Not sent"`, async () => {
    const panel = await openOn(page.on)
    const row = page.idOf(ROW)
    if (rowAt(panel) !== row) panel.click(nodeIn(panel.paint(), n => n.id === `row ${row}`, row))
    await pass(panel, SETTLED_MS)
    if (label === 'Reply') await openReply(panel, row)
    const press = () => {
      const root = panel.paint()
      return runStopped(panel, () => {
        if (label === 'Reply' && by === 'key') fieldOn(panel).submit()
        else if (by === 'key') panel.press(label === 'Flick' ? 'b' : 'x', root)
        else panel.click(buttonIn(root, row, label === 'Reply' ? 'Send' : label))
      })
    }
    wrapSend(queueOf(panel), send => (stopNow(), send()))
    await press()
    expect(pressesSent()).toEqual([])
    await pass(panel, 2_000)
    if (label === 'Reply' && panel.panel.input === null) {
      panel.click(buttonIn(panel.paint(), row, 'Reply'))
      await pass(panel, 0)
    }
    await press()
    expect(pressesSent()).toHaveLength(1)
    await untilChecked(panel)

    expect(linesTold(panel)).toHaveLength(0)
    expect(JSON.stringify(panel.panel.blocks)).not.toContain(NEVER_STARTED)
    expect(JSON.stringify(queueOf(panel).lines)).not.toContain(NEVER_STARTED)
    expect(pressesSent()).toHaveLength(1)
  })
}

for (const { name, on, idOf } of PAGES)
  for (const [when, stop] of Object.entries(STOPS))
    test(`a reply on ${name} that Herdr stopped ${when} reads "Not sent" though the person answered its row since`, async () => {
      const panel = await openOn(on)
      const row = idOf(ROW)
      if (rowAt(panel) !== row) panel.click(nodeIn(panel.paint(), n => n.id === `row ${row}`, row))
      await pass(panel, SETTLED_MS)
      await openReply(panel, row)
      const root = panel.paint()
      wrapSend(queueOf(panel), stop)
      await runStopped(panel, () => panel.click(buttonIn(root, row, 'Send')))
      await drawFrames(panel)
      panel.click(buttonIn(panel.paint(), row, 'Flick'))
      await untilChecked(panel)

      expect(pressesSent()).toMatchObject([{ press: { action: 'answer' } }])
      expect(linesTold(panel)).toHaveLength(1)
    })

for (const { name, on, idOf } of PAGES)
  for (const isRefusedFirst of [true, false])
    test(`a reply on ${name} that Herdr stopped shows beside a refusal that came ${isRefusedFirst ? 'before' : 'after'} its check`, async () => {
      const panel = await openOn(on)
      const row = idOf(ROW)
      if (rowAt(panel) !== row) panel.click(nodeIn(panel.paint(), n => n.id === `row ${row}`, row))
      await pass(panel, SETTLED_MS)
      await openReply(panel, row)
      const root = panel.paint()
      wrapSend(queueOf(panel), send => (stopNow(), send()))
      await runStopped(panel, () => panel.click(buttonIn(root, row, 'Send')))
      await drawFrames(panel)
      panel.click(buttonIn(panel.paint(), row, 'Flick'))
      await drawFrames(panel)
      const id = queueOf(panel).outs[0]?.pressId
      if (id === undefined) throw new Error('the answer is not out')
      const why = 'This changed before your press'
      const refuse = async () => {
        await panel.publish(sessionOf(panel), { lastPress: { id, outcome: 'refused', why } })
        await drawFrames(panel)
      }
      if (isRefusedFirst) await refuse()
      await untilChecked(panel)
      if (!isRefusedFirst) await refuse()

      expect(textsOf(panel, row)).toContain(`${why} · Reply not sent: ${NEVER_STARTED}`)
    })

test('Merge that Herdr stopped reads "Not sent" though the person opened the PR since', async () => {
  const panel = await openOn('session')
  panel.click(nodeIn(panel.paint(), n => n.id === 'tab prs', 'the PRs tab'))
  await panel.publish(withFreshPr(sessionOf(panel)))
  await drawFrames(panel)
  const root = panel.paint()
  const merge = nodeIn(root, n => n.id === 'button acme/visor#29 0', 'Merge')
  wrapSend(queueOf(panel), STOPS['before its task started'] ?? (send => send()))
  await runStopped(panel, () => panel.click(merge))
  await drawFrames(panel)
  panel.click(nodeIn(panel.paint(), n => n.id === 'button acme/visor#29 1', 'Open PR'))
  await untilChecked(panel)
  await drawFrames(panel)
  expect(linesTold(panel)).toHaveLength(1)

  const id = queueOf(panel).outs[0]?.pressId
  if (id === undefined) throw new Error('no press on the PR is out')
  await panel.publish(sessionOf(panel), { lastPress: { id, outcome: 'applied' } })
  await drawFrames(panel)

  expect(queueOf(panel).outs).toHaveLength(0)
  expect(linesTold(panel)).toHaveLength(1)
})

for (const { label, key } of [
  { label: 'Dismiss', key: 'x' },
  { label: 'Flick', key: 'b' },
])
  test(`${label} that Herdr stopped on a session page and the person made again on the All page never reads "Not sent"`, async () => {
    const panel = await openOn('session')
    if (rowAt(panel) !== ROW) panel.click(nodeIn(panel.paint(), n => n.id === `row ${ROW}`, ROW))
    await pass(panel, SETTLED_MS)
    const root = panel.paint()
    wrapSend(queueOf(panel), send => (stopNow(), send()))
    await runStopped(panel, () => panel.press(key, root))
    expect(pressesSent()).toEqual([])
    panel.press('backspace', panel.paint())
    await drawFrames(panel)
    const onAll = PAGES[1]?.idOf(ROW) ?? ''
    if (rowAt(panel) !== onAll) panel.click(nodeIn(panel.paint(), n => n.id === `row ${onAll}`, onAll))
    await drawFrames(panel)
    panel.click(buttonIn(panel.paint(), onAll, label))
    await panel.settle()
    expect(pressesSent()).toHaveLength(1)
    await untilChecked(panel)
    expect(linesTold(panel)).toHaveLength(0)

    panel.press('enter', panel.paint())
    await drawFrames(panel)
    expect(panel.panel.pages.list).toBe(null)
    expect(linesTold(panel)).toHaveLength(0)
    expect(pressesSent()).toHaveLength(1)
  })

test('a press whose task starts after the person made another on its row on the All page says nothing', async () => {
  const panel = await openOn('session')
  if (rowAt(panel) !== ROW) panel.click(nodeIn(panel.paint(), n => n.id === `row ${ROW}`, ROW))
  await pass(panel, SETTLED_MS)
  let start = () => {}
  const started = new Promise<void>(resolve => (start = resolve))
  wrapSend(queueOf(panel), send => {
    const sent = send()
    if (sent.is === 'refused') return sent
    return { ...sent, finish: (...args) => started.then(() => sent.finish(...args)) }
  })
  panel.press('e', panel.paint())
  panel.press('backspace', panel.paint())
  await drawFrames(panel)
  const onAll = PAGES[1]?.idOf(ROW) ?? ''
  if (rowAt(panel) !== onAll) panel.click(nodeIn(panel.paint(), n => n.id === `row ${onAll}`, onAll))
  await drawFrames(panel)
  panel.click(buttonIn(panel.paint(), onAll, 'Dismiss'))
  await untilChecked(panel)
  start()
  await panel.settle()

  expect(linesTold(panel)).toHaveLength(0)
  expect(pressesSent()).toMatchObject([{ press: { action: 'dismiss' } }])
})

for (const label of ['Explain', 'Reply'])
  for (const by of ['key', 'click'])
    test(`${label} by ${by} on a session page that Herdr stopped once its button was out reads "Not sent", and can be pressed again`, async () => {
      const panel = await openOn('session')
      if (rowAt(panel) !== ROW) panel.click(nodeIn(panel.paint(), n => n.id === `row ${ROW}`, ROW))
      await pass(panel, SETTLED_MS)
      if (label === 'Reply') await openReply(panel, ROW)
      const press = () => {
        const root = panel.paint()
        return runStopped(panel, () => {
          if (by === 'click') panel.click(buttonIn(root, ROW, label === 'Reply' ? 'Send' : label))
          else if (label === 'Reply') fieldOn(panel).submit()
          else panel.press('e', root)
        })
      }
      steps.isCounting = () => {
        const isOut = Object.keys(panel.panel.page.ui.pressesOut).length > 0
        if (isOut) hostCall.isRunning = true
        return isOut
      }
      steps.stopAt = steps.count + 1
      await press()
      expect(pressesSent()).toEqual([])
      await pass(panel, START_BY_MS)
      expect(textsOf(panel)).toContain(notSentTextOf(label))

      if (label === 'Reply') expect(panel.panel.input?.state.value()).toBe('Ship it')
      await press()
      expect(pressesSent()).toHaveLength(1)
    })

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
  expect(JSON.stringify(panel.panel.blocks)).not.toContain(NEVER_STARTED)
})

test('a press whose session left the list before its task started reads "Not sent"', () => {
  let check = () => {}
  const timer = { after: (_ms: number, fn: (cx: null) => void) => void (check = () => fn(null)) }
  const ended: string[] = []
  const press = {
    queue: undefined,
    sender: 'scoped' as const,
    uiPressId: 1,
    press: { action: 'explain' as const, id: ROW },
  }
  const start = new PressStart<null>(press, { timer }, (_cx, end) => ended.push(end))
  check()

  expect(ended).toEqual(['not-sent'])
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
