import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { LEAVE_FADE_MS, leaveFaintMs } from '../../core/view/row-motion'
import { inTab, item } from './tab-harness'

type Tab = Parameters<Parameters<typeof inTab>[0]>[0]

export const REFUSAL = 'The question changed before your answer reached the agent.'

const asked = (options: string[]) => ({
  ...item('i1', 'Which gesture clears a glance?', 1),
  kind: 'question' as const,
  options,
})

export const row = () => {
  const el = Array.from(document.querySelectorAll<HTMLElement>('[data-motion]')).find(e =>
    e.dataset.motion?.includes('i1'),
  )
  if (!el) throw new Error('no row for i1')
  return el
}

export async function refusedAfter(tab: Tab, { answeredMs = 30, redrawAfterMs = null as number | null } = {}) {
  const { state, moves, settle, after, answerPresses } = tab
  state.ledger = { ...state.ledger, items: [asked(['Pinch']), item('i2', 'Tag the release', 2)] }
  await import('../src/tab')
  const { read } = await import('../src/tab-ui')
  await settle()
  await read()
  await settle()
  await after(600)
  assert.ok(row().querySelector('.panel') !== null, 'the question does not open at the first read')
  const pinch = [...row().querySelectorAll<HTMLElement>('.panel button')].find(e => e.textContent?.trim() === 'Pinch')
  if (!pinch) throw new Error('row i1 has no Pinch button')
  pinch.click()
  await settle()
  assert.ok(row().querySelector('.row.settled') !== null, 'the answered question does not settle at its press')
  await after(answeredMs)
  moves.length = 0
  state.ledger = {
    ...state.ledger,
    items: [asked(['Pinch', 'Flick', 'Tap the frame']), item('i2', 'Tag the release', 2)],
  }
  const turnedAt = Date.now()
  answerPresses(REFUSAL)
  await settle()
  const leftForm = answeredMs < leaveFaintMs(1) ? '.form-left .panel' : '.form-left'
  assert.ok(row().querySelector(leftForm) !== null, 'the turned-back row drops the form it leaves as it fades')
  if (redrawAfterMs !== null) {
    await after(redrawAfterMs)
    const { tabState } = await import('../src/tab-state')
    tabState.draw()
    await settle()
  }
  const grows = moves.filter(m => m.key.includes('i1'))
  assert.ok(grows.length > 0, 'the turned-back row does not grow')

  return {
    turnedAt,
    growsAt: Math.min(...grows.map(m => m.startsAt)),
    oldFadeEnds: turnedAt - answeredMs + LEAVE_FADE_MS,
    oldFaintAt: turnedAt - answeredMs + leaveFaintMs(1),
  }
}

export const inRefusal = (context: TestContext, check: (tab: Tab) => Promise<void>) =>
  inTab(check, context, { isPressHeld: true })
