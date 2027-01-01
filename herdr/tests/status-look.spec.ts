import './gpui-stand-in'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { pressFolder } from '../../core/remote/herdr'
import { pressFile } from '../../core/remote/herdr-press-file'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import type { StatusDrawn } from '../src/status-look'
import { PANEL_LABEL } from '../../core/remote/herdr-labels'
import { allOf, copyPlace, focusTerminal, openPanel, writtenFiles } from './gpui-stand-in'

const { isPaneShown, isTabInFront, ownPaneId, statusPlaced, inViewAt, StatusLook, writeLook } =
  await import('../src/status-look')
const { EDGE, END_SPACE, LINE_HEIGHT } = await import('../src/paint-theme')
const { tabBlocks } = await import('../src/draw')
const { NOW, demoScreen, uiOn } = await import('./fixtures')

const BLOCK_HEIGHT = 40
const SHOWN_WORK = ['c3', 'm2', 'm3', 'm5', 's5']

afterEach(() => setSystemTime())

function demoPlaced(room: number) {
  const screen = demoScreen()
  const blocks = tabBlocks(screen, uiOn('overview'))
  const placed = statusPlaced(blocks, () => BLOCK_HEIGHT, screen.view.steps, room)
  if (!placed) throw new Error('the demo Status has no places')

  return placed
}

test('every step, and the work under one, counts as on screen when the whole list fits between the edge fades', () => {
  const placed = demoPlaced(100_000)
  expect(inViewAt({ ...placed, room: placed.height }, 0).sort()).toEqual(SHOWN_WORK)
})

test('in a list that scrolls, the rows whose first line lies between the edge fades at the current scroll count', () => {
  const room = 250
  const lastTop = 200 + room - LINE_HEIGHT
  const rows = [0, 199, 200, lastTop, lastTop + 1].map((top, i) => ({ top, work: [`s${i}`] }))
  expect(inViewAt({ rows, height: 1_000, room }, 200)).toEqual(['s2', 's3'])
  expect(inViewAt({ rows, height: 1_000, room }, 0)).toEqual(['s0', 's1', 's2'])
})

test('the Status rows have no places until every drawn block has a measured height', () => {
  const screen = demoScreen()
  const blocks = tabBlocks(screen, uiOn('overview'))
  const last = blocks.at(-1)!.id
  expect(statusPlaced(blocks, id => (id === last ? undefined : 40), screen.view.steps, 500)).toBeNull()
})

const panes = [
  { pane: 'p-inbox', tab: 'tab1', zoomed: false },
  { pane: 'p-agent', tab: 'tab1', zoomed: false },
]
const spacesWith = (tab: { active: boolean; zoomed: boolean }, isSpaceShown = true) => [
  { active: isSpaceShown, tabs: [{ id: 'tab1', ...tab }] },
]

test('the pane counts as shown only while its window has focus and its tab shows with no other pane zoomed', () => {
  const shownTab = spacesWith({ active: true, zoomed: false })
  expect(isPaneShown('p-inbox', panes, shownTab, { active: true })).toBe(true)
  expect(isPaneShown('p-inbox', panes, shownTab, { active: false })).toBe(false)
  expect(isPaneShown('p-inbox', panes, spacesWith({ active: false, zoomed: false }), { active: true })).toBe(false)
  expect(isPaneShown('p-inbox', panes, spacesWith({ active: true, zoomed: false }, false), { active: true })).toBe(
    false,
  )
  expect(isPaneShown('p-inbox', panes, spacesWith({ active: true, zoomed: true }), { active: true })).toBe(false)
  const zoomedInbox = panes.map(p => ({ ...p, zoomed: p.pane === 'p-inbox' }))
  expect(isPaneShown('p-inbox', zoomedInbox, spacesWith({ active: true, zoomed: true }), { active: true })).toBe(true)
  expect(isPaneShown('p-inbox', panes, shownTab, null)).toBe(false)
  expect(isPaneShown(undefined, panes, shownTab, { active: true })).toBe(false)
  expect(isPaneShown(undefined, panes, shownTab, { active: true }, 'tab1')).toBe(true)
  expect(isPaneShown(undefined, panes, spacesWith({ active: false, zoomed: false }), { active: true }, 'tab1')).toBe(
    false,
  )
  expect(isPaneShown(undefined, panes, shownTab, null, 'tab1')).toBe(false)
})

test('the tab of a pane counts as in front whichever pane is zoomed in it', () => {
  expect(isTabInFront('p-inbox', panes, spacesWith({ active: true, zoomed: true }))).toBe(true)
  expect(isTabInFront('p-inbox', panes, spacesWith({ active: false, zoomed: false }))).toBe(false)
})

test('a split panel finds its own pane whichever terminal in the tab it follows', () => {
  const terminals: { address: string; labels: Record<string, string> }[] = [
    { address: 't1', labels: { 'inbox.panel': 'p-inbox' } },
    { address: 't2', labels: { 'inbox.session': 's2' } },
  ]
  const onePanel = [
    { pane: 'p-t1', tab: 'tab1', mod: null },
    { pane: 'p-inbox', tab: 'tab1', mod: 'inbox' },
    { pane: 'p-other', tab: 'tab2', mod: 'inbox' },
  ]
  const noProps = { isBeside: false, current: undefined }
  expect(ownPaneId(undefined, onePanel, 'tab1', terminals, 't1', noProps)).toBe('p-inbox')
  expect(ownPaneId(undefined, onePanel, 'tab1', terminals, 't2', noProps)).toBe('p-inbox')
  expect(ownPaneId('p-header', onePanel, 'tab1', terminals, 't2', noProps)).toBe('p-header')
  const twoPanels = [...onePanel, { pane: 'p-second', tab: 'tab1', mod: 'inbox' }]
  expect(ownPaneId(undefined, twoPanels, 'tab1', terminals, 't1', noProps)).toBe('p-inbox')
  expect(ownPaneId(undefined, twoPanels, 'tab1', terminals, 't2', noProps)).toBeUndefined()
})

const LOOK_PLACE = {
  appHome: () => '/app',
  io: { random: () => 0.5, write: async () => null, wake: async () => undefined },
}
const hostOf = (sessionId: string) => ({ sessionId, terminal: `t-${sessionId}`, place: LOOK_PLACE })

const drawnOf = (sessionId: string, placed: StatusDrawn['placed'], writtenAt = NOW + 100_000): StatusDrawn => ({
  ...hostOf(sessionId),
  writtenAt,
  placed,
})

const fitting = { rows: [{ top: 0, work: ['a'] }], height: 40, room: 400 }

function checksEverySecond(look: InstanceType<typeof StatusLook>, from: number, to: number) {
  const ended = []
  for (let at = from; at <= to; at += 1_000) ended.push(look.check(true, at))

  return ended.filter(e => e !== null)
}

test('a look at the Status ends at the last check that found it shown, with each row surely on screen once it rested', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting), NOW)
  expect(checksEverySecond(look, NOW, NOW + 6_000)).toEqual([])
  const ended = look.check(false, NOW + 7_000)
  expect(ended).toEqual({
    host: hostOf('s1'),
    look: { startedAt: NOW, endedAt: NOW + 6_000, shown: { a: NOW + 6_000 }, drawnWrittenAt: NOW + 100_000 },
  })
  expect(look.check(false, NOW + 8_000)).toBeNull()
})

test('a look reports when the host wrote the last file it drew, and no row counts as shown after that write', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting, NOW - 4_000), NOW)
  checksEverySecond(look, NOW, NOW + 3_000)
  look.drew(drawnOf('s1', fitting, NOW + 3_500), NOW + 3_500)
  checksEverySecond(look, NOW + 4_000, NOW + 6_000)
  expect(look.check(false, NOW + 7_000)?.look).toMatchObject({ shown: { a: NOW + 3_500 }, drawnWrittenAt: NOW + 3_500 })
})

test('a new file that leaves every row in its place does not restart the wait for the rows to rest', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting, NOW), NOW)
  const lastCheck = NOW + HEIGHT_SETTLE_MS + 5_000
  for (let at = NOW + HEIGHT_SETTLE_MS; at <= lastCheck; at += 1_000) {
    look.drew(drawnOf('s1', fitting, at - 100), at - 100)
    look.check(true, at)
  }
  expect(look.check(false, NOW + 20_000)?.look.shown).toEqual({ a: lastCheck - 100 })
})

test('a look shorter than a look’s least time is not reported', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting), NOW)
  checksEverySecond(look, NOW, NOW + LOOK_MIN_MS - 1_000)
  expect(look.check(false, NOW + LOOK_MIN_MS)).toBeNull()
})

function shownAfter(draws: [number, StatusDrawn['placed']][], checks: number[]) {
  const look = new StatusLook()
  look.drew(drawnOf('s1', null), NOW)
  checksEverySecond(look, NOW, NOW + 6_000)
  for (const at of [...draws.map(d => d[0]), ...checks].sort((a, b) => a - b)) {
    const draw = draws.find(d => d[0] === at)
    if (draw) look.drew(drawnOf('s1', draw[1]), at)
    if (checks.includes(at)) look.check(true, at)
  }

  return look.check(false, NOW + 10_000)?.look.shown
}

test('rows count only once their places stayed the same for a spring’s settle time, and a look not at rest counts none', () => {
  const at = NOW + 6_100
  expect(shownAfter([], [NOW + 7_000])).toEqual({})
  expect(shownAfter([[at, fitting]], [at + HEIGHT_SETTLE_MS])).toEqual({ a: at + HEIGHT_SETTLE_MS })
  expect(shownAfter([[at, fitting]], [at + HEIGHT_SETTLE_MS - 1])).toEqual({})
  const moved = { ...fitting, rows: [{ top: 8, work: ['a'] }] }
  const later = at + HEIGHT_SETTLE_MS - 1
  expect(
    shownAfter(
      [
        [at, fitting],
        [later, moved],
      ],
      [at + HEIGHT_SETTLE_MS, later + HEIGHT_SETTLE_MS - 1],
    ),
  ).toEqual({})
})

test('a check long after the last one ends the look at the last one and starts another', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting), NOW)
  checksEverySecond(look, NOW, NOW + 6_000)
  const ended = look.check(true, NOW + 60_000)
  expect(ended?.look.endedAt).toBe(NOW + 6_000)
  checksEverySecond(look, NOW + 61_000, NOW + 66_000)
  expect(look.check(false, NOW + 67_000)?.look).toEqual({
    startedAt: NOW + 60_000,
    endedAt: NOW + 66_000,
    shown: { a: NOW + 66_000 },
    drawnWrittenAt: NOW + 100_000,
  })
})

test('following another session ends the look at the first session’s Status', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting), NOW)
  checksEverySecond(look, NOW, NOW + 6_000)
  look.drew(drawnOf('s2', fitting), NOW + 6_500)
  const ended = look.check(true, NOW + 7_000)
  expect(ended?.host.sessionId).toBe('s1')
  expect(ended?.look.endedAt).toBe(NOW + 6_000)
})

test('an ended look says how the person was using the page at the last check that found it shown', () => {
  const look = new StatusLook()
  look.drew(drawnOf('s1', fitting), NOW)
  const over = { since: NOW, last: NOW + 1_000, isOnNote: true as const }
  checksEverySecond(look, NOW, NOW + 5_000)
  look.check(true, NOW + 6_000, 0, over)
  expect(look.check(false, NOW + 7_000, 0, null)?.look.listInput).toEqual(over)
})

test('an ended look goes to its session’s press folder as a look file the hosts read, then wakes its terminal', async () => {
  const written: { path: string; text: string }[] = []
  const woken: string[] = []
  const io = {
    random: () => 0.5,
    write: async (path: string, text: string) => (written.push({ path, text }), null),
    wake: async (terminal: string) => void woken.push(terminal),
  }
  const listInput = { since: NOW, last: NOW + 5_000, isOnNote: true as const }
  const look = { startedAt: NOW, endedAt: NOW + 6_000, shown: { a: NOW + 6_000 }, drawnWrittenAt: NOW, listInput }
  const host = { sessionId: 's1', terminal: 't1', place: { appHome: () => '/app', io } }
  await writeLook({ host, look })
  expect(written).toHaveLength(1)
  expect(written[0]!.path.startsWith(`${pressFolder('/app', 's1')}/`)).toBe(true)
  const read = pressFile(written[0]!.text)
  expect(read.ok && 'look' in read.file && read.file.look).toEqual(look)
  expect(woken).toEqual(['t1'])
  const failing = { ...io, write: async () => 'disk full' }
  await writeLook({ host: { ...host, place: { ...host.place, io: failing } }, look })
  expect(woken).toEqual(['t1'])
  for (const first of ['refused', { unsure: 'no response' }]) {
    const published: string[] = []
    let attempted = false
    const writes = {
      ...io,
      write: async (_path: string, text: string) => {
        if (!attempted) {
          attempted = true
          if (typeof first !== 'string') published.push(text)
          return first
        }
        published.push(text)
        return null
      },
    }
    await writeLook({ host: { ...host, place: { ...host.place, io: writes } }, look })
    expect(published).toEqual(written.map(f => f.text))
  }
  expect(woken).toEqual(['t1', 't1'])
})

test('the Inbox view reports the Status rows it measured and drew when the person leaves the Status tab or closes the pane', async () => {
  let at = NOW + 1_000
  setSystemTime(at)
  const { panel, paint, click, settle, measure, cx } = await openPanel()
  const tab = (label: string) => allOf(paint()).find(n => n.label?.startsWith(label))!
  const looks = () =>
    writtenFiles.flatMap(({ path, text }) => {
      const read = path.startsWith(`${pressFolder('/app', 's1')}/`) ? pressFile(text) : null
      return read?.ok && 'look' in read.file ? [read.file.look] : []
    })
  const shownFor = async (ms: number) => {
    for (const end = at + ms; at < end;) {
      at += 1_000
      setSystemTime(at)
      measure(n => ({ width: 600, height: n.id === 'inbox-list' ? 100_000 : BLOCK_HEIGHT }))
      paint()
      await panel.checkLook(cx as never)
    }
  }
  writtenFiles.length = 0
  click(tab('Status'))
  await shownFor(8_000)
  click(tab('Asks'))
  paint()
  await panel.checkLook(cx as never)
  await settle()

  const [first] = looks()
  expect(looks()).toHaveLength(1)
  if (first === undefined) throw new Error('no look was saved')
  expect(Object.keys(first.shown).sort()).toEqual(SHOWN_WORK)
  expect(Object.values(first.shown).every(shownAt => shownAt === NOW)).toBe(true)
  expect(first.drawnWrittenAt).toBe(NOW)

  click(tab('Status'))
  await shownFor(8_000)
  await panel.close()
  expect(looks()).toHaveLength(2)
})

test('the Inbox view counts the Status rows between the edge fades at the list’s scroll when the look ends', async () => {
  let at = NOW + 1_000
  setSystemTime(at)
  const { panel, paint, click, settle, measure, cx } = await openPanel()
  const tab = (label: string) => {
    const found = allOf(paint()).find(n => n.label?.startsWith(label))
    if (!found) throw new Error(`no ${label} tab is drawn`)
    return found
  }
  const room = 3 * BLOCK_HEIGHT
  const shownWith = async (y: number) => {
    writtenFiles.length = 0
    click(tab('Status'))
    const scroll = allOf(paint()).find(n => n.id === 'inbox-list')?.scroll
    if (!scroll) throw new Error('the list tracks no scroll position')
    for (const end = at + 8_000; at < end;) {
      at += 1_000
      setSystemTime(at)
      measure(n => ({ width: 600, height: n.id === 'inbox-list' ? room + EDGE + END_SPACE : BLOCK_HEIGHT }))
      scroll.y = y
      paint()
      await panel.checkLook(cx as never)
    }
    click(tab('Asks'))
    paint()
    await panel.checkLook(cx as never)
    await settle()
    const look = writtenFiles.flatMap(({ path, text }) => {
      const read = path.startsWith(`${pressFolder('/app', 's1')}/`) ? pressFile(text) : null
      return read?.ok && 'look' in read.file ? [read.file.look] : []
    })[0]
    return Object.keys(look?.shown ?? {}).sort()
  }
  const placed = demoPlaced(room)
  const second = placed.rows[1]
  if (!second) throw new Error('the demo Status places fewer than two rows')
  const scrollY = second.top - LINE_HEIGHT
  const between = (y: number) =>
    placed.rows
      .filter(r => r.top >= y && r.top + LINE_HEIGHT <= y + room)
      .flatMap(r => r.work)
      .sort()

  const atMiddle = await shownWith(scrollY)
  expect(atMiddle.length).toBeGreaterThan(0)
  expect(atMiddle).toEqual(between(scrollY))
  expect(atMiddle).not.toEqual(between(0))
})

test('the Inbox view tells the host its PRs tab or Status is shown on opening it and every half minute, and stops when another tab shows', async () => {
  let at = NOW + 1_000
  setSystemTime(at)
  const { panel, paint, click, settle, cx } = await openPanel()
  const tab = (label: string) => allOf(paint()).find(n => n.label?.startsWith(label))!
  const reportsOf = (kind: 'prsShown' | 'statusShown') =>
    writtenFiles.filter(
      ({ path, text }) => path.startsWith(`${pressFolder('/app', 's1')}/`) && kind in JSON.parse(text),
    )
  const reports = () => reportsOf('prsShown')
  const check = async (ms: number) => {
    at += ms
    setSystemTime(at)
    paint()
    await panel.checkLook(cx as never)
  }
  writtenFiles.length = 0
  await check(1_000)
  expect(reports()).toHaveLength(0)

  click(tab('PRs'))
  await check(1_000)
  expect(reports()).toHaveLength(1)
  await check(29_000)
  expect(reports()).toHaveLength(1)
  await check(1_000)
  expect(reports()).toHaveLength(2)

  click(tab('Asks'))
  await check(40_000)
  expect(reports()).toHaveLength(2)
  click(tab('PRs'))
  await check(1_000)
  expect(reports()).toHaveLength(3)

  const statusReports = reportsOf('statusShown').length
  click(tab('Status'))
  await check(1_000)
  expect(reportsOf('statusShown')).toHaveLength(statusReports + 1)
  await check(14_000)
  expect(reportsOf('statusShown')).toHaveLength(statusReports + 1)
  await check(1_000)
  expect(reportsOf('statusShown')).toHaveLength(statusReports + 2)
  expect(reports()).toHaveLength(3)
  await settle()
})

test('switching sessions cancels a pending outTimer on Inbox', async () => {
  const { panel, paint } = await openPanel()
  const left = panel.page
  let cancelled = 0
  left.outTimer = {
    cancel() {
      cancelled++
    },
  }
  focusTerminal('t2')
  paint()
  expect(cancelled).toBe(1)
  expect(left.outTimer).toBeNull()
})

test('a panel split beside a terminal reports the pane that terminal’s label names', async () => {
  const { panel, cx } = await openPanel()
  copyPlace.props = { beside: 't2' }
  copyPlace.panes = [
    { pane: 'p-agent', tab: 'tab1', terminal: 't1' },
    { pane: 'p-shell', tab: 'tab1', terminal: 't2' },
    { pane: 'p-other', tab: 'tab1', terminal: null, mod: 'inbox' },
    { pane: 'p-split', tab: 'tab1', terminal: null, mod: 'inbox' },
  ]
  copyPlace.shellLabels = { [PANEL_LABEL]: 'p-split' }
  panel.track(cx as never)
  expect(panel.pane).toBe('p-split')
})

test('a panel split beside a terminal in a tab with another inbox pane has no pane until that terminal’s label names it, then keeps it while it is open', async () => {
  const { panel, cx } = await openPanel()
  panel.pane = undefined
  copyPlace.props = { beside: 't2' }
  const shell = { pane: 'p-shell', tab: 'tab1', terminal: 't2' }
  const other = { pane: 'p-other', tab: 'tab1', terminal: null, mod: 'inbox' }
  const split = { pane: 'p-split', tab: 'tab1', terminal: null, mod: 'inbox' }
  const paneIn = (panes: typeof copyPlace.panes, labels: Record<string, string>) => {
    copyPlace.panes = panes
    copyPlace.shellLabels = labels
    panel.track(cx as never)
    return panel.pane
  }
  expect(paneIn([shell, other, split], {})).toBeUndefined()
  expect(paneIn([shell, other, split], { [PANEL_LABEL]: 'p-split' })).toBe('p-split')
  expect(paneIn([shell, other, split], {})).toBe('p-split')
  expect(paneIn([shell, other], {})).toBeUndefined()
})
