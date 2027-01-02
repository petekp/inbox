import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { remoteRowDigest, startRemoteCommand } from '../core/remote/remote-commands'
import { remoteCommandState } from '../core/runtime/remote-command-state'
import { memoryViewerStores } from '../core/runtime/remote-viewers'
import { feedbackText } from '../core/view/feedback'
import { allRows } from '../core/view/rows'
import { sessionView } from '../core/view/session-view'
import { SETTLED_MS } from '../core/view/timing'
import type { PrView } from '../types'
import { memoryCommandStore } from './memory-command-store'
import { cleanPr, comment, DAY, failing, MINUTE, passing, prAsksWorld, question } from './pr-asks-world'

const REF = 'acme/app#12'
const ID = `pr:${REF}`
const ORDER_ID = 'pr:merge-order'
const ORDER = [REF, 'acme/app#13']
const conflicted = (change: Partial<PrView> = {}) => cleanPr(12, { mergeable: 'CONFLICTING', ...change })
const checked = (bucket: 'fail' | 'pending', change: Partial<PrView> = {}) =>
  cleanPr(12, { checks: [{ ...failing, bucket }], ...change })

const showing = (pr: PrView) => {
  const w = prAsksWorld({ made: [REF] })
  w.turn()
  w.fetch([pr])
  return w
}

const readyFor = (ms: number) => {
  const w = showing(cleanPr(12))
  w.wait(ms)
  w.fetch([cleanPr(12)])
  expect(w.rows()).toHaveLength(1)
  return w
}

const shownIn = (w: ReturnType<typeof prAsksWorld>) => {
  const row = allRows(sessionView(w.read(), w.now(), SETTLED_MS)).find(r => r.id.startsWith('pr:'))
  return row?.feedback ? feedbackText(row.feedback, 'terminal') : null
}

const buttonsIn = (w: ReturnType<typeof prAsksWorld>) =>
  allRows(sessionView(w.read(), w.now(), SETTLED_MS))
    .filter(r => r.id.startsWith('pr:'))
    .map(r => r.actions.map(a => a.label))

const setOrder = (w: ReturnType<typeof prAsksWorld>, refs = ORDER) =>
  w.set(s => ({
    ...s,
    ledger: {
      ...s.ledger,
      prOrder: { refs, label: 'Merge', why: '', statuses: {}, dismissed: [], by: 'Claude', at: w.now() },
    },
  }))

const ordered = (refs = ORDER, prs = [cleanPr(12), cleanPr(13)]) => {
  const w = prAsksWorld({ made: refs })
  setOrder(w, refs)
  w.turn()
  w.fetch(prs)
  w.wait(DAY)
  expect(w.rows()).toHaveLength(1)
  return w
}

test('the row of the PR of a branch leaves once the session is on another branch', () => {
  const w = prAsksWorld()
  w.turn()
  w.fetch([checked('fail')], REF)
  expect(w.rows()).toHaveLength(1)
  w.fetch([cleanPr(50)], 'acme/app#50')
  expect(w.rows()).toEqual([])
})

test('Undo puts a question back after the ones the agent asked earlier, below the row of a PR', async () => {
  const w = showing(checked('fail'))
  w.record(question('i2', 'Which color?'))
  w.record(question('i3', 'Which font?'))
  await w.press({ id: 'i3', action: 'dismiss' })
  await w.press({ id: 'i3', action: 'undo' })
  const asked = w.read().ledger.items.flatMap(i => (i.prAsk ? [] : [i.id]))
  expect(asked).toEqual(['i2', 'i3'])
})

test('a No to the merges of an order, or a dismissed question about them, stands for the order', async () => {
  for (const press of [
    { id: 'i1', action: 'answer', option: 'No' } as const,
    { id: 'i1', action: 'dismiss' } as const,
  ]) {
    const w = ordered()
    w.record(question('i1', 'Merge #12 and then #13 now?'))
    expect(w.rows()).toEqual([])
    await w.press(press)
    w.wait(MINUTE)
    expect(w.rows()).toEqual([])
  }
})

test('an open task about a PR of the order takes the place of the row', () => {
  const w = ordered()
  w.record(question('i1', 'Merge #12, then #13', { kind: 'task', options: [] }))
  expect(w.rows()).toEqual([])
})

test('a dismissed question about the merge stands for that commit', async () => {
  const w = showing(cleanPr(12))
  w.wait(DAY)
  w.record(question('i1', 'Merge #12 now?'))
  await w.press({ id: 'i1', action: 'dismiss' })
  w.wait(MINUTE)
  expect(w.rows()).toEqual([])
})

test('a dismissed check that runs again while a comment keeps the row open stays dismissed', async () => {
  const w = showing(checked('fail'))
  await w.press({ id: ID, action: 'dismiss' })
  const threads = [comment('r1', { at: 9 })]
  w.fetch([checked('fail', { threads })])
  expect(w.rows()).toHaveLength(1)
  w.fetch([checked('pending', { threads })])
  w.fetch([checked('fail', { threads })])
  w.fetch([checked('fail')])
  expect(w.rows()).toEqual([])
})

test('a dismissed merge order stays away when the agent sets the same order again', async () => {
  const w = ordered()
  await w.press({ id: ORDER_ID, action: 'dismiss' })
  w.wait(MINUTE)
  setOrder(w)
  expect(w.rows()).toEqual([])
})

test('a conflict GitHub works out again keeps its row, and leaves it once the agent had it', async () => {
  const w = showing(conflicted())
  const before = w.read().ledger.items
  w.fetch([conflicted({ mergeable: 'UNKNOWN' })])
  expect(w.read().ledger.items).toEqual(before)
  w.fetch([conflicted()])
  await w.press({ action: 'pr-conflicts', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  w.start(w.delivered[0])
  w.end()
  w.fetch([conflicted({ mergeable: 'UNKNOWN' })])
  expect(w.rows()).toEqual([])
})

for (const [what, show, press] of [
  ['a PR', () => readyFor(DAY), { action: 'pr-merge', ref: REF }],
  ['an order', () => ordered(), { action: 'pr-merge-order', ref: REF }],
] as const) {
  test(`a Merge of ${what} that a new commit stops keeps its row, which says why, until the agent's next turn`, async () => {
    const w = show()
    const row = w.rows()
    await w.press(press)
    w.fetch([cleanPr(12, { headSha: 'new', checks: [{ ...passing, bucket: 'pending' }] })])
    expect(w.rows()).toEqual(row)
    w.wait(MINUTE)
    await w.sent()

    expect(w.delivered).toEqual([])
    expect(w.rows()).toEqual(row)
    expect(shownIn(w)).toMatch(/^Not sent: .* new commits since you pressed\.$/)
    expect(buttonsIn(w).flat()).not.toContain('Merge')
    w.turn()
    expect(w.rows()).toEqual([])
  })
}

test('a Merge all that a merge stops says so on the row of the PR that is left, also when it is not ready', async () => {
  const w = ordered()
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.fetch([cleanPr(12, { state: 'MERGED' }), cleanPr(13, { checks: [{ ...passing, bucket: 'pending' }] })])
  w.start()
  w.end()
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toEqual([])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge “Work 13”?'])
  expect(shownIn(w)).toBe('Not sent: PR #12 was merged.')
})

test('a Merge that a draft stops keeps its row, which says why', async () => {
  const w = readyFor(DAY)
  const row = w.rows()
  await w.press({ action: 'pr-merge', ref: REF })
  w.fetch([cleanPr(12, { isDraft: true })])
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toEqual([])
  expect(w.rows()).toEqual(row)
  expect(shownIn(w)).toBe('Not sent: PR #12 now reads "Draft".')
})

test('a Merge all goes when a closed PR of the order has the same commits as an open one', async () => {
  const w = ordered()
  const refs = [REF, 'acme/app#13', 'acme/app#14']
  w.set(s => ({
    ...s,
    ledger: { ...s.ledger, madePrs: refs, prOrder: s.ledger.prOrder && { ...s.ledger.prOrder, refs } },
  }))
  w.fetch([cleanPr(12, { headSha: 'same', state: 'CLOSED' }), cleanPr(13, { headSha: 'same' }), cleanPr(14)])
  w.wait(DAY)
  await w.press({ action: 'pr-merge-order', ref: 'acme/app#13' })
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toHaveLength(1)
})

test('a Merge all goes when two PRs of the order have the same commits', async () => {
  const w = ordered()
  w.fetch([cleanPr(13, { headSha: 'same' }), cleanPr(12, { headSha: 'same' })])
  w.set(s => ({
    ...s,
    prViews: { ...s.prViews, views: Object.fromEntries(Object.entries(s.prViews.views).reverse()) },
  }))
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toHaveLength(1)
})

test('a Merge all goes when a dismissed PR of the order has the same commits as another', async () => {
  const w = ordered()
  const refs = ['acme/app#13', 'acme/app#14', REF]
  w.set(s => ({
    ...s,
    ledger: { ...s.ledger, madePrs: refs, prOrder: s.ledger.prOrder && { ...s.ledger.prOrder, refs } },
  }))
  w.fetch([cleanPr(12, { headSha: 'same' }), cleanPr(13, { headSha: 'same' }), cleanPr(14)])
  await w.press({ action: 'pr-dismiss', ref: REF })
  w.wait(DAY)
  await w.press({ action: 'pr-merge-order', ref: 'acme/app#13' })
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toHaveLength(1)
})

test('a Merge of the first PR of an order that is dismissed sends nothing, also when another PR has the same commits', async () => {
  const w = prAsksWorld({ made: [...ORDER, 'acme/app#14'] })
  setOrder(w)
  w.turn()
  const prs = [cleanPr(12, { headSha: 'same' }), cleanPr(13), cleanPr(14, { headSha: 'same' })]
  w.fetch(prs)
  w.wait(DAY)
  await w.press({ action: 'pr-merge-first', ref: REF })
  await w.press({ action: 'pr-dismiss', ref: REF })
  w.fetch(prs)
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toEqual([])
})

test('a Merge all that another merge stops names the PR that merged', async () => {
  const w = ordered()
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.fetch([cleanPr(13, { state: 'MERGED' })])
  w.wait(MINUTE)
  await w.sent()

  expect(w.delivered).toEqual([])
  expect(shownIn(w)).toBe('Not sent: PR #13 was merged.')
})

test('a Merge all that a merge stops says so on the row of its order, also when the next PR was not read', async () => {
  const w = ordered([...ORDER, 'acme/app#14'], [cleanPr(12), cleanPr(14)])
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.fetch([cleanPr(12, { state: 'MERGED' })])
  w.wait(MINUTE)
  await w.sent()

  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 2 PRs in this order?'])
  expect(shownIn(w)).toBe('Not sent: PR #12 was merged.')
  expect(buttonsIn(w)).toEqual([['Dismiss']])
  w.fetch([cleanPr(13), cleanPr(14)])
  expect(buttonsIn(w)).toEqual([['Merge all 2', 'Only #13', 'Dismiss']])
})

test('a Merge all that a failed check stops says so on the row that offers Fix, and the order has no row', async () => {
  const w = ordered()
  const failed = checked('fail')
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.fetch([failed])
  w.wait(MINUTE)
  await w.sent()
  w.fetch([failed])

  const reason = 'Not sent: PR #12 now reads "Blocked: 1 failing check".'
  expect(w.rows()).toEqual([`work ${ID}: Work 12`])
  expect(shownIn(w)).toBe(reason)
  expect(buttonsIn(w)).toEqual([['Fix', 'Open PR', 'Dismiss']])
  await w.press({ action: 'pr-open', ref: REF })
  expect(shownIn(w)).toContain(reason)
  w.fetch([checked('pending')])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 2 PRs in this order?'])
  expect(shownIn(w)).toBe(reason)
  w.fetch([cleanPr(12)])
  expect(w.rows()).toEqual(['order pr:merge-order: Merge these 2 PRs in this order?'])
  expect(buttonsIn(w)).toEqual([['Merge all 2', 'Only #12', 'Dismiss']])
})

for (const stopped of ['pending', 'fail'] as const)
  test(`Dismiss ends why a Merge all that a ${stopped} check stopped was not sent, whichever row said it`, async () => {
    const w = ordered()
    await w.press({ action: 'pr-merge-order', ref: REF })
    w.fetch([checked(stopped)])
    w.wait(MINUTE)
    await w.sent()
    w.fetch([checked(stopped)])
    await w.press({ action: 'dismiss', id: stopped === 'fail' ? ID : 'pr:merge-order' })
    expect(w.rows()).toEqual([])
    w.fetch([checked('fail')])
    expect(shownIn(w)).toBeNull()
    w.fetch([cleanPr(12, { headSha: 'newer' })])
    expect(w.rows()).toEqual([])
  })

const OTHERS = ['acme/app#20', 'acme/app#21']

const setOtherOrder = (w: ReturnType<typeof prAsksWorld>) => {
  w.set(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [...s.ledger.prs, ...OTHERS], madePrs: [...(s.ledger.madePrs ?? []), ...OTHERS] },
  }))
  setOrder(w, OTHERS)
}

const unsentOrder = async (stopped: 'pending' | 'fail') => {
  const w = ordered()
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.fetch([checked(stopped)])
  w.wait(MINUTE)
  await w.sent()
  w.fetch([checked(stopped)])
  return w
}

test('why a Merge all was not sent stays away after Dismiss when another check fails or the agent sets a new order, and Undo brings it back', async () => {
  const w = await unsentOrder('fail')
  const reason = shownIn(w)
  expect(reason).toContain('Not sent')
  await w.press({ action: 'dismiss', id: ID })
  await w.press({ action: 'undo', id: ID })
  expect(shownIn(w)).toBe(reason)
  await w.press({ action: 'dismiss', id: ID })
  w.fetch([checked('fail', { checks: [failing, { ...failing, name: 'lint' }] })])
  expect(w.rows()).toEqual([`work ${ID}: Work 12`])
  expect(shownIn(w)).toBeNull()
  w.fetch([checked('pending')])
  expect(w.rows()).toEqual([])
  setOtherOrder(w)
  w.fetch([cleanPr(20), cleanPr(21)])
  expect(w.rows().filter(row => row.startsWith('order'))).toEqual([])
})

test('a Merge all that was not sent is not asked again by an order the agent sets for other PRs', async () => {
  const w = await unsentOrder('pending')
  expect(w.rows()).toHaveLength(1)
  setOtherOrder(w)
  w.fetch([cleanPr(20), cleanPr(21)])
  expect(w.rows().filter(row => row.startsWith('order'))).toEqual([])
})

test('why a Merge all was not sent ends with a Fix of its first PR, also when that PR merges in the same turn', async () => {
  const w = await unsentOrder('fail')
  await w.press({ action: 'pr-fix-all', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  w.start()
  w.fetch([cleanPr(12)])
  w.fetch([cleanPr(12, { state: 'MERGED' }), cleanPr(13)])
  expect(w.rows()).toEqual([])
})

test('a dismissed question about the merges of an order that was not sent stands for the order', async () => {
  const w = await unsentOrder('pending')
  w.record(question('i1', 'Merge #12 and then #13 now?'))
  await w.press({ id: 'i1', action: 'dismiss' })
  w.fetch([checked('fail')])
  expect(shownIn(w)).toBeNull()
  w.fetch([cleanPr(12, { headSha: 'newer' })])
  expect(w.rows()).toEqual([])
})

test('a later order says nothing of a Merge all that was not sent, and a dismissed order says nothing of it when it returns', async () => {
  const other = await unsentOrder('pending')
  setOtherOrder(other)
  const others = [cleanPr(20), cleanPr(21)]
  other.fetch(others)
  other.wait(DAY)
  other.fetch(others)
  const order = allRows(sessionView(other.read(), other.now(), SETTLED_MS)).find(r => r.id === ORDER_ID)
  expect(order?.item?.prAsk?.refs).toEqual(OTHERS)
  expect(order?.feedback).toBeNull()

  const same = await unsentOrder('pending')
  await same.press({ action: 'dismiss', id: ORDER_ID })
  same.turn()
  same.fetch([cleanPr(12, { headSha: 'newer' })])
  same.wait(DAY)
  same.fetch([cleanPr(12, { headSha: 'newer' })])
  expect(same.rows()).toEqual(['order pr:merge-order: Merge these 2 PRs in this order?'])
  expect(shownIn(same)).toBeNull()
})

test('Undo of a later Dismiss does not bring back a reason an earlier one ended', async () => {
  const w = await unsentOrder('fail')
  await w.press({ action: 'dismiss', id: ID })
  w.fetch([checked('fail', { checks: [failing, { ...failing, name: 'lint' }] })])
  await w.press({ action: 'dismiss', id: ID })
  await w.press({ action: 'undo', id: ID })
  expect(w.rows()).toEqual([`work ${ID}: Work 12`])
  expect(shownIn(w)).toBeNull()
})

test('Dismiss and Undo of an order that was not sent are applied when another device presses them', async () => {
  const w = await unsentOrder('pending')
  const host = {
    ...w.host,
    viewers: memoryViewerStores().of('s1', () => undefined),
    commands: memoryCommandStore(),
    readDurable: async () => w.read(),
  }
  for (const action of ['dismiss', 'undo'] as const) {
    w.wait(1000)
    const issuedAt = w.now()
    const id = `${issuedAt.toString(36)}-abcdefghijklmnopq`
    const expected = await remoteRowDigest(w.read(), ORDER_ID)
    const press = { action, id: ORDER_ID }
    await startRemoteCommand(host, { format: 2, kind: 'command', id, session: 's1', issuedAt, expected, press }, 's1')
    const log = remoteCommandState(await host.commands.read(), w.read())
    expect([log.commands[id]?.state, w.rows().length]).toEqual(['applied', action === 'undo' ? 1 : 0])
  }
})

test('a Merge all of PRs with no web address says so, and the first one can still merge alone', async () => {
  const w = ordered(ORDER, [cleanPr(12, { url: '' }), cleanPr(13, { url: '' })])
  await w.press({ action: 'pr-merge-order', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  expect(w.delivered).toEqual([])
  expect(shownIn(w)).toBe('Not sent: These PRs have no web address, so Inbox cannot check them together.')
  await w.press({ action: 'pr-merge-first', ref: REF })
  w.wait(MINUTE)
  await w.sent()
  expect(w.delivered).toHaveLength(1)
})
