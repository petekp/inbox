import { RUNNING_FRAMES } from '../core/view/help'
import { CUT_OPACITY } from '../core/view/row-motion'
import { SHOWN_OPACITY } from '../herdr/tests/frame-grid'
import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'
import type { Block } from '../herdr/src/blocks'
import { baseOf, isInputDrawOf } from './rules-herdr-vanish'

type ShownText = {
  at: number
  block: string
  place: string
  text: string
  opacity: number
  share: number
  top: number
  height: number
}
type At = (t: number) => Pick<Failure, 'look' | 'at' | 'after'>

const FRAME_MS = 16
/** How many frames after a draw the view moves as the person's, as the host's answer to a press, belong to it. */
const ANSWER_FRAMES = 3
/** How the frame stand-in names a text field's text. */
const FIELD_TEXT = 'text field: '
const isShown = (s: ShownText) => s.opacity * s.share >= CUT_OPACITY && s.text.trim() !== ''
const stem = (t: string) => t.replace(/…$/, '')
const isRunningMark = (text: string) => (RUNNING_FRAMES as readonly string[]).includes(text)
/** Words that differ only in their numbers, as a count of running checks, which change in place by design. */
const isCountOn = (a: string, b: string) => a.replace(/\d+/g, '#') === b.replace(/\d+/g, '#')
/** Words that go on from each other, as a title's cut form and its whole form, which wrap at different places. */
const isGoingOn = (a: string, b: string) => b.startsWith(stem(a)) || a.startsWith(stem(b)) || b.endsWith(a)
/** Whether `text` is a status a block draws, as a row's "Sending…" or a PR check's "Refreshing PR #31…". */
function isStatus(b: Block | undefined, text: string): boolean {
  if (b?.kind === 'row') return b.feedback?.text === text || b.heldLine?.text === text
  if (b?.kind === 'pr') return b.feedback?.text === text || b.error === text
  return b?.kind === 'empty' && b.under?.feedback?.text === text
}

/** Whether two texts overlap by at least half the shorter one's height. */
const isOver = (a: ShownText, b: ShownText) =>
  Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top) >= Math.min(a.height, b.height) / 2

/** Whether `came` is the other form of words `before` showed under it, as a title's cut form after its whole one. */
const isOtherForm = (came: ShownText, before: ShownText[]) =>
  before.some(
    b => baseOf(b.block) === baseOf(came.block) && isShown(b) && isOver(b, came) && isGoingOn(b.text, came.text),
  )

/**
 * The `swap-in-place` rule: a text that shows at `CUT_OPACITY` or more of opacity times share does not go in one frame
 * while a text with other words comes where it drew, in the same block, at `SHOWN_OPACITY` or more. Words swapped in
 * one frame read as a flicker. It judges every draw but those that follow the person's own key, click or typing, and a
 * new page's first. A draw that brings the host's answer to their press, and the next `ANSWER_FRAMES` frames, show what
 * the answer brings at once, by design, so there it judges only a status, as the "Sending…" or "Refreshing PR #31…" a
 * press brought: the press has shown, and a status whose kind changes fades out while its space holds. Words that
 * differ only in their numbers, as a count or a timer, a row's age, which turns to "now" when the row changes, and a
 * row's or a Status line's mark change in place by design. Words that go on from each other, as a title's two forms,
 * and a text field that opens over the lines it takes the place of, are left out too. A mark that goes as the title
 * beside it takes its other form is no swap, since the title took the place of its own words. `vanish` counts such a swap as a
 * change, so it misses it.
 */
export function swapFailures(run: HerdrRun, shown: ShownText[], at: At): Failure[] {
  const out: Failure[] = []
  const frames = new Map<number, ShownText[]>()
  for (const s of shown) frames.set(s.at, [...(frames.get(s.at) ?? []), s])
  const times = [...frames.keys()].sort((a, b) => a - b)
  const isOwnInput = isInputDrawOf(run, true)
  const isPage = (t: number) => run.pageAt.some(s => s > t - FRAME_MS && s <= t)
  const viewInput = run.steps.filter(s => s[2] === 'input' || s[2] === 'answer').map(s => s[0])
  const isAnswer = (t: number) => viewInput.some(s => s > t - ANSWER_FRAMES * FRAME_MS && s <= t)
  const keyOf = (s: ShownText) => `${baseOf(s.block)}|${s.text}`
  const blockAt = (t: number, block: string) =>
    run.draws.findLast(d => d.at <= t)?.blocks.find(x => x.id === baseOf(block))
  const isCounted = (t: number, s: ShownText) => {
    const b = blockAt(t, s.block)
    const isMark = (b?.kind === 'row' || b?.kind === 'status') && b.mark?.text === s.text
    return isRunningMark(s.text) || isMark || (b?.kind === 'row' && b.age === s.text)
  }
  const drawnAt = (t: number) => new Set((frames.get(t) ?? []).filter(s => s.opacity > 0).map(keyOf))
  for (let i = 1; i < times.length; i++) {
    const t = times[i] ?? 0
    const was = times[i - 1] ?? 0
    if (isOwnInput(t) || isPage(t)) continue
    const isJudged = (s: ShownText) => !isAnswer(t) || isStatus(blockAt(was, s.block), s.text)
    const wasDrawn = drawnAt(was)
    const nowDrawn = drawnAt(t)
    const went = (frames.get(was) ?? []).filter(
      s => isShown(s) && !nowDrawn.has(keyOf(s)) && !isCounted(was, s) && isJudged(s),
    )
    for (const s of went) {
      const isMark = s.place.startsWith('mark ')
      const came = (frames.get(t) ?? []).find(
        n =>
          baseOf(n.block) === baseOf(s.block) &&
          n.opacity * n.share >= SHOWN_OPACITY &&
          n.text.trim() !== '' &&
          !wasDrawn.has(keyOf(n)) &&
          isOver(s, n) &&
          !n.text.startsWith(FIELD_TEXT) &&
          !isCountOn(s.text, n.text) &&
          !isGoingOn(s.text, n.text) &&
          !isCounted(t, n) &&
          !(isMark && isOtherForm(n, frames.get(was) ?? [])),
      )
      if (!came) continue
      out.push({
        ...at(t),
        rule: 'swap-in-place',
        detail: `"${s.text}" in ${baseOf(s.block)} went from ${s.opacity.toFixed(2)} to gone in one frame${isAnswer(t) ? ", in the host's answer to a press" : ', with no input then'}, and "${came.text}" came at ${came.opacity.toFixed(2)} in its place`,
        seen: { was: s, came },
      })
    }
  }

  return out
}
