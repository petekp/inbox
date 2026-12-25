import { expect, test } from 'bun:test'
import { NOW } from './fixtures'

const { PaneSight } = await import('../src/pane-sight')

test('hidden panes of one app take turns, so each works out as many pages, and a closed one holds back none', () => {
  const from = NOW + 3_600_000
  const panes = Array.from({ length: 10 }, (_, id) => ({ id, sight: new PaneSight(), pages: 0 }))
  const lookAtAll = (now: number, open: typeof panes) => {
    for (const pane of open) if (pane.sight.takesHiddenPage(now, () => true)) pane.pages += 1
  }
  for (const { sight } of panes) {
    sight.drawAsked(from)
    sight.looked(false)
  }

  for (let second = 0; second < 40; second += 1) lookAtAll(from + second * 1000, panes)
  expect(panes.map(p => p.pages)).toEqual(panes.map(() => 2))

  const left = panes.slice(1)
  for (let second = 40; second < 100; second += 1) lookAtAll(from + second * 1000, left)
  expect(left.filter(p => p.pages < 5)).toEqual([])
})

test('hidden panes ask where they are only as their turn comes, and one with no place takes no turn from the rest', () => {
  const panes = Array.from({ length: 10 }, (_, id) => ({ sight: new PaneSight(), isPlaced: id > 3, asks: 0, pages: 0 }))
  for (const { sight } of panes) {
    sight.drawAsked(NOW)
    sight.looked(false)
  }
  for (let second = 0; second < 60; second += 1)
    for (const pane of panes) {
      const isPlaced = () => ((pane.asks += 1), pane.isPlaced)
      if (pane.sight.takesHiddenPage(NOW + second * 1000, isPlaced)) pane.pages += 1
    }

  const placed = panes.filter(p => p.isPlaced)
  expect(placed.map(p => p.pages)).toEqual(placed.map(() => 5))
  expect(placed.map(p => p.asks)).toEqual(placed.map(p => p.pages))
  expect(panes.filter(p => !p.isPlaced && (p.pages > 0 || p.asks > 12))).toEqual([])
})

test('a pane whose draws never come counts as hidden after two looks, and one drawn or used in time does not', () => {
  const sight = new PaneSight()
  sight.drawAsked(NOW)
  sight.looked(true)
  sight.drew(NOW)
  sight.drawAsked(NOW)
  sight.looked(true)
  sight.used(NOW)
  sight.looked(true)
  expect(sight.isOut).toBe(false)
  sight.looked(true)
  expect(sight.isOut).toBe(true)
})

test('a pane whose tab is not in front asks for a draw, and counts as hidden only when that does not come', () => {
  const sight = new PaneSight()
  sight.looked(true)
  expect(sight.looked(false)).toBe(true)
  sight.drawAsked(NOW)
  expect(sight.drew(NOW + 10)).toBe(false)
  sight.looked(false)
  expect([sight.isOut, sight.pageBegins(NOW, 's1').isAtRest]).toEqual([false, false])
  sight.drawAsked(NOW)
  sight.looked(false)
  expect(sight.isOut).toBe(true)
})

test('pages rest until one shows what the read of a page just opened found, and move for a change after it', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1'], NOW)
  const first = sight.pageBegins(NOW, 's1')
  first.shown()
  sight.drawAsked(NOW)
  sight.readEnded('s1', NOW)
  const second = sight.pageBegins(NOW, 's1')
  second.shown()
  expect([first.isAtRest, second.isAtRest, sight.pageBegins(NOW, 's1').isAtRest]).toEqual([true, true, false])
})

test('a read that finds nothing, or never ends, keeps no later page at rest', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1'], NOW)
  sight.pageBegins(NOW, 's1').shown()
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW, 's1').isAtRest).toBe(false)
  sight.readsStarted(['s1'], NOW)
  sight.pageBegins(NOW, 's1').shown()
  expect(sight.pageBegins(NOW + 1_000, 's1').isAtRest).toBe(true)
  sight.drawAsked(NOW + 60_000)
  expect(sight.pageBegins(NOW + 60_000, 's1').isAtRest).toBe(false)
})

test('a clock set back while the pages wait for a read does not keep them at rest', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1'], NOW)
  sight.pageBegins(NOW, 's1').shown()
  sight.pageBegins(NOW - 60_000, 's1').shown()
  expect(sight.pageBegins(NOW - 60_000, 's1').isAtRest).toBe(false)
})

test('a read begun before the person came to a page does not end its rest', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1'], NOW)
  sight.pageBegins(NOW, 's1').shown()
  sight.readEnded('s1', NOW - 1)
  expect(sight.pageBegins(NOW, 's1').isAtRest).toBe(true)
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW, 's1').isAtRest).toBe(false)
})

test('hidden panes still take turns after the clock is set back', () => {
  const sights = Array.from({ length: 10 }, () => new PaneSight())
  for (const sight of sights) {
    sight.drawAsked(NOW)
    sight.looked(false)
  }
  const pagesFrom = (start: number, seconds: number) => {
    const pages = sights.map(() => 0)
    for (let second = 0; second < seconds; second += 1)
      sights.forEach((sight, i) => {
        if (sight.takesHiddenPage(start + second * 1000, () => true)) pages[i] = (pages[i] ?? 0) + 1
      })
    return pages
  }
  pagesFrom(NOW, 5)
  expect(pagesFrom(NOW - 3_600_000, 120).filter(pages => pages < 5)).toEqual([])
})

test('a list rests until each session was read, and a page of one session until its own read ended', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1', 's2'], NOW)
  sight.pageBegins(NOW, 'list').shown()
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW + 100, 'list').isAtRest).toBe(true)
  sight.pageBegins(NOW + 200, 's1').shown()
  expect(sight.pageBegins(NOW + 300, 's1').isAtRest).toBe(false)
  sight.pageBegins(NOW + 400, 'list').shown()
  expect(sight.pageBegins(NOW + 500, 'list').isAtRest).toBe(true)
  sight.readEnded('s2', NOW)
  expect(sight.pageBegins(NOW + 600, 'list').isAtRest).toBe(false)
})

test('a list still waits for the slow read of a page the person came back to and left', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1', 's2'], NOW)
  sight.pageBegins(NOW, 's1').shown()
  sight.readEnded('s2', NOW)
  sight.readsStarted(['s2'], NOW + 500)
  sight.readEnded('s2', NOW + 500)
  sight.pageBegins(NOW + 600, 'list').shown()
  expect(sight.pageBegins(NOW + 700, 'list').isAtRest).toBe(true)
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW + 1_500, 'list').isAtRest).toBe(false)
})

test('a second return during a slow read waits for its own read', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1'], NOW)
  sight.readsStarted(['s1'], NOW + 2_300)
  sight.readEnded('s1', NOW)
  sight.pageBegins(NOW + 2_400, 'list').shown()
  expect(sight.pageBegins(NOW + 3_100, 'list').isAtRest).toBe(true)
  sight.readEnded('s1', NOW + 2_300)
  expect(sight.pageBegins(NOW + 3_200, 'list').isAtRest).toBe(false)
})

test('what an awaited read found is drawn at rest, though the wait for another read ran out meanwhile', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1', 's2'], NOW)
  sight.pageBegins(NOW, 'list').shown()
  sight.drawAsked(NOW + 2_950)
  sight.readEnded('s1', NOW)
  const found = sight.pageBegins(NOW + 3_010, 'list')
  found.shown()
  sight.drawAsked(NOW + 3_100)
  expect([found.isAtRest, sight.pageBegins(NOW + 3_100, 'list').isAtRest]).toEqual([true, false])
})

test('a page that leaves out a read the pane holds keeps the next one at rest, for a while', () => {
  const sight = new PaneSight()
  sight.readsStarted(['s1'], NOW)
  sight.readEnded('s1', NOW)
  sight.pageBegins(NOW, 's1', true).shown()
  const next = sight.pageBegins(NOW + 100, 's1')
  next.shown()
  expect([next.isAtRest, sight.pageBegins(NOW + 200, 's1').isAtRest]).toEqual([true, false])
  sight.readsStarted(['s1'], NOW)
  sight.readEnded('s1', NOW)
  sight.pageBegins(NOW + 2_000, 's1', true).shown()
  sight.pageBegins(NOW + 3_100, 's1', true).shown()
  expect(sight.pageBegins(NOW + 3_200, 's1', true).isAtRest).toBe(false)
})
