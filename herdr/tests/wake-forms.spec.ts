import './gpui-stand-in'
import { expect, test } from 'bun:test'

const { REPORT_MS, wakeFramesOf } = await import('./wake-frames')
const { NEXT_FRAME_MS } = await import('../src/block-glide')
type Step = import('./frames').Step
const { tabBlocks } = await import('../src/draw')
const { FAINT_FADE_MS, FAINT_OPACITY } = await import('../../core/view/row-motion')
const { WAIT_OPACITY } = await import('../src/form-swap')
const { NOW, demoScreen, outOn, uiOn, withDismissedAsk, withQuestion } = await import('./fixtures')

const settleOf = (id: string) => {
  const session = withQuestion(id, {
    ask: 'Which gesture should dismiss a glance while the person who wears the glasses walks, drives or carries something in both hands, so that no glance stays over what they need to see?',
  })
  const open = tabBlocks(demoScreen(session), uiOn('needsYou', { selected: id }))
  const dismissed = tabBlocks(withDismissedAsk(id, NOW, session), uiOn('needsYou', { selected: id }))
  const steps: Step[] = [
    [0, open],
    [0, outOn(open, id, 'dismiss', 'Dismiss', 'mark'), 'input'],
    [100, dismissed],
  ]
  const { fading, shown, titles } = wakeFramesOf(steps, 600)
  const firstAt = shown.find(s => s.block === id && s.text === 'Dismissed')?.at
  const fadeAt = fading.find(
    f => firstAt !== undefined && f.at >= firstAt && f.id === `form ${id}` && f.target === 1,
  )?.at
  const movesAt = titles.find(t => t.id === id && fadeAt !== undefined && t.at >= fadeAt && !t.isBoxResting)?.at
  if (firstAt === undefined || fadeAt === undefined || movesAt === undefined)
    throw new Error(`${id} never drew its settled form, faded it in or moved its box`)

  return { firstAt, fadeAt, movesAt }
}

test.each(['d13', 'd11'])(
  'a row that settles, %s, drawn only at its wakes, starts its settled lines on the draw its size report brings',
  id => {
    const { firstAt, fadeAt } = settleOf(id)
    expect(fadeAt - firstAt).toBe(REPORT_MS)
  },
)

test.each(['d13', 'd11'])(
  'a row that settles, %s, drawn only at its wakes, starts toward its settled height within a frame of its settled lines',
  id => {
    const { firstAt, movesAt } = settleOf(id)
    expect(movesAt - firstAt).toBeLessThanOrEqual(NEXT_FRAME_MS)
  },
)

const leftShownWhenTaken = (lateMs: number) => {
  const open = tabBlocks(demoScreen(), uiOn('needsYou', { selected: 'd13' }))
  const dismissed = tabBlocks(withDismissedAsk('d13', NOW), uiOn('needsYou', { selected: 'd13' }))
  const steps: Step[] = [
    [0, open],
    [0, outOn(open, 'd13', 'dismiss', 'Dismiss', 'mark'), 'input'],
    [16, dismissed],
  ]
  const samples = wakeFramesOf(steps, 400, 0, 1, { from: 16, ms: lateMs }).samples.filter(s => s.id === 'form d13')
  const takenAt = samples.findIndex(s => s.at > 16 && s.opacity === WAIT_OPACITY)
  const before = samples[takenAt - 1]
  if (takenAt < 1 || before === undefined) throw new Error('d13 never took its settled form')

  return before.opacity
}

test.each([0, 8, NEXT_FRAME_MS])(
  'a row that settles, with the draw that starts its old lines fading %i ms late, takes its new form only once they show faint',
  lateMs => {
    expect(leftShownWhenTaken(lateMs)).toBeLessThanOrEqual(FAINT_OPACITY)
  },
)

const darkSpansAfterUndo = (
  session: ReturnType<typeof withQuestion> | undefined,
  undoAt: number,
  answerMs: number,
  lateMs: number,
) => {
  const open = tabBlocks(demoScreen(session), uiOn('needsYou', { selected: 'd13' }))
  const dismissed = tabBlocks(withDismissedAsk('d13', NOW, session), uiOn('needsYou', { selected: 'd13' }))
  const steps: Step[] = [
    [0, open],
    [0, dismissed, 'input'],
    [16, dismissed],
    [undoAt, open, 'input'],
    [undoAt + answerMs, open],
  ]
  const dark = wakeFramesOf(steps, undoAt + 800, lateMs, 1)
    .samples.filter(s => s.id === 'form d13' && s.at >= undoAt && s.opacity < FAINT_OPACITY / 2)
    .map(s => s.at)
  const spans: { from: number; to: number }[] = []
  for (const at of dark) {
    const last = spans.at(-1)
    if (last && at - last.to <= 1) last.to = at
    else spans.push({ from: at, to: at })
  }

  return spans.map(s => s.to - s.from + 1)
}

test.each([150, 300, 450])(
  'a row Undo brings back at its press %i ms after Dismiss, drawn only at its wakes, leaves its form under the title dark for no more than the frame that lays it out while its row regrows',
  undoAt => {
    const taller = withQuestion('d13', { ask: 'Show glances while walking or driving?', options: ['No'], rec: 'No' })
    for (const session of [undefined, taller])
      for (const answerMs of [40, 130, 250])
        for (const lateMs of [0, NEXT_FRAME_MS])
          expect({
            isTaller: session !== undefined,
            answerMs,
            lateMs,
            spans: darkSpansAfterUndo(session, undoAt, answerMs, lateMs).filter(
              ms => ms > NEXT_FRAME_MS + lateMs + FAINT_FADE_MS,
            ),
          }).toEqual({ isTaller: session !== undefined, answerMs, lateMs, spans: [] })
  },
)
