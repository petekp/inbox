import { expect, test } from 'bun:test'

import { DECIDED_ID } from '../../core/view/decided-line'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { prMarkId } from '../../core/view/pr-rows'
import { DOT } from '../../core/view/rows'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { REVIEW_STEP, withLateReview } from '../../tests/review-ask-session'
import { BLOCKED_PR, FIX_REF } from '../../tests/session-helpers'
import { contractSessions } from '../../tests/view-contract-sessions'
import type { Button } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import type { LookScreen } from '../src/draw'
import { notSentLine, type RowLine } from '../src/out'
import { demoScreen, NOW, outOn, sentOut, uiOn } from './fixtures'

function choiceScreen(canChangeChoices = true) {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')

  return { ...demoScreen(), view: sessionView(found.session, NOW, SETTLED_MS, NO_HOLDS), canChangeChoices }
}

const choiceIn = (blocks: ReturnType<typeof tabBlocks>) => {
  const choice = blocks.find(b => b.kind === 'choice-reason')
  if (choice?.kind !== 'choice-reason') throw new Error('the page draws no open choice')

  return choice
}

const openedOn = (screen: LookScreen, more: Parameters<typeof uiOn>[1] = {}) => {
  const [choice] = screen.view.steps.decided?.choices ?? []
  if (!choice) throw new Error('the page has no choice')

  return tabBlocks(screen, uiOn('overview', { statusUnfolded: [DECIDED_ID, choice.foldId], ...more }))
}

test('the choices stand behind one line, then on a line each, and only an open one says why', () => {
  const screen = choiceScreen()
  const shownOf = (blocks: ReturnType<typeof tabBlocks>) =>
    blocks.flatMap(b => (b.kind === 'choice' ? [b.title] : b.kind === 'choice-reason' ? [b.why] : []))
  const titles = screen.view.steps.decided?.choices.map(c => c.text) ?? []
  expect(titles).toHaveLength(2)
  expect(shownOf(tabBlocks(screen, uiOn('overview')))).toEqual([])
  expect(shownOf(tabBlocks(screen, uiOn('overview', { statusUnfolded: [DECIDED_ID] })))).toEqual(titles)
  expect(shownOf(openedOn(screen))).toHaveLength(titles.length + 1)
})

test('a choice the agent made alone offers Change this, then its field, then says the reply is on its way', () => {
  const screen = choiceScreen()
  const closed = openedOn(screen)
  const { id, buttons, field } = choiceIn(closed)
  expect(buttons.map(b => b.label)).toEqual(['Change this'])
  expect(field).toBeNull()
  expect(choiceIn(openedOn(screen, { typing: id })).field).not.toBeNull()

  const out = choiceIn(outOn(closed, id, 'type', 'Send', 'talk'))
  expect(out.buttons).toEqual([])
  expect(out.feedback).not.toBeNull()
})

test('a choice offers no Change this when its host takes no reply to one', () => {
  expect(choiceIn(openedOn(choiceScreen(false))).buttons).toEqual([])
})

const PR_ROW = prMarkId(FIX_REF)

function reviewStepWith(changes: Partial<LookScreen> = {}) {
  const view = sessionView(withLateReview(emptySession(), NOW), NOW, SETTLED_MS, NO_HOLDS)
  const step = tabBlocks({ ...demoScreen(), view, ...changes }, uiOn('overview')).find(b => b.id === REVIEW_STEP)
  if (step?.kind !== 'status') throw new Error('the page draws no step')
  const [line] = step.under
  const [number] = step.numbers ?? []
  const [key] = step.buttons

  return { state: line?.text, isError: line?.isError === true, number, key }
}

const pressOf = (b: Button | null | undefined) => {
  if (b?.does?.is !== 'press' || b.does.kind === null) throw new Error('the button sends no press')

  return { ...b.does, kind: b.does.kind }
}

const LATE = `Waiting on a reviewer${DOT}1d`

test('a PR whose review is a day late offers Ask again, which reads the PR first and is out from the press', () => {
  const { state, key } = reviewStepWith()
  expect(state).toBe(LATE)
  const { press, kind, effects } = pressOf(key)
  expect(press).toEqual({ action: 'pr-ask-review', ref: FIX_REF })
  expect(effects).toMatchObject([{ kind: 'refresh-prs' }])

  const outs = [sentOut(PR_ROW, press.action, 'Ask again', kind, effects)]
  const pressed = reviewStepWith({ prPresses: { outs, lines: {} } })
  expect([pressed.state, pressed.key?.label, pressed.key?.isOut]).toEqual([LATE, 'Asking for a review…', true])
})

test('an Ask again that did not reach the session says why on the PR’s line, with the button back', () => {
  const prPresses = { outs: [], lines: { [PR_ROW]: notSentLine('this session ended.') } }
  expect(reviewStepWith({ prPresses })).toMatchObject({
    state: 'Not sent: this session ended.',
    isError: true,
    key: { label: 'Ask again', isOut: false },
  })
})

test('a PR line whose Ask again was not sent also says that its page did not open', () => {
  const unsent = notSentLine('this session ended.')
  const failed = { ...notSentLine('no browser.'), isOpen: true as const, above: unsent }
  const state = (line: RowLine) => reviewStepWith({ prPresses: { outs: [], lines: { [PR_ROW]: line } } }).state
  expect(state(failed)).toBe(`Not sent: this session ended.${DOT}Not sent: no browser.`)
  expect(state(unsent)).toBe('Not sent: this session ended.')
})

test('the number opens the PR, and says so while Ask again and the line stay as they were', () => {
  const { number } = reviewStepWith()
  expect(number).toMatchObject({ text: '#12', opening: null })
  const { press, kind, effects } = pressOf(number?.open)
  expect(press).toEqual({ action: 'pr-open', ref: FIX_REF })
  expect(effects).toMatchObject([{ kind: 'open', target: BLOCKED_PR.url }])

  const outs = [sentOut(PR_ROW, press.action, 'Open PR', kind, effects)]
  expect(reviewStepWith({ prPresses: { outs, lines: {} } })).toMatchObject({
    state: LATE,
    number: { opening: 'opening' },
    key: { label: 'Ask again', isOut: false },
  })
})

test('a PR line offers no Ask again when its host does not know the press', () => {
  const remoteActions = REMOTE_ACTIONS.filter(a => a !== 'pr-ask-review')
  const { state, number, key } = reviewStepWith({ remoteActions })
  expect([state, number?.text, key]).toEqual([LATE, '#12', undefined])
})
