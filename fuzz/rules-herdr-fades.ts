import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'
import { isOpenRow } from '../herdr/src/blocks'
import type { Block } from '../herdr/src/blocks'
import { draws, wordsOf } from './rules-herdr-press'
import { baseOf } from './rules-herdr-vanish'

type ShownText = { at: number; block: string; text: string; opacity: number; share: number; place: string }
type At = (t: number) => Pick<Failure, 'look' | 'at' | 'after'>

const FRAME_MS = 16
/**
 * How far a text's opacity may change in one frame. A 120 ms fade moves it about 0.2 a frame. A title's leaving form
 * fades over 60 ms and moves 0.40, then 0.32, a frame, so `fade-drop` fails a drop only when the text comes back.
 */
const JUMP = 0.3
/** How much brighter than at its row's close a text that goes may get. */
const RISE = 0.1
/** How long after a drop, or a row's close, the rules look. */
const WINDOW_MS = 1000
/** The opacity at or under which a text has gone. */
const GONE = 0.01

const isTitleAge = (s: ShownText): boolean => s.place.startsWith('age ')

/**
 * Each text's frames, by its block and its text, oldest first, with the brightest of its copies in each frame, as a
 * moved block's copy and the block at its new place, or two buttons with one label.
 */
function seriesOf(shown: ShownText[], separateAge = false): Map<string, ShownText[]> {
  const byFrame = new Map<string, Map<number, ShownText>>()
  for (const s of shown) {
    const age = separateAge && isTitleAge(s)
    const key = `${baseOf(s.block)}\n${age ? 'age\n' : 'text\n'}${s.text}`
    const frames = byFrame.get(key) ?? new Map<number, ShownText>()
    const had = frames.get(s.at)
    if (!had || s.opacity > had.opacity) frames.set(s.at, s)
    byFrame.set(key, frames)
  }

  return new Map([...byFrame].map(([key, frames]) => [key, [...frames.values()].sort((a, b) => a.at - b.at)]))
}

/**
 * The `fade-drop` rule: a text whose opacity drops by more than `JUMP` in one frame of a draw that does not follow the
 * person's key, click or typing, as the host's answer to their press, then rises by as much again within `WINDOW_MS`,
 * before their next input and before it has gone, flickers. An input that starts in the drop's own frame counts as next,
 * since that frame draws before the input's draw does. It judges a text only while its block draws the same words,
 * ages left out, as in the frame before, as "✓ Opened" does when the host takes its press: a block that changes form in a
 * press's answer shows its new form faint at once, by design. A button that dims while its press is out is left out too,
 * by design.
 */
export function fadeDropFailures(run: HerdrRun, shown: ShownText[], at: At): Failure[] {
  const out: Failure[] = []
  const isInput = (t: number) => run.inputAt.some(s => s > t - FRAME_MS && s <= t)
  for (const list of seriesOf(shown).values()) {
    for (let i = 1; i < list.length; i++) {
      const was = list[i - 1]
      const now = list[i]
      if (!was || !now || now.at - was.at > FRAME_MS || was.opacity - now.opacity <= JUMP || isInput(now.at)) continue
      const block = baseOf(now.block)
      const blockAt = (t: number) => run.draws.findLast(d => d.at <= t)?.blocks.find(b => b.id === block)
      if (drawnWords(blockAt(was.at)) !== drawnWords(blockAt(now.at))) continue
      if (isOutButton(blockAt(was.at), now.text) || isOutButton(blockAt(now.at), now.text)) continue
      const nextInput = Math.min(now.at + WINDOW_MS, ...run.inputStarts.filter(e => e.at >= now.at).map(e => e.at))
      const goneAt = list.find(s => s.at > now.at && s.opacity <= GONE)?.at ?? Infinity
      const back = list.find(s => s.at > now.at && s.at < Math.min(nextInput, goneAt) && s.opacity - now.opacity > JUMP)
      if (!back) continue
      out.push({
        ...at(now.at),
        rule: 'fade-drop',
        detail: `"${now.text}" in ${baseOf(now.block)} dropped from ${was.opacity.toFixed(2)} to ${now.opacity.toFixed(2)} in one frame, then came back to ${back.opacity.toFixed(2)} ${back.at - now.at} ms later`,
        seen: { was, now, back },
      })
      break
    }
  }

  return out
}

/** Whether `v` holds a button labelled `label` that is out, which dims while its press is out, by design. */
function isOutButton(v: unknown, label: string): boolean {
  if (Array.isArray(v)) return v.some(x => isOutButton(x, label))
  if (v === null || typeof v !== 'object') return false
  if ('label' in v && v.label === label && 'isOut' in v && v.isOut === true) return true

  return Object.values(v).some(x => isOutButton(x, label))
}

/** The words a block draws, apart from its ages, which count on between draws. */
const drawnWords = (b: Block | undefined) => JSON.stringify(wordsOf(b ?? null))

const isOpen = (b: Block | undefined) => b?.kind === 'row' && isOpenRow(b)

/** The mark a row draws on its line, which `wordsOf` leaves out since a running mark turns every frame. */
const markOf = (b: Block | undefined) => (b?.kind === 'row' ? (b.mark?.text ?? null) : null)

/**
 * The `close-rise` rule: a text that goes as its row closes or settles gets no brighter, give or take `RISE`, than it
 * shows in the first frame at or after the close, so a panel or a form that was still fading in fades out from where it
 * was. The frames draw each change at their next tick, so a fade that went on between the close and that frame went on
 * before the close was drawn. That frame counts only as far as one frame's fade, `JUMP`, above the frame before it, so
 * a close that steps a text brighter at once still fails. A text goes when it shows at `GONE` or less by the end of the
 * window, which ends `WINDOW_MS` after the close or when the row opens again. A text that draws a word the closed or
 * settled row draws too, whole, cut short or wrapped, as its title or a status that leads its closed line, is that
 * line's, not the panel's. So is a text that is the row's mark. An age is judged at the draw that removes it, since
 * a row still shows its age after its panel closes. A close is judged on the frames of its own page
 * (`run.pageAt`), since a new page draws at rest. A next page also ends the window, and a text still showing then counts
 * as gone, so a rise just before it fails.
 */
export function closeRiseFailures(run: HerdrRun, shown: ShownText[], at: At): Failure[] {
  const out: Failure[] = []
  const series = seriesOf(shown, true)
  run.draws.forEach((d, i) => {
    const before = run.draws[i - 1]
    if (!before) return
    for (const b of d.blocks) {
      const was = before.blocks.find(x => x.id === b.id)
      const isClosing = isOpen(was) && !isOpen(b)
      const isLosingAge = was?.kind === 'row' && was.age !== null && b.kind === 'row' && b.age === null
      if (!isClosing && !isLosingAge) continue
      const reopens = run.draws.find((x, j) => j > i && isOpen(x.blocks.find(y => y.id === b.id)))?.at
      const pageStart = run.pageAt.findLast(t => t <= d.at) ?? 0
      const nextPage = run.pageAt.find(t => t > d.at) ?? Infinity
      const windowEnd = Math.min(d.at + WINDOW_MS, reopens ?? Infinity)
      const isCutByPage = nextPage <= windowEnd
      const end = isCutByPage ? nextPage - 1 : windowEnd
      const closedWords = [
        ...new Set(
          run.draws
            .filter(x => x.at >= d.at && x.at <= end)
            .flatMap(x => wordsOf(x.blocks.find(y => y.id === b.id) ?? null)),
        ),
      ]
      const closedMarks = new Set(
        run.draws.filter(x => x.at >= d.at && x.at <= end).map(x => markOf(x.blocks.find(y => y.id === b.id))),
      )
      for (const list of series.values()) {
        const [first] = list
        if (!first || baseOf(first.block) !== b.id) continue
        const isLineText = closedWords.some(w => draws(first.text, w)) || closedMarks.has(first.text)
        if (isTitleAge(first) ? !isLosingAge : !isClosing || isLineText) continue
        const inWindow = list.filter(s => s.at > d.at && s.at <= end)
        const last = inWindow.at(-1)
        const isGone =
          isCutByPage || last === undefined || last.opacity * last.share <= GONE || last.at < end - FRAME_MS
        if (!isGone) continue
        const before = list.findLast(s => s.at >= pageStart && s.at < d.at)?.opacity
        const closeFrame = list.find(s => s.at >= d.at && s.at <= end)
        if (before === undefined || closeFrame === undefined) continue
        const from = Math.max(before, Math.min(closeFrame.opacity, before + JUMP))
        const peak = list
          .filter(s => s.at > closeFrame.at && s.at <= end)
          .reduce<ShownText | null>((p, s) => (p === null || s.opacity > p.opacity ? s : p), null)
        if (!peak || peak.opacity - from <= RISE) continue
        out.push({
          ...at(peak.at),
          rule: 'close-rise',
          detail: `"${peak.text}" in ${b.id} rose from ${from.toFixed(2)} to ${peak.opacity.toFixed(2)} as its row closed, ${peak.at - d.at} ms after the close`,
          seen: { closeAt: d.at, from, peak },
        })
      }
    }
  })

  return out
}
