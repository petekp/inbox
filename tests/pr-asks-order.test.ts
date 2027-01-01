import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { fetchTracked } from '../core/domain/pr-fetch'
import { withoutNoPrs } from '../core/runtime/fetched-prs'
import { checkedPressOf, prPressRefusal } from '../core/view/held-pr-press'
import { prAskLines } from '../core/view/pr-ask-row'
import { DOT } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import type { PrView } from '../types'
import { prNodeOf, prsAnswerOf, queriedPrs } from './gh-answers'
import { cleanPr, DAY, MINUTE, prAsksWorld } from './pr-asks-world'

const REFS = ['acme/app#1', 'acme/app#2', 'acme/app#3']
const [FIRST = '', SECOND = '', THIRD = ''] = REFS
const ROW = 'order pr:merge-order: Merge these 3 PRs in this order?'
type World = ReturnType<typeof prAsksWorld>

const setOrder = (w: World, refs: string[]) =>
  w.set(s => ({
    ...s,
    ledger: {
      ...s.ledger,
      prOrder: { refs, label: 'Merge', why: '', statuses: {}, dismissed: [], by: 'Claude', at: w.now() },
    },
  }))

const ranked = ({ made = REFS, prs = [cleanPr(1), cleanPr(2), cleanPr(3)] as PrView[] } = {}) => {
  const w = prAsksWorld({ made })
  setOrder(w, REFS)
  w.turn()
  w.fetch(prs)
  w.wait(DAY)
  return w
}

const orderRow = (w: World) => w.read().ledger.items.find(i => i.prAsk?.is === 'order')?.prAsk
const lines = (w: World) => {
  const prAsk = orderRow(w)
  return prAsk ? prAskLines(prAsk, w.read().prViews.views).pointLines?.split('\n') : undefined
}
const without = (n: number) => [cleanPr(1), cleanPr(2), cleanPr(3)].filter(pr => pr.number !== n)

const heldUp: Record<string, (n: number) => Promise<World> | World> = {
  'a draft': n => ranked({ prs: [...without(n), cleanPr(n, { isDraft: true })] }),
  'not read yet': n => ranked({ prs: without(n) }),
  'not from this session': n =>
    ranked({
      made: REFS.filter(ref => ref !== `acme/app#${n}`),
      prs: [...without(n), cleanPr(n, { isYours: false })],
    }),
  dismissed: async n => {
    const w = ranked()
    await w.press({ action: 'pr-dismiss', ref: `acme/app#${n}` })
    w.wait(10 * MINUTE)
    return w
  },
}

for (const [why, make] of Object.entries(heldUp)) {
  test(`a PR in the middle of a merge order that is ${why} holds back the ones after it, and the row says why`, async () => {
    const w = await make(2)
    expect(w.rows()).toEqual([ROW])
    expect(lines(w)?.[1]).toMatch(/^2\. #2/)
    expect(lines(w)?.[1]?.split(DOT).at(-1)).toBe(why)
    await w.press({ action: 'pr-merge-order', ref: FIRST })
    w.wait(MINUTE)
    await w.sent()
    const sent = w.delivered.join('\n')
    expect(sent).toContain('sha1')
    expect(sent).not.toContain('sha3')
  })

  test(`a merge order whose first PR is ${why} asks for no merge`, async () => {
    const w = await make(1)
    expect(w.rows()).toEqual([])
  })
}

test('the row of a merge order leaves when its first PR becomes a draft, and never offers the next one alone', () => {
  const w = ranked()
  w.fetch([cleanPr(3, { state: 'MERGED' })])
  w.fetch([cleanPr(1, { isDraft: true })])
  expect(w.rows()).toEqual([])
})

test('a PR of a merge order that could not be read says so, and an open row waits for its first PR to be read again', () => {
  const w = ranked({ prs: without(2) })
  w.set(s => ({ ...s, prViews: { ...s.prViews, unread: { [SECOND]: 'gh failed' } } }))
  expect(lines(w)?.[1]).toBe(`2. #2${DOT}could not be read`)
  w.set(s => {
    const { [FIRST]: _first, ...views } = s.prViews.views
    return { ...s, prViews: { ...s.prViews, views } }
  })
  expect(w.rows()).toEqual([ROW])
})

test('a dismissed PR of a merge order that has merged since no longer holds back the ones after it', async () => {
  const w = ranked()
  await w.press({ action: 'pr-dismiss', ref: SECOND })
  w.wait(10 * MINUTE)
  expect(orderRow(w)?.ready).toHaveLength(1)
  w.fetch([cleanPr(2, { state: 'MERGED' })])
  w.wait(10 * MINUTE)
  expect(orderRow(w)?.ready).toHaveLength(2)
})

test('a dismissed PR at the end of a merge order leaves it', async () => {
  const w = ranked()
  await w.press({ action: 'pr-dismiss', ref: 'acme/app#3' })
  expect(orderRow(w)?.refs).toEqual([FIRST, SECOND])
})

test('the merge of another person leaves the order without a settled block on the PRs tab', () => {
  const w = ranked({ made: [FIRST, 'acme/app#3'], prs: [...without(2), cleanPr(2, { isYours: false })] })
  w.fetch([cleanPr(2, { isYours: false, state: 'MERGED' })])
  expect(orderRow(w)?.ready).toHaveLength(2)
  expect(w.read().lastActions[`pr:${SECOND}`]).toBeUndefined()
})

const refusalOfSent = (w: World) => {
  const delivery = w.read().lastActions['pr:merge-order']?.delivery
  const deliveryId = delivery && 'id' in delivery ? delivery.id : undefined
  const press = deliveryId ? checkedPressOf(w.read(), { deliveryId, text: w.delivered[0] ?? '' }) : null
  if (!press) throw new Error('no message of the merge order waits')
  return prPressRefusal(w.read(), press, 0)
}

test('a waiting Merge all is refused once an earlier PR of the order is open again', async () => {
  const w = ranked()
  w.fetch([cleanPr(1, { state: 'CLOSED' })])
  await w.press({ action: 'pr-merge-order', ref: SECOND })
  w.wait(MINUTE)
  await w.sent()
  expect(refusalOfSent(w)).toBeNull()
  w.fetch([cleanPr(1)])
  expect(refusalOfSent(w)).toBe('PR #1 comes first in the merge order and has not merged.')
})

test('a waiting Merge all is refused once the agent ranks another open PR first', async () => {
  const w = ranked()
  await w.press({ action: 'pr-merge-order', ref: FIRST })
  w.wait(MINUTE)
  await w.sent()
  expect(refusalOfSent(w)).toBeNull()
  setOrder(w, ['acme/app#4', ...REFS])
  expect(refusalOfSent(w)).toBe('PR #4 comes first in the merge order and has not merged.')
})

test('a Merge all folds its row with Cancel while it is held, and Cancel opens the row again and sends nothing', async () => {
  const w = ranked()
  const row = () => sessionView(w.read(), w.now(), SETTLED_MS).needsYou.prs.find(r => r.id === 'pr:merge-order')
  await w.press({ action: 'pr-merge-order', ref: FIRST })
  expect(w.delivered).toEqual([])
  expect(row()?.state).toMatchObject({ is: 'settled', canUndo: true, undoLabel: 'Cancel' })
  await w.press({ action: 'undo', id: 'pr:merge-order' })
  expect(row()?.state).toEqual({ is: 'open' })
  w.wait(MINUTE)
  await w.sent()
  expect(w.delivered).toEqual([])
})

test('a number that GitHub says is no PR leaves the merge order', () => {
  const w = ranked({ prs: without(2) })
  w.set(s => withoutNoPrs(s, [SECOND]))
  expect(orderRow(w)?.ready).toHaveLength(2)
})

test('a fetch reads the PRs of the merge order that the PRs tab leaves out, until they have merged', async () => {
  const queried: string[] = []
  const gh = async (args: string[]) => {
    const query = args.find(a => a.startsWith('query='))?.slice('query='.length) ?? ''
    queried.push(...queriedPrs(query).map(p => `${p.repo}#${p.number}`))
    const stdout = prsAnswerOf(
      query,
      n => ({ node: prNodeOf({ number: Number(n), title: '', url: '', state: 'OPEN' }) }),
      'me',
    )
    return { exitCode: 0, stdout, stderr: '' }
  }
  const views = {
    [SECOND]: cleanPr(2, { isYours: false }),
    [THIRD]: cleanPr(3, { isYours: false, state: 'MERGED' }),
  }
  const prOrder = { refs: REFS, label: null, why: null, statuses: null, dismissed: [FIRST], by: 'Claude', at: 1 }
  await fetchTracked(
    { gh, glab: null },
    { views, branchRef: null, isFetching: false },
    { prs: [], prOrder },
    { findsBranchPr: false, isPress: false },
    () => DAY,
  )
  expect(queried).toEqual([FIRST, SECOND])
})
