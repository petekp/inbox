import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { buildScopedView } from '../../core/view/scoped-view'
import type { RowBlock } from '../src/blocks'
import { drawAllScreen } from '../src/draw-all'
import { drawScopedScreen } from '../src/draw-scoped'
import { RowClock } from '../src/row-clock'

test('Herdr scoped rows name their session once, beside the age or under the title in a narrow pane, truncate a long one, and keep a press on it from the row', async () => {
  const now = 50_000
  const metaKey = sessionKeyOf('herdr', 'local', 's-meta')
  const domKey = sessionKeyOf('herdr', 'local', 's-dom')
  const wrkKey = sessionKeyOf('herdr', 'local', 's-wrk')
  const base = {
    format: 1 as const,
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    project: '/app',
    agent: 'Claude',
    state: 'waiting' as const,
    writtenAt: now,
    pid: 1,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
    nativeParentKey: null,
  }
  const askItem = (id: string, title: string, at: number) => ({
    id,
    kind: 'question' as const,
    title,
    context: null,
    options: ['Yes'],
    rec: 'Yes',
    recReason: null,
    isDesignChoice: false,
    desktopOnly: false,
    at,
    holdsUp: [],
    actions: ['Yes'],
  })
  const summaries = [
    {
      ...base,
      sessionKey: metaKey,
      sessionId: 's-meta',
      name: 'Meta Coord',
      role: 'coordinator' as const,
      explicitParentKey: null,
      counts: { needsYou: 0, findings: 0, prs: 0 },
    },
    {
      ...base,
      sessionKey: domKey,
      sessionId: 's-dom',
      name: 'Catalog',
      role: 'coordinator' as const,
      explicitParentKey: metaKey,
      counts: { needsYou: 1, findings: 0, prs: 0 },
      asks: [askItem('q-dom', 'Single hop ask?', now - 10_000)],
    },
    {
      ...base,
      sessionKey: wrkKey,
      sessionId: 's-wrk',
      name: 'Very Long Delegate Worker Name',
      role: 'delegate' as const,
      explicitParentKey: domKey,
      counts: { needsYou: 1, findings: 0, prs: 0 },
      asks: [askItem('q-wrk', 'Two hop ask?', now - 5_000)],
    },
  ]

  const allView = buildScopedView({ summaries, scope: { kind: 'all' } })
  const domAskId = `scoped:${domKey}/q-dom`
  const domDraw = drawScopedScreen({
    view: allView,
    tab: 'needsYou',
    selectedKey: domAskId,
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  const domRow = domDraw.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === domAskId)
  if (!domRow) throw new Error('Missing domRow')
  expect(domRow.source).toBe('Catalog')
  expect(domRow.body.map(line => line.text)).toEqual([])

  const wrkAskId = `scoped:${wrkKey}/q-wrk`
  const wrkDraw = drawScopedScreen({
    view: allView,
    tab: 'needsYou',
    selectedKey: wrkAskId,
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  const wrkRow = wrkDraw.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === wrkAskId)
  if (!wrkRow) throw new Error('Missing wrkRow')
  expect(wrkRow.source).toBe('Catalog · Very Long Delegate Worker Name')
  expect(wrkRow.body.map(l => l.text)).toEqual([])

  const { layoutAtRest } = await import('./frames')
  const { placed } = layoutAtRest([wrkRow], {}, 320)
  const source = [...placed.keys()].find(n => n.id === `source ${wrkRow.id}`)
  const age = [...placed.keys()].find(n => n.id === `age ${wrkRow.id}`)
  expect(source?.text).toBe('Catalog · Very Long Delegate Worker Name')
  expect(source?.style.isTruncated).toBe(true)
  expect(source?.style.maxW).toBeLessThanOrEqual(320 / 3)
  let isStopped = false
  source?.mouseDown?.({}, { stop_propagation: () => (isStopped = true) } as never)
  expect(isStopped).toBe(true)
  expect(age?.style.isTruncated).not.toBe(true)
  expect(age?.text?.trim()).toBe(`· ${wrkRow.age}`)

  const narrow = [...layoutAtRest([wrkRow], {}, 200, true).placed]
  const topIn = (placed: typeof narrow, match: (n: (typeof narrow)[number][0]) => boolean) =>
    placed.find(([n]) => match(n))?.[1].top
  const titleTop = topIn(narrow, n => n.text === 'Two hop ask?')
  if (titleTop === undefined) throw new Error('Missing the narrow title')
  expect(topIn(narrow, n => n.id === `source ${wrkRow.id}`)).toBeGreaterThan(titleTop)
  expect(topIn(narrow, n => n.id === `age ${wrkRow.id}`)).toBe(topIn(narrow, n => n.id === `source ${wrkRow.id}`))
  const unsourced = [...layoutAtRest([{ ...wrkRow, source: undefined }], {}, 200, true).placed]
  expect(topIn(unsourced, n => n.id === `age ${wrkRow.id}`)).toBe(topIn(unsourced, n => n.text === 'Two hop ask?'))

  const quietDomKey = sessionKeyOf('herdr', 'local', 's-quiet-dom')
  const fleetView = buildScopedView({
    summaries: [
      ...summaries,
      {
        ...base,
        sessionKey: quietDomKey,
        sessionId: 's-quiet-dom',
        name: 'Quiet Coord',
        role: 'coordinator' as const,
        explicitParentKey: metaKey,
        state: 'idle',
        head: null,
        goal: null,
        counts: { needsYou: 0, findings: 0, prs: 0 },
      },
    ],
    scope: { kind: 'fleet', rootKey: metaKey },
  })
  const fleetDraw = drawAllScreen({
    view: fleetView,
    selectedKey: null,
    expandedFolds: new Set(),
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  expect(fleetDraw.blocks.some(b => b.id === `scoped-node ${metaKey}`)).toBe(false)
  expect(fleetDraw.blocks.find(b => b.id === 'all-active')).toMatchObject({ count: 1 })
  expect(fleetDraw.blocks.find(b => b.id === `scoped-node ${domKey}`)).toMatchObject({ depth: 0 })
  expect(fleetDraw.blocks.find(b => b.id === `scoped-node ${wrkKey}`)).toMatchObject({ depth: 1 })
  expect(fleetDraw.blocks.find(b => b.id === 'scoped-quiet')).toMatchObject({ count: 1 })
  expect(fleetDraw.blocks.some(b => b.id === `scoped-node ${quietDomKey}`)).toBe(false)
})

test('A narrow pane cuts a session group heading’s name to one line', async () => {
  const { layoutAtRest } = await import('./frames')
  const name = 'Coordinator › A very long delegate worker session name'
  const heading = {
    kind: 'heading' as const,
    id: 'scoped-group-worker',
    text: name,
    count: 14,
    mark: null,
    buttons: [],
    isLabel: true,
    isNameCut: true,
  }
  const nameIn = (isNarrow: boolean) =>
    [...layoutAtRest([heading], {}, 200, isNarrow).placed.keys()].find(n => n.text?.startsWith(name) === true)

  expect(nameIn(true)?.style.isTruncated).toBe(true)
  expect(nameIn(false)?.style.isTruncated).not.toBe(true)
})

test('A narrow row’s source line trunk fades with the row’s form, as its title’s trunk does', async () => {
  const { allOf, columnOf } = await import('./gpui-stand-in')
  const { paintOf } = await import('./frame-paint')
  const { moveRows } = await import('../src/motion')
  const { NO_TRACKS } = await import('../src/tracks')
  const { Heights } = await import('../src/heights')
  const { HeldFades } = await import('../src/held-fades')
  const { BoxAims } = await import('../src/box-aims')
  const { rowEl } = await import('../src/paint-row')
  const { panelId } = await import('../src/heights')
  const row: RowBlock = {
    kind: 'row',
    id: 'q-tree',
    depth: 0,
    mark: { text: '●', tone: 'needsYou', isRunning: false },
    title: 'Ship the beta?',
    source: 'Catalog',
    age: '5m',
    feedback: null,
    settled: null,
    isDim: false,
    body: [{ part: 'context', text: 'Pinch is ready', tone: 'muted', tree: 'last' }],
    buttons: [],
    field: null,
    isSelectable: true,
    isSelected: false,
  }
  const now = 1_000_000
  const heights = new Heights()
  const atRest = moveRows([row], NO_TRACKS, now, true, false, heights).motion.get(row.id)
  if (!atRest) throw new Error('Missing the row’s motion')
  const swap = {
    from: row,
    isMarkFaded: false,
    isAgeSwapped: false,
    opacity: 1,
    fadeMs: 200,
    panel: null,
    isUnderAtRest: false,
    isWaiting: false,
  }
  const motion = new Map([[row.id, { ...atRest, swap }]])
  const fades = new HeldFades()
  fades.fade(panelId(row.id), 0.3, 0, now, now)
  const paint = {
    ...paintOf(motion, heights, () => true, now, new Map(), 200, fades, new BoxAims()),
    isNarrow: true,
  }
  const nodes = allOf(columnOf([rowEl(row, paint)], '16px'))
  const fadeOf = (id: string) => {
    const node = nodes.find(n => n.id === id)
    if (!node) throw new Error(`Missing ${id}`)
    let shown = 1
    for (let up: typeof node | null = node; up; up = up.parent) shown *= up.style.opacity ?? 1
    return { shown, ms: node.transitions.get('opacity') }
  }

  expect(fadeOf(`trunk ${row.id}`)).toEqual({ shown: 0.3, ms: swap.fadeMs })
  expect(fadeOf(`trunk ${row.id} source`)).toEqual(fadeOf(`trunk ${row.id}`))
})

test('A row’s age goes under its title where the title’s widest word would not fit beside it, and stays beside where it fits', async () => {
  const { layoutAtRest } = await import('./frames')
  const { widestAgeKey, widestWordKey } = await import('../src/heights')
  const { TEXT_X, EDGE, INSET, MARK_W } = await import('../src/paint-theme')
  const title = 'Bring a dismissed glance back when you look at it?'
  const row: RowBlock = {
    kind: 'row',
    id: 'q-glance',
    depth: 0,
    mark: { text: '●', tone: 'needsYou', isRunning: false },
    title,
    age: '15m',
    feedback: null,
    settled: null,
    isDim: false,
    body: [],
    buttons: [],
    field: null,
    isSelectable: true,
    isSelected: false,
  }
  const rowTextRoom = 144 - TEXT_X - EDGE
  const drawn = (r: RowBlock, wordWidth: number | null) => {
    const widths = wordWidth === null ? {} : { [widestWordKey(r.id)]: wordWidth, [widestAgeKey(r.id)]: 22 }
    const placed = [...layoutAtRest([r], widths, rowTextRoom, true).placed]
    const find = (match: (n: (typeof placed)[number][0]) => boolean) => placed.find(([n]) => match(n))
    const isCopy = (n: (typeof placed)[number][0]) => {
      for (let up: typeof n | null = n; up; up = up.parent) if (up.id?.startsWith('copy ')) return true
      return false
    }
    const titleText = find(n => n.text === r.title && !isCopy(n))
    const age = find(n => n.id === `age ${r.id}`)
    const mark = find(n => n.id === `mark ${r.id}`)
    if (!titleText || !age || !mark) throw new Error('Missing the title, its age or its mark')
    const isUnseen = (n: (typeof placed)[number][0]) => {
      for (let up: typeof n | null = n; up; up = up.parent) if (up.style.opacity === 0) return true
      return false
    }

    const ageX = (age[0].style.ml ?? 0) + (age[0].parent?.style.pl ?? 0)

    return {
      title: titleText[1],
      age: age[1],
      ageX,
      unseen: [titleText, age, mark].filter(([n]) => isUnseen(n)).map(([n]) => n.id ?? n.text),
    }
  }

  const tooWide = drawn(row, 62)
  expect(tooWide.age.top).toBeGreaterThan(tooWide.title.top)
  expect(tooWide.ageX).toBe(MARK_W)
  expect(tooWide.unseen).toEqual([])

  const fits = drawn(row, 40)
  expect(fits.age.top).toBe(fits.title.top)
  expect(fits.ageX).toBe(INSET)

  expect(drawn(row, null).unseen).toEqual([title, `age ${row.id}`])

  const closedLine = drawn({ ...row, depth: 1, isSelectable: false }, 62)
  expect(closedLine.age.top).toBe(closedLine.title.top)
  expect(closedLine.unseen).toEqual([])

  const changed = drawn({ ...row, title: 'Bring a dismissed glance back now?', age: '10m' }, 62)
  expect(changed.unseen).toEqual([])
  expect(changed.age.top).toBeGreaterThan(changed.title.top)
})
