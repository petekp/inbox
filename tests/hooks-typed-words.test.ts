import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { SETTLED_MS } from '../core/view/timing'
import { TYPED_SAVE_MS } from '../core/view/typed-words'
import type { TypedWords } from '../types'
import { PANE, promptIn, replyField, replyKey, SAVED_SESSION } from './hooks-helpers'
import { w, world } from './hooks-world'
import { finding } from './ui-controller-helpers'

const storedTyped = (): TypedWords | null | undefined => JSON.parse(w.stored.get('s:session-1') ?? '{}').typed

test('words typed in an open field are saved within a second, and at once when the conversation ends', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'typekey-i1' })
  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Use De', kind: 'change' })
  await clock.advance(TYPED_SAVE_MS)
  expect(storedTyped()?.drafts.i1?.text).toBe('Use De')

  await pane.input({ key: await replyKey(pane, 'i1'), text: 'Use Deno', kind: 'change' })
  expect(storedTyped()?.drafts.i1?.text).toBe('Use De')
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 'session-1' } as never)
  expect(storedTyped()?.drafts.i1?.text).toBe('Use Deno')
  expect(w.sent).toEqual([])
})

test('the desktop saves an edit in the open field even when the app gives no notice before quitting', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  on('ui.focus', () => ({}))
  w.surfaces = ['desktop']
  w.paneState = { isShown: true, isFocused: true }
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: null, isInteractive: false })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'typekey-i1' })
  const key = await replyKey(pane, 'i1')
  await pane.input({ key, text: 'Use', kind: 'change' })
  await pane.input({ key, text: 'Use Deno', kind: 'change' })
  await clock.settle()
  expect(storedTyped()?.drafts.i1?.text).toBe('Use Deno')
  await pane.input({ key, text: '', kind: 'change' })
  await clock.settle()
  expect(storedTyped()).toBe(null)
  expect(w.sent).toEqual([])
})

test('a new process shows the words an earlier one saved when Reply opens, sends them only on Send, and then forgets them', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const typed: TypedWords = { drafts: { i1: { text: 'Use Deno', since: 950_000 } }, sent: {} }
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, typed }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect(await replyField(pane, 'i1')).toBeUndefined()
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe('Use Deno')
  await clock.advance(SETTLED_MS)
  expect(w.sent).toEqual([])
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  expect(storedTyped()).toEqual(typed)

  await pane.press({ key: 'send-i1' })
  await clock.advance(SETTLED_MS)
  expect(w.sent).toEqual(['Re "Use Node or Python?": Use Deno'])
  await promptIn($, 'session-1', 'Re "Use Node or Python?": Use Deno')
  await clock.settle()
  expect(storedTyped()).toBe(null)
})

test('words typed on the sample are never saved to the real session', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  await $.command.run({ command: 'inbox', args: 'demo' } as never)
  const pane = await $.ui.mount(PANE)
  await clock.advance(SETTLED_MS)
  await pane.press({ key: 'title-d17' })
  await clock.advance(SETTLED_MS)
  await pane.press({ key: 'typekey-d17' })
  await pane.input({ key: await replyKey(pane, 'd17'), text: 'Sample words', kind: 'change' })
  await clock.advance(TYPED_SAVE_MS * 2)
  await pane.press({ key: 'hide-demo' })
  await clock.advance(TYPED_SAVE_MS * 2)
  await clock.settle()
  expect(storedTyped() ?? null).toBe(null)
})

test('a sent reply that never arrived is back in its field once the saved session can be read again', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const reply = { isConfirmed: false, atBefore: null, isDraftCleared: true, text: 'Use Deno' }
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, typed: { drafts: {}, sent: { i1: reply } } }))
  w.storeRefusal = 'the store is busy'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  w.ledgerReply = 'NONE'
  await $.turn.complete({ answer: 'ok', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.settle()
  w.storeRefusal = undefined
  await pane.press({ key: 'read-again' })
  await clock.advance(SETTLED_MS)
  await clock.settle()
  expect(storedTyped()?.drafts.i1?.text).toBe('Use Deno')
  await pane.press({ key: 'typekey-i1' })
  expect((await replyField(pane, 'i1'))?.props.value).toBe('Use Deno')
})

test('words typed while the saved session could not be read stay on their own finding, and so do the saved ones', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const typed: TypedWords = { drafts: { f1: { text: 'Fix it later', since: 950_000 } }, sent: {} }
  const findings = [{ ...finding('f1'), title: 'The build is slow' }]
  const ledger = { ...SAVED_SESSION.ledger, items: [], findings }
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, ledger, typed }))
  w.storeRefusal = 'the store is busy'
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await promptIn($, 'session-1')
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'Old.',
  })
  await clock.settle()
  await pane.press({ key: 'tab-findings' })
  await clock.advance(SETTLED_MS)
  await pane.press({ key: 'typekey-f1' })
  await pane.input({ key: await replyKey(pane, 'f1'), text: 'Rewrite it', kind: 'change' })
  await clock.settle()

  w.storeRefusal = undefined
  await pane.press({ key: 'tab-needsYou' })
  await clock.advance(SETTLED_MS)
  await pane.press({ key: 'read-again' })
  await clock.advance(TYPED_SAVE_MS)
  await clock.settle()
  const stored = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  const wordsByTitle = stored.ledger.findings.map((f: { id: string; title: string }) => [
    f.title,
    stored.typed.drafts[f.id]?.text,
  ])
  expect(wordsByTitle).toEqual([
    ['The build is slow', 'Fix it later'],
    ['README is stale', 'Rewrite it'],
  ])
  expect(w.sent).toEqual([])
})
