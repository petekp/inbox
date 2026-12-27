import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { restoredUi } from '../core/view/ui-controller'
import { freshUi } from '../core/view/ui-controller-types'
import {
  settledTyped,
  typedChanges,
  typedPressOf,
  typedWords,
  withTypedChanges,
  withTypedWords,
} from '../core/view/typed-words'
import type { SentReply, Session, TypedWords, UiState } from '../types'
import {
  LOOK,
  openOn,
  question,
  read,
  replyAction,
  send,
  sessionWith,
  T0,
  withLastAction,
} from './ui-controller-helpers'

const S = sessionWith({ items: [question('i1'), question('i2')] })
const words = (text: string) => ({ text, since: T0 })
const SENT: SentReply = { pressId: 1, text: 'Use Node', atBefore: null, isConfirmed: false }
const delivered = (at: number, state: 'arrived' | 'failed'): Session =>
  withLastAction(
    S,
    'i1',
    replyAction('Use Node', at, state === 'arrived' ? { state } : { state, reason: 'The agent left.' }),
  )

const saved = (ui: UiState, s = S): TypedWords | null => {
  const typed = typedWords(ui, s.lastActions)
  return typed === null ? null : (JSON.parse(JSON.stringify(typed)) as TypedWords)
}
const reopened = (typed: TypedWords | null) => withTypedWords(restoredUi(freshUi(LOOK)), typed)

test('words typed and not sent come back after a restart, in a closed field and unsent', () => {
  const { ui } = openOn(S)
  const open = send(ui, S, { type: 'open-field', id: 'i1' }, T0 + 10)
  const typed = send(open.ui, S, { type: 'edit-draft', id: 'i1', text: 'Use Deno' }, T0 + 20)
  const back = reopened(saved(typed.ui))
  expect(back.typing).toBe(null)
  expect(back.pressesOut).toEqual({})
  expect(send(back, S, { type: 'open-field', id: 'i1' }, T0 + 99).ui.drafts.i1?.text).toBe('Use Deno')
  const emptied = send(typed.ui, S, { type: 'edit-draft', id: 'i1', text: ' ' }, T0 + 30)
  expect(saved(emptied.ui)).toBe(null)
})

test('newer words typed after a sent reply come back, and a late receipt for that reply leaves them', () => {
  const { ui } = openOn(S)
  const typed = saved({ ...ui, drafts: { i1: words('No, use Bun') }, sentReplies: { i1: SENT } })
  expect(typed).toEqual({ drafts: { i1: words('No, use Bun') }, sent: {} })
  const late = delivered(T0 + 50, 'arrived')
  expect(settledTyped(typed, late.lastActions)).toEqual(typed)
  expect(send(reopened(typed), late, { type: 'tick' }, T0 + 60).ui.drafts.i1?.text).toBe('No, use Bun')
})

test('a late receipt leaves identical words retyped before a restart', () => {
  const blank = openOn(S).ui
  const received = delivered(T0 + 80, 'arrived')
  for (const state of ['queued', 'unconfirmed'] as const) {
    const waiting = withLastAction(S, 'i1', replyAction('Use Node', T0 + 20, { state, message: 'Use Node' }))
    const pending = { ...blank, drafts: { i1: words('Use Node') }, sentReplies: { i1: SENT } }
    const shown = read(pending, waiting, T0 + 30).ui
    const opened = send(shown, waiting, { type: 'open-field', id: 'i1' }, T0 + 40).ui
    const changed = send(opened, waiting, { type: 'edit-draft', id: 'i1', text: 'Use' }, T0 + 50).ui
    const typed = send(changed, waiting, { type: 'edit-draft', id: 'i1', text: 'Use Node' }, T0 + 60).ui
    const closed = send(typed, waiting, { type: 'close-field', id: 'i1', isDiscard: false }, T0 + 70).ui
    const back = reopened(settledTyped(saved(closed, waiting), received.lastActions))
    expect(back.drafts.i1?.text).toBe('Use Node')
    expect(back.sentReplies).toEqual({})
    expect(read(closed, received, T0 + 90).ui.drafts.i1?.text).toBe('Use Node')
  }
})

test('spaces typed around a sent reply leave it sent: it goes out once, and its receipt clears the field', () => {
  const sending = send(openOn(S).ui, S, { type: 'open-field', id: 'i1' }, T0 + 10).ui
  const typed = send(sending, S, { type: 'edit-draft', id: 'i1', text: 'Use Node' }, T0 + 20).ui
  const reply = { type: 'press', press: { action: 'type', id: 'i1', text: 'Use Node' }, by: 'key' } as const
  const out = send(typed, S, reply, T0 + 30).ui
  const spaced = send(out, S, { type: 'edit-draft', id: 'i1', text: 'Use Node\n' }, T0 + 40).ui
  const back = send(spaced, S, { type: 'edit-draft', id: 'i1', text: 'Use Node' }, T0 + 50).ui
  expect(back.sentReplies.i1?.text).toBe('Use Node')
  expect(send(back, S, reply, T0 + 60).commands.filter(c => c.kind === 'press')).toEqual([])
  const closed = { ...back, typing: null, pressesOut: {} }
  expect(read(closed, delivered(T0 + 70, 'arrived'), T0 + 80).ui.drafts).toEqual({})
})

test('a sent reply keeps its words until its receipt, and a failed one keeps them after it', () => {
  const { ui } = openOn(S)
  const typed = saved({ ...ui, drafts: { i1: words('Use Node') }, sentReplies: { i1: SENT } })
  expect(JSON.stringify(typed).split('Use Node')).toHaveLength(2)
  expect(reopened(typed).sentReplies.i1?.text).toBe('Use Node')
  expect(settledTyped(typed, delivered(T0 + 50, 'arrived').lastActions)).toBe(null)
  const failed = settledTyped(typed, delivered(T0 + 50, 'failed').lastActions)
  expect(reopened(failed).drafts.i1?.text).toBe('Use Node')
})

test('a reply sent before a restart keeps its record through other news, until it arrives or can no longer be taken', () => {
  const sent = { atBefore: null, isConfirmed: false, waitsUntil: T0 + 1_000 }
  const back = reopened({ drafts: { i1: words('Use Node') }, sent: { i1: sent } })
  const news = withLastAction(S, 'i2', replyAction('Yes', T0 + 40, { state: 'arrived' }))
  const waiting = read(back, news, T0 + 50).ui
  expect(waiting.drafts.i1?.text).toBe('Use Node')
  const arrived = read(waiting, delivered(T0 + 60, 'arrived'), T0 + 70).ui
  expect([arrived.drafts, arrived.sentReplies]).toEqual([{}, {}])
  const over = read(waiting, news, T0 + 1_000).ui
  expect([over.drafts.i1?.text, over.sentReplies]).toEqual(['Use Node', {}])
})

test('the saved words of a reply whose row is gone go once the reply was confirmed, and stay while it was not', () => {
  const queued = (isConfirmed: boolean): TypedWords => ({
    drafts: {},
    sent: { i1: { atBefore: null, isConfirmed, isDraftCleared: true, text: 'Use Node' } },
  })
  expect(settledTyped(queued(true), {})).toBe(null)
  expect(settledTyped(queued(false), {})?.sent.i1?.text).toBe('Use Node')
})

test('a goal opened to edit saves nothing until the person changes it, and Edit then opens on their words', () => {
  const { ui } = openOn(S)
  const open = send(ui, S, { type: 'open-field', id: 'goal', seed: 'Ship the CLI' }, T0 + 10)
  expect(saved(open.ui)).toBe(null)
  const typed = send(open.ui, S, { type: 'edit-draft', id: 'goal', text: 'Ship the CLI today' }, T0 + 20)
  const again = send(reopened(saved(typed.ui)), S, { type: 'open-field', id: 'goal', seed: 'Ship the CLI' }, T0 + 90)
  expect(again.ui.drafts.goal?.text).toBe('Ship the CLI today')
})

test('two looks that save words on one session keep each other’s rows', () => {
  const [first, second] = [
    { drafts: { i1: words('One') }, sent: {} },
    { drafts: { i2: words('Two') }, sent: {} },
  ]
  const press = (before: TypedWords | null, now: TypedWords | null) =>
    typedPressOf(JSON.parse(JSON.stringify({ action: 'keep-typed', rows: typedChanges(before, now) })))
  const [one, two, cleared] = [press(null, first), press(null, second), press(first, null)]
  if (!one || !two || !cleared) throw new Error('a change did not read as a press')
  const both = withTypedChanges(withTypedChanges(null, one), two)
  expect(both?.drafts).toEqual({ i1: words('One'), i2: words('Two') })
  expect(withTypedChanges(both, cleared)?.drafts).toEqual({ i2: words('Two') })
  expect(typedPressOf({ action: 'keep-typed', rows: { i1: { draft: { text: 4 }, sent: null } } })).toBe(null)
})

test('the sample shows none of the words typed in the real inbox, which are back once it is hidden, without the sample’s', () => {
  const s = sessionWith({ items: [question('i1'), question('i2')] })
  const sent = send(openOn(s).ui, s, { type: 'edit-draft', id: 'i1', text: 'Maybe' }, T0 + 10)
  const typed = { ...sent.ui, sentReplies: { i2: { pressId: 1, text: 'Yes', atBefore: null, isConfirmed: false } } }
  const demo = send(typed, s, { type: 'demo', isShown: true }, T0 + 20)
  expect([demo.ui.drafts, demo.ui.sentReplies]).toEqual([{}, {}])
  const again = send(demo.ui, s, { type: 'demo', isShown: true }, T0 + 30)
  const sampled = send(again.ui, s, { type: 'edit-draft', id: 'i1', text: 'Sample words' }, T0 + 40)
  const real = send(sampled.ui, s, { type: 'demo', isShown: false }, T0 + 50)
  expect(real.ui.drafts.i1?.text).toBe('Maybe')
  expect(real.ui.sentReplies.i2?.text).toBe('Yes')
})
