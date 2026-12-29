import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { SETTLED_MS } from '../core/view/timing'
import { TYPED_SAVE_MS } from '../core/view/typed-words'
import type { TypedWords } from '../types'
import { PANE, promptIn, replyField, replyKey, SAVED_SESSION, selectRow } from './hooks-helpers'
import { arrive, w, world } from './hooks-world'
import { finding } from './ui-controller-helpers'

function findingId(result: unknown) {
  const id = String(result).match(/\bf\d+\b/)?.[0]
  if (!id) throw new Error('missing close id for the new finding')
  return id
}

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
  const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  expect(saved.ledger.items).toMatchObject(SAVED_SESSION.ledger.items)
  expect(saved.typed ?? null).toBe(null)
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
  const record = await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'Old.',
  })
  await clock.settle()
  await pane.press({ key: 'tab-findings' })
  await clock.advance(SETTLED_MS)
  const id = findingId(record.result)
  await pane.press({ key: 'typekey-' + id })
  await pane.input({ key: await replyKey(pane, id), text: 'Rewrite it', kind: 'change' })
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
  await $.tool.call({ tool: 'mcp__inbox__close', id, reason: 'README corrected' })
  await clock.settle()
  const after = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  expect(after.ledger.findings.map((f: { title: string }) => f.title)).toEqual(['The build is slow'])
  expect(after.typed?.drafts.f1?.text).toBe('Fix it later')
  expect(w.sent).toEqual([])
})

for (const scenario of ['queued', 'edited', 'refused', 'held'] as const) {
  test(`Read again keeps the correct words and delivery when a reply is ${scenario}`, async ($, on) => {
    const isEdited = scenario === 'edited'
    const isHeld = scenario === 'held'
    const isRefused = scenario === 'refused'
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
    w.storeRefusal = 'the store is busy'
    w.paneState = { isShown: true, isFocused: true }
    w.ledgerReply = 'NONE'
    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await promptIn($, 'session-1')
    await clock.settle()
    const pane = await $.ui.mount(PANE)
    const record = await $.tool.call({
      tool: 'mcp__inbox__record',
      kind: 'finding',
      finding_kind: 'issue',
      title: 'README is stale',
      detail: 'Old.',
    })
    const id = findingId(record.result)
    await clock.settle()
    await pane.press({ key: 'tab-findings' })
    await clock.advance(SETTLED_MS)
    await pane.press({ key: 'typekey-' + id })
    const write = async (text: string) => pane.input({ key: await replyKey(pane, id), text, kind: 'change' })
    await write('On Friday')
    let refuse = () => {}
    w.submitAnswer = isRefused ? { drop: 'offline', beforeDrop: () => new Promise<void>(r => (refuse = r)) } : 'hold'
    w.inFlight.push(pane.press({ key: 'send-' + id }))
    await clock.advance(isHeld ? 1 : SETTLED_MS)
    await clock.settle()
    expect(w.sent).toHaveLength(isHeld ? 0 : 1)
    if (isEdited) {
      await selectRow(pane, id)
      await clock.advance(SETTLED_MS)
      await pane.press({ key: 'typekey-' + id })
      await write('Try next week')
      await clock.settle()
    }
    w.storeRefusal = undefined
    await pane.press({ key: 'tab-needsYou' })
    await clock.advance(isHeld ? 1 : SETTLED_MS)
    await pane.press({ key: 'read-again' })
    await clock.settle()
    const read = () => JSON.parse(w.stored.get('s:session-1') ?? '{}')
    const before = read()
    if (!isEdited) expect(before.typed?.sent[id]).toBeDefined()
    if (isHeld) await clock.advance(SETTLED_MS)
    refuse()
    await arrive($)
    await clock.settle()
    await clock.advance(TYPED_SAVE_MS)
    const after = read()
    expect(before.lastActions[id]?.delivery?.state).toBe(isHeld ? 'held' : 'queued')
    const kept = isEdited ? 'Try next week' : undefined
    expect(before.typed?.drafts[id]?.text).toBe(isHeld ? 'On Friday' : kept)
    expect(after.lastActions[id]?.delivery?.state).toBe(isRefused ? 'failed' : 'arrived')
    expect(after.sent).toEqual([])
    expect(after.typed?.sent[id]).toBeUndefined()
    expect(after.typed?.drafts[id]?.text).toBe(isRefused ? 'On Friday' : kept)
    expect(w.sent).toHaveLength(1)
    if (isRefused) {
      await pane.press({ key: 'tab-findings' })
      await clock.advance(SETTLED_MS)
      if (!(await pane.find({ key: 'typekey-' + id }))) await selectRow(pane, id)
      await clock.advance(SETTLED_MS)
      await pane.press({ key: 'typekey-' + id })
      expect((await replyField(pane, id))?.props.value).toBe('On Friday')
    }
  })
}
