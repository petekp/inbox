import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { buildScopedView } from '../../core/view/scoped-view'
import type { RowBlock } from '../src/blocks'
import { drawCoordinatorRows } from '../src/draw-coordinator'
import { RowClock } from '../src/row-clock'

test('an open Herdr row names the session it came from above its answers, cut at its end, with no press', async () => {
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

  const view = buildScopedView({ summaries, scope: { kind: 'fleet', rootKey: metaKey } })
  const domAskId = `scoped:${domKey}/q-dom`
  const domDraw = drawCoordinatorRows(
    { view: view, selectedKey: domAskId, expandedFolds: new Set(), clock: new RowClock(now), lookup: () => undefined },
    metaKey,
    'needsYou',
  )
  const domRow = domDraw.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === domAskId)
  if (!domRow) throw new Error('Missing domRow')
  expect(domRow.source).toBeUndefined()
  expect(domRow.body.map(line => line.text)).toEqual(['From Catalog', ''])

  const wrkAskId = `scoped:${wrkKey}/q-wrk`
  const rowOn = (selectedKey: string, terminal: string | undefined) => {
    const drawn = drawCoordinatorRows(
      {
        view: view,
        selectedKey,
        expandedFolds: new Set(),
        clock: new RowClock(now),
        lookup: () =>
          terminal === undefined
            ? undefined
            : ({ terminal, held: { read: null }, queue: { outs: [], lines: {} } } as never),
      },
      metaKey,
      'needsYou',
    )
    const row = drawn.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === wrkAskId)
    if (!row) throw new Error('Missing the worker’s row')
    return row
  }
  const closed = rowOn(domAskId, 't-wrk')
  expect([closed.source, closed.body]).toEqual([undefined, []])

  const { layoutAtRest } = await import('./frames')
  const { allOf } = await import('./gpui-stand-in')
  const drawnTexts = (row: RowBlock) => {
    const nodes = [...layoutAtRest([row], {}, 320).placed.keys()]
    const name = nodes.find(n => n.text === 'Very Long Delegate Worker Name')
    const isInLine = (n: (typeof nodes)[number]) => {
      const texts = allOf(n).map(kid => kid.text)
      return texts.includes('Very Long Delegate Worker Name') && !texts.includes(row.title)
    }
    return { nodes, name, linePresses: nodes.filter(n => isInLine(n) && n.click !== null) }
  }
  const open = rowOn(wrkAskId, 't-wrk')
  const reachable = drawnTexts(open)
  expect(reachable.name?.style.isTruncated).toBe(true)
  expect(reachable.linePresses).toEqual([])
  expect(reachable.nodes.find(n => n.id === `age ${open.id}`)?.text).toBe(open.age ?? '')

  const unreachable = drawnTexts(rowOn(wrkAskId, undefined))
  expect(unreachable.name?.style.isTruncated).toBe(true)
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
  const wide = nameIn(false)
  if (!wide) throw new Error('Missing the session name in the wide pane')
  expect(wide.style.isTruncated).not.toBe(true)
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

  const changed = drawn({ ...row, title: 'Bring a dismissed glance back now?', age: '10m' }, 62)
  expect(changed.unseen).toEqual([])
  expect(changed.age.top).toBeGreaterThan(changed.title.top)
})
