import { RUNNING_FRAMES } from '../core/view/help'
import { CUT_OPACITY } from '../core/view/row-motion'
import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'
import type { Block } from '../herdr/src/blocks'
import { isStatusUnder } from '../herdr/src/held-line'

const FRAME_MS = 16
/** How the frame stand-in names a text field's text. */
const FIELD_TEXT = 'text field: '

type ShownText = { at: number; block: string; text: string; opacity: number; share: number }
type At = (t: number) => Pick<Failure, 'look' | 'at' | 'after'>

/** A moved block's copy and its boxes at its new place carry its id, then `~from` or `~to` and the time it moved. */
export const baseOf = (block: string) => block.replace(/~(from|to) \d+$/, '')
const isShown = (s: ShownText) => s.opacity * s.share >= CUT_OPACITY && s.text.trim() !== ''
const stem = (t: string) => t.replace(/…$/, '')
const isRunningMark = (text: string) => (RUNNING_FRAMES as readonly string[]).includes(text)

/** The part of a Status line a text is: its mark, a button, or another line. */
function statusPartOf(b: Extract<Block, { kind: 'status' }>, text: string): string {
  if (b.mark?.text === text) return 'the mark'
  if (b.buttons.some(x => x.label === text)) return 'the button'
  return 'the line'
}

/**
 * What part of a block drew `text` in a draw: a row's mark, title, age, status, settled label or button, or a line. A
 * status goes under the buttons only while they show, `shown` being the texts the block showed then.
 */
function partOf(b: Block | undefined, text: string, shown: Set<string>): string {
  if (b?.kind === 'status') return statusPartOf(b, text)
  if (b?.kind !== 'row') return 'the line'
  if (b.mark?.text === text || (b.mark?.isRunning === true && isRunningMark(text))) return 'the mark'
  if (b.age === text) return 'the age'
  const isUnder = isStatusUnder(b) && b.buttons.some(x => shown.has(x.label))
  if (b.feedback?.text === text && isUnder) return 'the status under the buttons'
  if (b.feedback?.text === text || b.heldLine?.text === text) return 'the status'
  if (b.settled?.label === text || b.settled?.labelMark === text) return 'the settled label'
  if (b.buttons.some(x => x.label === text)) return 'the button'
  return b.title.startsWith(stem(text)) ? 'the title' : 'the line'
}

/** How many draws after one that follows input still belong to it, each within a frame of the one before. */
const MOVE_DRAWS = 2

/**
 * The draws that follow the person's input: each draw after their key, click or typing, each draw the view moves as
 * theirs, as the one that answers their press, and up to `MOVE_DRAWS` draws after either, each within a frame of the
 * one before, which set its move going and change a group's title and count and the tab bar's counts. A new page draws
 * at rest, so its first draw counts too.
 */
function inputDraws(
  run: HerdrRun,
  starts = [...run.inputAt, ...run.steps.filter(s => s[2] === 'input' || s[2] === 'answer').map(s => s[0])],
) {
  const moves = [...new Set(starts)].flatMap(at => {
    const draws = [at]
    for (let i = 0; i < MOVE_DRAWS; i++) {
      const last = draws.at(-1) ?? at
      const next = run.steps.find(s => s[0] > last)?.[0]
      if (next === undefined || next - last > FRAME_MS) break
      draws.push(next)
    }
    return draws
  })

  return [...moves, ...run.pageAt]
}

/**
 * Whether a frame at a time comes within a frame after a draw that follows the person's input (`inputDraws`). With
 * `isOwn`, only their own key, click or typing counts, not a draw the view moves as theirs, as the host's answer to
 * their press.
 */
export function isInputDrawOf(run: HerdrRun, isOwn = false): (t: number) => boolean {
  const inputs = isOwn ? inputDraws(run, run.inputAt) : inputDraws(run)

  return t => inputs.some(s => s > t - FRAME_MS && s <= t)
}

/**
 * The `vanish` rule: a text that shows at `CUT_OPACITY` or more of opacity times share does not go in one frame of a
 * draw that does not follow the person's input, while its block still shows. A text changed rather than went when a
 * text new in that frame goes on from it, longer, shorter or after a prefix, when its block shows as many new texts as
 * went, not counting a new text that goes on from one that went or a mark that took the place of the row's old mark, or
 * when a row's mark took another form, as a running mark that turns into a task's drawn checkbox, or the mark of the
 * form a row leaves that turns into its new form's. A text field that opens hides the lines it takes the place of at
 * once.
 */
export function vanishFailures(run: HerdrRun, shown: ShownText[], at: At): Failure[] {
  const out: Failure[] = []
  const frames = new Map<number, ShownText[]>()
  for (const s of shown) frames.set(s.at, [...(frames.get(s.at) ?? []), s])
  const times = [...frames.keys()].sort((a, b) => a - b)
  const isInputDraw = isInputDrawOf(run)
  const blockAt = (t: number, block: string) =>
    run.draws.findLast(d => d.at <= t)?.blocks.find(x => x.id === baseOf(block))
  const markAt = (t: number, block: string) => {
    const b = blockAt(t, block)
    return b?.kind === 'row' ? b.mark : null
  }
  /**
   * Whether `text` was the row `block`'s mark in a draw up to `t`, as a row that changes form draws its old form's
   * mark.
   */
  const wasMarkOf = (t: number, block: string, text: string) =>
    run.draws.some(d => {
      const b = d.at <= t ? d.blocks.find(x => x.id === baseOf(block)) : undefined
      return b?.kind === 'row' && b.mark !== null && (b.mark.text === text || (b.mark.isRunning && isRunningMark(text)))
    })
  /** The place a moved block's copy draws in: the place the block drew in the frame before the copy came. */
  const copyPlaces = new Map<string, string>()
  const placeOf = (block: string) => copyPlaces.get(block) ?? block
  const keyOf = (s: ShownText) => `${placeOf(s.block)}|${s.text}`
  const isCopy = (block: string) => /~from \d+$/.test(block)
  const movedAt = (block: string) => Number(block.match(/~to (\d+)$/)?.[1] ?? -1)
  for (const [i, t] of times.entries()) {
    const before = frames.get(times[i - 1] ?? Number.NaN) ?? []
    for (const s of frames.get(t) ?? []) {
      if (!isCopy(s.block) || copyPlaces.has(s.block)) continue
      const left = before.map(b => b.block).filter(b => baseOf(b) === baseOf(s.block) && !isCopy(b))
      copyPlaces.set(s.block, left.sort((a, b) => movedAt(a) - movedAt(b)).at(-1) ?? baseOf(s.block))
    }
  }
  for (let i = 1; i < times.length; i++) {
    const t = times[i] ?? 0
    const was = times[i - 1] ?? 0
    const before = frames.get(was) ?? []
    if (isInputDraw(t)) continue
    const now = new Map((frames.get(t) ?? []).filter(s => s.opacity > 0).map(s => [keyOf(s), s]))
    const wasShown = new Set(before.filter(isShown).map(keyOf))
    const blocksNow = new Set((frames.get(t) ?? []).map(s => baseOf(s.block)))
    const comes = [...now.values()].filter(n => !wasShown.has(keyOf(n)))
    const isGoingOn = (s: ShownText, n: ShownText) =>
      placeOf(n.block) === placeOf(s.block) &&
      (n.text.startsWith(stem(s.text)) || n.text.endsWith(s.text) || s.text.startsWith(stem(n.text)))
    const goesOn = (s: ShownText) => comes.some(n => isGoingOn(s, n))
    const isGoneOnFrom = (n: ShownText) => before.some(s => isShown(s) && !now.has(keyOf(s)) && isGoingOn(s, n))
    const isNewMark = (n: ShownText) => {
      const mark = markAt(t, n.block)
      const isMark = mark != null && (mark.text === n.text || (mark.isRunning && isRunningMark(n.text)))
      return isMark && before.some(s => placeOf(s.block) === placeOf(n.block) && !now.has(keyOf(s)) && isMarkSwap(s))
    }
    const isMarkSwap = (s: ShownText) => wasMarkOf(was, s.block, s.text) && markAt(t, s.block) !== null
    const shownIn = (block: string) =>
      new Set(before.filter(s => placeOf(s.block) === block && isShown(s)).map(s => s.text))
    const opensField = (block: string) => comes.some(n => placeOf(n.block) === block && n.text.startsWith(FIELD_TEXT))
    const gone = before.filter(
      s => isShown(s) && !now.has(keyOf(s)) && blocksNow.has(baseOf(s.block)) && !goesOn(s) && !isMarkSwap(s),
    )
    for (const block of new Set(gone.map(s => placeOf(s.block)))) {
      const went = gone.filter(s => placeOf(s.block) === block)
      const came = comes.filter(
        n => placeOf(n.block) === block && isShown(n) && !isMarkSwap(n) && !isGoneOnFrom(n) && !isNewMark(n),
      ).length
      if (opensField(block) || came >= went.length) continue
      const faint = comes.find(n => placeOf(n.block) === block && n.text.trim() !== '' && !isShown(n))
      const instead = faint ? `"${faint.text}" came at ${faint.opacity.toFixed(2)}` : 'nothing came in its place'
      for (const s of went)
        out.push({
          ...at(t),
          rule: 'vanish',
          detail: `${partOf(blockAt(was, block), s.text, shownIn(block))} "${s.text}" in ${block} went from ${s.opacity.toFixed(2)} to gone in one frame, with no input then, and ${instead}`,
          seen: s,
        })
    }
  }

  return out
}
