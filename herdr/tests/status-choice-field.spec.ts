import { expect, test } from 'bun:test'

import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { prMarkId } from '../../core/view/pr-rows'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { REVIEW_LINE, withLateReview } from '../../tests/review-ask-session'
import { FIX_REF } from '../../tests/session-helpers'
import { contractSessions } from '../../tests/view-contract-sessions'
import { tabBlocks } from '../src/draw'
import { drawOuts, notSentLine } from '../src/out'
import { demoScreen, NOW, outOn, uiOn } from './fixtures'

function choiceScreen(canChangeChoices = true) {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')

  return { ...demoScreen(), view: sessionView(found.session, NOW, SETTLED_MS, NO_HOLDS), canChangeChoices }
}

const choiceIn = (blocks: ReturnType<typeof tabBlocks>) => {
  const since = blocks.find(b => b.kind === 'since')
  const choice = since?.kind === 'since' ? since.decided[0] : undefined
  if (!choice) throw new Error('the page draws no choice')

  return choice
}

test('a choice the agent made alone offers Change this, then its field, then says the reply is on its way', () => {
  const screen = choiceScreen()
  const closed = tabBlocks(screen, uiOn('overview'))
  const { id, buttons, field } = choiceIn(closed)
  expect(buttons.map(b => b.label)).toEqual(['Change this'])
  expect(field).toBeNull()
  expect(choiceIn(tabBlocks(screen, uiOn('overview', { typing: id }))).field).not.toBeNull()

  const out = choiceIn(outOn(closed, id, 'type', 'Send', 'talk'))
  expect(out.buttons).toEqual([])
  expect(out.feedback).not.toBeNull()
})

test('a choice offers no Change this when its host takes no reply to one', () => {
  expect(choiceIn(tabBlocks(choiceScreen(false), uiOn('overview'))).buttons).toEqual([])
})

const PR_ROW = prMarkId(FIX_REF)

function reviewBlocks(canAskReview = true) {
  const view = sessionView(withLateReview(emptySession(), NOW), NOW, SETTLED_MS, NO_HOLDS)

  return tabBlocks({ ...demoScreen(), view, canAskReview }, uiOn('overview'))
}

function reviewLineIn(blocks: ReturnType<typeof tabBlocks>) {
  const line = blocks.find(b => b.kind === 'status' && b.id === REVIEW_LINE)
  if (line?.kind !== 'status') throw new Error('the page draws no line for the PR')
  const ask = line.buttons.find(b => b.label === 'Ask again')

  return { state: line.stall?.text, tone: line.stall?.tone, ask: ask && { does: ask.does, isOut: ask.isOut } }
}

test('a PR whose review is a day late offers Ask again, which reads the PR first, and its line says so at the press', () => {
  const blocks = reviewBlocks()
  const { state, ask } = reviewLineIn(blocks)
  expect(state).toBe('No review for 1 day')
  if (ask?.does.is !== 'press') throw new Error('Ask again sends no press')
  const { press, effects, kind } = ask.does
  expect(press).toEqual({ action: 'pr-ask-review', ref: FIX_REF })
  if (kind === null) throw new Error('Ask again has no kind')

  const out = reviewLineIn(outOn(blocks, PR_ROW, press.action, 'Ask again', kind, effects))
  expect(out).toEqual({ state: 'Refreshing PR #12…', tone: 'muted', ask: undefined })
})

test('an Ask again that did not reach the session says why on the PR’s line, with the button back', () => {
  const drawn = reviewLineIn(drawOuts(reviewBlocks(), [], { [PR_ROW]: notSentLine('this session ended.') }))
  expect(drawn).toMatchObject({ state: 'Not sent: this session ended.', tone: 'error', ask: { isOut: false } })
})

test('another press out on the PR leaves its line as it was', () => {
  const blocks = reviewBlocks()
  expect(reviewLineIn(outOn(blocks, PR_ROW, 'pr-open', 'View PR', 'local'))).toEqual(reviewLineIn(blocks))
})

test('a PR line offers no Ask again when its host does not know the press', () => {
  expect(reviewLineIn(reviewBlocks(false))).toMatchObject({ state: 'No review for 1 day', ask: undefined })
})
