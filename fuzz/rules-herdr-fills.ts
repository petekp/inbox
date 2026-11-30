import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'
import type { Painted } from '../herdr/tests/gpui-stand-in'
import { easeOut } from '../herdr/src/panel-steps'
import { baseOf } from './rules-herdr-vanish'

type ShownText = { at: number; block: string; text: string; opacity: number; share: number }
type At = (t: number) => Pick<Failure, 'look' | 'at' | 'after'>
type Tween = { from: number; target: number; at: number; ms: number }

const FRAME_MS = 16
/** How far a fill's opacity may drop in one frame. A fade moves it less: about 0.2 a frame for the quickest. */
const JUMP = 0.3
/** How bright a text of the row must still show in the frame its fill drops. */
const SHOWS = 0.5
/** How long after the drop the rule looks for the text to go. */
const WINDOW_MS = 1000
/** The opacity at or under which a text has gone. */
const GONE = 0.01

/** Whether a box is one a row's highlight fills: its content box at rest, or the layer under it as it moves. */
const isHighlight = (id: string | null) => id?.startsWith('fit ') === true || id?.startsWith('highlight ') === true

const tweenAt = (s: Tween, t: number): number =>
  s.ms <= 0 || t >= s.at + s.ms ? s.target : s.from + (s.target - s.from) * easeOut(Math.max(0, t - s.at) / s.ms)

/**
 * The opacity each block's highlight shows in each frame, from the draws the look makes: the brightest of the boxes in
 * its box that draw it, each at the opacity its own and its parents' fades have reached. Buttons and other fills are
 * left out.
 */
function fillsOf(run: HerdrRun, end: number): Map<string, { at: number; opacity: number }[]> {
  const tweens = new Map<string, Tween>()
  const frames = new Map<string, { at: number; opacity: number }[]>()
  let next = 0
  run.draws.forEach((d, i) => {
    const seen = new Set<string>()
    const walk = (n: Painted) => {
      const to = n.style.opacity
      if (n.id && to !== undefined) {
        seen.add(n.id)
        const was = tweens.get(n.id)
        const at = d.at + (n.delays.get('opacity') ?? 0)
        const ms = n.transitions.get('opacity') ?? 0
        if (!was) tweens.set(n.id, { from: to, target: to, at, ms: 0 })
        else if (was.target !== to) tweens.set(n.id, { from: tweenAt(was, d.at), target: to, at, ms })
      }
      n.kids.forEach(walk)
    }
    walk(d.root)
    for (const id of [...tweens.keys()]) if (!seen.has(id)) tweens.delete(id)
    const until = Math.min(run.draws[i + 1]?.at ?? end, end)
    for (; next < until; next += FRAME_MS) {
      const shown = new Map<string, number>()
      const fill = (n: Painted, block: string | null, opacity: number) => {
        const own =
          n.id && n.style.opacity !== undefined
            ? tweenAt(tweens.get(n.id) ?? { from: 1, target: n.style.opacity, at: 0, ms: 0 }, next)
            : (n.style.opacity ?? 1)
        const inBlock = n.id?.startsWith('box ') ? baseOf(n.id.slice(4)) : block
        const at = opacity * own
        if (inBlock !== null && n.style.isFilled && isHighlight(n.id))
          shown.set(inBlock, Math.max(shown.get(inBlock) ?? 0, at))
        n.kids.forEach(k => fill(k, inBlock, at))
      }
      fill(d.root, null, 1)
      const blocks = new Set([...frames.keys(), ...shown.keys()])
      for (const b of blocks) frames.set(b, [...(frames.get(b) ?? []), { at: next, opacity: shown.get(b) ?? 0 }])
    }
  })

  return frames
}

/**
 * The `fill-drop` rule: a row's background, as the selected row draws it, drops by more than `JUMP` in one frame while
 * a text of that row still shows at `SHOWS` or more, and that text then goes within `WINDOW_MS`. The row then looks
 * unselected before it closes or changes form (#1180). A fill that drops while another row takes the selection is the
 * selection moving, which takes no fade, by design.
 */
export function fillDropFailures(run: HerdrRun, shown: ShownText[], end: number, at: At): Failure[] {
  const out: Failure[] = []
  const fills = fillsOf(run, end)
  const isTakenBetween = (block: string, from: number, to: number) =>
    run.draws.some(
      (d, i) =>
        (run.draws[i + 1]?.at ?? Infinity) > from &&
        d.at <= to &&
        d.blocks.some(b => b.kind === 'row' && b.isSelected && baseOf(b.id) !== block),
    )
  for (const [block, list] of fills) {
    for (let i = 1; i < list.length; i++) {
      const was = list[i - 1]
      const now = list[i]
      if (!was || !now || was.opacity - now.opacity <= JUMP || isTakenBetween(block, was.at, now.at)) continue
      const texts = shown.filter(s => baseOf(s.block) === block)
      const frame = texts.find(s => s.at >= now.at)?.at
      const showing = texts.filter(s => s.at === frame && s.opacity * s.share >= SHOWS)
      const goes = showing
        .sort((a, b) => b.text.length - a.text.length)
        .find(s => {
          const later = texts.filter(x => x.text === s.text && x.at > s.at && x.at <= s.at + WINDOW_MS)
          const last = later.at(-1)
          return last === undefined || last.opacity * last.share <= GONE || last.at < s.at + WINDOW_MS - FRAME_MS
        })
      if (frame === undefined || frame - now.at >= FRAME_MS || !goes) continue
      const goneAt = texts.find(x => x.text === goes.text && x.at > goes.at && x.opacity * x.share <= GONE)?.at
      out.push({
        ...at(now.at),
        rule: 'fill-drop',
        detail: `the background of ${block} dropped from ${was.opacity.toFixed(2)} to ${now.opacity.toFixed(2)} in one frame while "${goes.text}" showed at ${goes.opacity.toFixed(2)}${goneAt === undefined ? '' : `, before it went ${goneAt - now.at} ms later`}`,
        seen: { was, now, text: goes },
      })
      break
    }
  }

  return out
}
