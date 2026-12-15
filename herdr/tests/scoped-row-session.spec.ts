import { expect, test } from 'bun:test'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { buildScopedView } from '../../core/view/scoped-view'
import type { RowBlock } from '../src/blocks'
import { button } from '../src/blocks'
import { drawAllScreen } from '../src/draw-all'
import { drawScopedScreen } from '../src/draw-scoped'

test('Herdr scoped rows name their session once, beside the age or under the title in a narrow pane, and truncate a long one', async () => {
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
    now,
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
    now,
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
    pageTitle: 'Meta Coord',
    selectedKey: null,
    expandedFolds: new Set(),
    now,
    lookup: () => undefined,
  })
  expect(fleetDraw.blocks.some(b => b.id === `scoped-node ${metaKey}`)).toBe(false)
  expect(fleetDraw.blocks.find(b => b.id === 'all-active')).toMatchObject({ count: 1 })
  expect(fleetDraw.blocks.find(b => b.id === `scoped-node ${domKey}`)).toMatchObject({ depth: 0 })
  expect(fleetDraw.blocks.find(b => b.id === `scoped-node ${wrkKey}`)).toMatchObject({ depth: 1 })
  expect(fleetDraw.blocks.find(b => b.id === 'scoped-quiet')).toMatchObject({ count: 1 })
  expect(fleetDraw.blocks.some(b => b.id === `scoped-node ${quietDomKey}`)).toBe(false)
})

test('A narrow pane cuts a session group heading’s name so its View button stays on its line', async () => {
  const { layoutAtRest } = await import('./frames')
  const name = 'Coordinator › A very long delegate worker session name'
  const heading = {
    kind: 'heading' as const,
    id: 'scoped-group-worker',
    text: name,
    count: 14,
    mark: null,
    buttons: [button('scoped-group-view-worker', 'View', 'quiet', { is: 'focusTerminal' })],
    isLabel: true,
    isNameCut: true,
  }
  const nameIn = (isNarrow: boolean) =>
    [...layoutAtRest([heading], {}, 200, isNarrow).placed.keys()].find(n => n.text?.startsWith(name) === true)

  expect(nameIn(true)?.style.isTruncated).toBe(true)
  expect(nameIn(false)?.style.isTruncated).not.toBe(true)
})
