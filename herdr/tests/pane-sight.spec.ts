import { expect, test } from 'bun:test'
import { NOW } from './fixtures'

const { PaneSight } = await import('../src/pane-sight')

test('hidden panes of one app take turns, so each works out as many pages, and a closed one holds back none', () => {
  const panes = Array.from({ length: 10 }, (_, id) => ({ id, sight: new PaneSight(), pages: 0 }))
  const lookAtAll = (now: number, open: typeof panes) => {
    for (const pane of open) if (pane.sight.takesHiddenPage(now)) pane.pages += 1
  }
  for (const { sight } of panes) {
    sight.drawAsked(NOW)
    sight.looked(false)
  }

  for (let second = 0; second < 20; second += 1) lookAtAll(NOW + second * 1000, panes)
  expect(panes.map(p => p.pages)).toEqual(panes.map(() => 2))

  const left = panes.slice(1)
  for (let second = 20; second < 60; second += 1) lookAtAll(NOW + second * 1000, left)
  expect(left.filter(p => p.pages < 5)).toEqual([])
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
  expect([sight.isOut, sight.pageBegins(NOW, false).isAtRest]).toEqual([false, false])
  sight.drawAsked(NOW)
  sight.looked(false)
  expect(sight.isOut).toBe(true)
})

test('pages rest until one shows what the read of a page just opened found, and move for a change after it', () => {
  const sight = new PaneSight()
  sight.readStarted('s1', NOW)
  const first = sight.pageBegins(NOW, false)
  first.shown()
  sight.drawAsked(NOW)
  sight.readEnded('s1', NOW)
  const second = sight.pageBegins(NOW, false)
  second.shown()
  expect([first.isAtRest, second.isAtRest, sight.pageBegins(NOW, false).isAtRest]).toEqual([true, true, false])
})

test('a read that finds nothing, or never ends, keeps no later page at rest', () => {
  const sight = new PaneSight()
  sight.readStarted('s1', NOW)
  sight.pageBegins(NOW, false).shown()
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW, false).isAtRest).toBe(false)
  sight.readStarted('s1', NOW)
  sight.pageBegins(NOW, false).shown()
  expect(sight.pageBegins(NOW + 1_000, false).isAtRest).toBe(true)
  sight.drawAsked(NOW + 60_000)
  expect(sight.pageBegins(NOW + 60_000, false).isAtRest).toBe(false)
})

test('a clock set back while the pages wait for a read does not keep them at rest', () => {
  const sight = new PaneSight()
  sight.readStarted('s1', NOW)
  sight.pageBegins(NOW, false).shown()
  sight.pageBegins(NOW - 60_000, false).shown()
  expect(sight.pageBegins(NOW - 60_000, false).isAtRest).toBe(false)
})

test('a read begun before the person came to a page does not end its rest', () => {
  const sight = new PaneSight()
  sight.readStarted('s1', NOW)
  sight.pageBegins(NOW, false).shown()
  sight.readEnded('s1', NOW - 1)
  expect(sight.pageBegins(NOW, false).isAtRest).toBe(true)
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW, false).isAtRest).toBe(false)
})

test('the read of one session does not end the rest a pane back in sight keeps until every session was read', () => {
  const sight = new PaneSight()
  sight.readStarted('every session', NOW)
  sight.readStarted('s1', NOW)
  sight.pageBegins(NOW, true).shown()
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW, true).isAtRest).toBe(true)
  sight.readEnded('every session', NOW)
  expect(sight.pageBegins(NOW, true).isAtRest).toBe(false)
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
        if (sight.takesHiddenPage(start + second * 1000)) pages[i] = (pages[i] ?? 0) + 1
      })
    return pages
  }
  pagesFrom(NOW, 5)
  expect(pagesFrom(NOW - 3_600_000, 60).filter(pages => pages < 5)).toEqual([])
})

test('a second return during a slow read waits for its own read', () => {
  const sight = new PaneSight()
  sight.readStarted('every session', NOW)
  sight.readStarted('every session', NOW + 2_300)
  sight.readEnded('every session', NOW)
  sight.pageBegins(NOW + 2_400, true).shown()
  expect(sight.pageBegins(NOW + 3_100, true).isAtRest).toBe(true)
  sight.readEnded('every session', NOW + 2_300)
  expect(sight.pageBegins(NOW + 3_200, true).isAtRest).toBe(false)
})

test('a page opened while every session is still read waits for its own read too, however late it was opened', () => {
  const sight = new PaneSight()
  sight.readStarted('every session', NOW)
  sight.readStarted('s1', NOW + 2_900)
  sight.pageBegins(NOW + 3_000, true).shown()
  expect(sight.pageBegins(NOW + 3_000, true).isAtRest).toBe(true)
  sight.readEnded('s1', NOW + 2_900)
  expect(sight.pageBegins(NOW + 3_050, true).isAtRest).toBe(false)
})

test('only a page with a list waits for every session, also when it comes while they are still read', () => {
  const sight = new PaneSight()
  sight.readStarted('every session', NOW)
  sight.readStarted('s1', NOW)
  sight.pageBegins(NOW, false).shown()
  sight.readEnded('s1', NOW)
  expect(sight.pageBegins(NOW + 100, false).isAtRest).toBe(false)
  sight.pageBegins(NOW + 200, true).shown()
  expect(sight.pageBegins(NOW + 300, true).isAtRest).toBe(true)
  sight.readEnded('every session', NOW)
  expect(sight.pageBegins(NOW + 400, true).isAtRest).toBe(false)
})
