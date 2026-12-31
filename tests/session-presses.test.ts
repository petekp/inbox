import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { endTurn, notePrompt, turnEnded, turnStarted } from '../core/runtime/session-turns'
import { pressOn, recorded } from '../core/runtime/session-presses'
import { sessionView } from '../core/view/session-view'
import type { RowNote } from '../types'
import { runUpdates } from '../core/runtime/session-host'
import { press } from '../core/runtime/host-press'
import { allRows } from '../core/view/rows'
import { COMPARE_LIMIT_MS, NO_HOLDS } from '../core/view/timing'
import { feedbackText } from '../core/view/feedback'
import { prMarkId } from '../core/view/pr-rows'
import { fakeHost } from './session-fake-host'
import { FIX_REF } from './session-helpers'
import { blockedPrHost, repliedTo } from './session-pr-helpers'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { rowVersion } from '../core/domain/preconditions'

const ADDED =
  'Already open as i1, "Which cache should the API use?", so this record updated it and added its new steps.'

async function pressedCompare() {
  const { host } = fakeHost(async () => 'NONE')
  const call = async (tool: 'record' | 'close', args: Record<string, unknown>) => {
    let result = ''
    await host.update(async s => {
      const r = recorded(CLAUDE_CODE, s, tool, args, await host.now(), TOOL_FIELDS, null)
      result = r.result
      return r.state
    })
    return result
  }
  const question = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'In-memory'] }
  await call('record', question)
  const id = (await host.read()).ledger.items[0]!.id
  await press(host, { action: 'compare', id }, false, NO_HOLDS)
  await host.update(async s => turnStarted(s, await host.now()))
  const compared = { ...question, steps: ['/tmp/project/.scratch/compare/caches.html'] }

  return { host, call, id, compared }
}

test('a close with a reason of a question recorded again after its Compare press is refused in that turn, and takes effect in a later one', async () => {
  const { host, call, id, compared } = await pressedCompare()
  await call('record', compared)

  expect(await call('close', { id, reason: 'replaced by the compared copy' })).toBe(
    'Not closed: your record updated this question, and it stays open for the user.',
  )
  expect((await host.read()).ledger.items.map(i => i.id)).toEqual([id])

  await host.update(async s => turnEnded(endTurn(CLAUDE_CODE, s, 'Redis.', false, 1), await host.now()))
  await host.update(async s => turnStarted(s, await host.now()))
  expect(await call('close', { id, reason: 'the person dropped caching' })).toMatch(
    /^Closed "Which cache should the API use\?"\./,
  )
})

test('a record after the agent closed the question with a reason in its Compare turn reopens that question and updates it', async () => {
  const { host, call, id, compared } = await pressedCompare()

  expect(await call('close', { id, reason: 'replaced by the compared copy' })).toMatch(
    /^Closed "Which cache should the API use\?"\./,
  )
  expect(await call('record', compared)).toBe(ADDED)
  const { ledger } = await host.read()
  expect(ledger.items.map(i => i.id)).toEqual([id])
  expect(ledger.closed.map(c => c.id)).toEqual([])
})

test("a close with the person's answer after a Compare press takes effect", async () => {
  const { host, call, id, compared } = await pressedCompare()
  await call('record', compared)

  expect(await call('close', { id, answer: 'Redis' })).toMatch(/^Closed "Which cache should the API use\?"\./)
  expect((await host.read()).ledger.items).toEqual([])
})

test('Compare reads Comparing… after its reply until the agent records the question again with its page, or until its limit passes', async () => {
  const { host, delivered } = fakeHost(async () => 'NONE')
  const record = async (args: Record<string, unknown>) => {
    let result = ''
    await host.update(async s => {
      const r = recorded(CLAUDE_CODE, s, 'record', args, await host.now(), TOOL_FIELDS, null)
      result = r.result
      return r.state
    })
    return result
  }
  const turn = async (prompt: string, reply: string) => {
    await host.update(s => notePrompt(CLAUDE_CODE, s, prompt, false, null).state)
    await host.update(s => endTurn(CLAUDE_CODE, s, reply, false, 1))
    await runUpdates(host)
  }
  const question = {
    kind: 'question',
    ask: 'Which cache should the API use?',
    options: ['Redis', 'In-memory'],
    design_choice: true,
  }
  await host.update(s => notePrompt(CLAUDE_CODE, s, 'Add caching to the API', false, null).state)
  await record(question)
  await host.update(s => endTurn(CLAUDE_CODE, s, 'Which cache should the API use?', false, 1))
  await runUpdates(host)
  const id = (await host.read()).ledger.items[0]!.id
  const row = async (later = 0) => {
    const view = sessionView(await host.read(), (await host.now()) + later, host.settleWindowMs)
    const r = allRows(view).find(x => x.id === id)!

    return { feedback: r.feedback && feedbackText(r.feedback, 'terminal'), actions: r.actions.map(a => a.label) }
  }

  await press(host, { action: 'compare', id }, false, NO_HOLDS)
  await turn(delivered.at(-1)!, 'A subagent is comparing the two caches.')
  expect(await row()).toEqual({
    feedback: 'Comparing…',
    actions: ['Redis', 'In-memory', 'Reply', 'Explain', 'Compare', 'Dismiss'],
  })
  expect(await row(COMPARE_LIMIT_MS)).toEqual({
    feedback: 'No comparison came back',
    actions: ['Redis', 'In-memory', 'Reply', 'Explain', 'Compare again', 'Dismiss'],
  })

  const reported = await record({ ...question, steps: ['/tmp/project/.scratch/compare/caches.html', 'npm test'] })
  expect(reported).toBe(`${ADDED} Some steps were not an absolute file path or a link, so they are left out.`)
  expect(await row()).toEqual({
    feedback: '✓ Compared',
    actions: ['Redis', 'In-memory', 'Open caches.html', 'Reply', 'Explain', 'Compare again', 'Dismiss'],
  })

  await press(host, { action: 'compare', id }, false, NO_HOLDS)
  await turn(delivered.at(-1)!, 'A subagent is comparing the two caches again.')
  expect(await row()).toEqual({
    feedback: 'Comparing…',
    actions: ['Redis', 'In-memory', 'Open caches.html', 'Reply', 'Explain', 'Compare again', 'Dismiss'],
  })
})

test('while a press is out, its button stays out and a second press sends nothing, even when a newer note shows on the row', async () => {
  const { host } = fakeHost(async () => null)
  const question = { kind: 'question', ask: 'Ship it?', options: ['Yes', 'No'] }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', question, 1, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]!.id
  await press(host, { action: 'explain', id }, false, NO_HOLDS)
  const s = await host.read()
  const at = await host.now()
  const explainOf = (notes: Record<string, RowNote>) => {
    const row = allRows(sessionView(s, at, host.settleWindowMs, NO_HOLDS, notes)).find(r => r.id === id)!
    const explain = row.actions.find(a => a.press.action === 'explain')!

    return { feedback: row.feedback?.is, label: explain.label, isOut: explain.isOut }
  }
  const again = pressOn(
    s,
    { action: 'explain', id },
    at,
    { settleWindowMs: host.settleWindowMs, holds: NO_HOLDS },
    host,
  )

  expect('stale' in again ? null : again.effects).toEqual([])
  expect(explainOf({})).toEqual({ feedback: 'working', label: 'Explain', isOut: true })
  expect(explainOf({ [id]: { note: 'stale', at } })).toEqual({ feedback: 'note', label: 'Explain', isOut: true })
})

test('Resolve conflicts and Fix check the PR on GitHub first, reading Refreshing at once, and send nothing once the problem is gone', async () => {
  const resolved = await blockedPrHost((pr, at) => ({ ...pr, mergeable: 'MERGEABLE', fetchedAt: at }))
  const conflicts = await press(resolved.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
  expect(resolved.shownWhileRefreshing).toEqual(['Refreshing PR #12…'])
  expect(conflicts.note).toBe('stale')
  expect(resolved.delivered).toEqual([])

  const passed = await blockedPrHost((pr, at) => ({
    ...pr,
    checks: [{ name: 'test', bucket: 'pass', url: null }],
    fetchedAt: at,
  }))
  const fix = await press(passed.host, { action: 'check-fix', ref: FIX_REF, check: 'test' }, false, NO_HOLDS)
  expect(passed.shownWhileRefreshing).toEqual(['Refreshing PR #12…'])
  expect(fix.note).toBe('stale')
  expect(passed.delivered).toEqual([])
})

test('Resolve conflicts and Fix send their message when the PR on GitHub still has the problem, after an earlier press of the same fix', async () => {
  const still = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }))
  for (const round of [1, 2]) {
    const conflicts = await press(still.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
    const fix = await press(still.host, { action: 'check-fix', ref: FIX_REF, check: 'test' }, false, NO_HOLDS)
    expect([conflicts.note, fix.note]).toEqual([null, null])
    expect(still.delivered.length).toBe(2 * round)
    for (const text of still.delivered.slice(-2))
      await still.host.update(async s => repliedTo(s, text, await still.host.now()))
    await still.host.refreshPrs()
  }
  expect(still.delivered[2]).toContain('PR #12 (https://github.com/acme/app/pull/12) conflicts with main.')
  expect(still.delivered[3]).toContain('The test check failed on PR #12')
  expect(await still.shownOn(prMarkId(FIX_REF))).toBe('✓ Asked to resolve conflicts')
})

test('a fix press whose check of the PR fails sends nothing and says why on its row', async () => {
  const unread = await blockedPrHost(pr => ({ ...pr, error: 'HTTP 502' }))
  const conflicts = await press(unread.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
  expect(conflicts.note).toBe(null)
  expect(unread.delivered).toEqual([])
  expect(await unread.shownOn(prMarkId(FIX_REF))).toBe('Could not refresh PR #12: HTTP 502')
})

test('a row press whose row changed since it was drawn, or that is too old, sends and saves nothing and says why', async () => {
  const { host, delivered } = fakeHost(async () => null)
  const ask = { kind: 'question', ask: 'Ship it?', options: ['Yes', 'No'] }
  await host.update(async s => recorded(CLAUDE_CODE, s, 'record', ask, await host.now(), TOOL_FIELDS, null).state)
  const [item] = (await host.read()).ledger.items
  if (!item) throw new Error('The question was not recorded.')
  const drawn = rowVersion(await host.read(), item.id)
  await host.update(s => ({ ...s, ledger: { ...s.ledger, items: [{ ...item, ask: 'Ship it today?' }] } }))
  const before = await host.read()

  const changed = await press(host, { action: 'explain', id: item.id }, false, NO_HOLDS, undefined, [
    { kind: 'row-version', row: item.id, version: drawn },
  ])
  const expired = await press(host, { action: 'explain', id: item.id }, false, NO_HOLDS, undefined, [
    { kind: 'expires-at', at: await host.now() },
  ])

  expect([changed.error, expired.error]).toEqual([
    'This changed before your press. Nothing was sent.',
    'This press is too old to run. Nothing was sent.',
  ])
  expect([await host.read(), delivered]).toEqual([before, []])
})

test('a row press acts when its row is as drawn and it is not too old, and when it carries no checks', async () => {
  const { host, delivered } = fakeHost(async () => null)
  for (const ask of ['Ship it?', 'Tag it?'])
    await host.update(
      async s =>
        recorded(CLAUDE_CODE, s, 'record', { kind: 'question', ask, options: ['Yes', 'No'] }, 1, TOOL_FIELDS, null)
          .state,
    )
  const [checked, unchecked] = (await host.read()).ledger.items
  if (!checked || !unchecked) throw new Error('The questions were not recorded.')
  const when = [
    { kind: 'row-version' as const, row: checked.id, version: rowVersion(await host.read(), checked.id) },
    { kind: 'expires-at' as const, at: (await host.now()) + 60_000 },
  ]

  const outcomes = [
    await press(host, { action: 'explain', id: checked.id }, false, NO_HOLDS, undefined, when),
    await press(host, { action: 'explain', id: unchecked.id }, false, NO_HOLDS),
  ]

  expect([outcomes.map(o => o.error), delivered.length]).toEqual([[null, null], 2])
})
