import { CUT_OPACITY } from '../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../core/view/springs'
import { SETTLED_MS } from '../core/view/timing'
import { NEXT_FRAME_MS } from '../herdr/src/block-glide'
import { isOpenRow } from '../herdr/src/blocks'
import type { Block } from '../herdr/src/blocks'
import type { Failure } from './failure'
import type { HerdrDraw, HerdrRun, Press } from './look-herdr'
import { baseOf } from './rules-herdr-vanish'

type ShownText = { at: number; block: string; place?: string; text: string; opacity: number; share: number }
type At = (t: number) => Pick<Failure, 'look' | 'at' | 'after'>

const FRAME_MS = 16
/**
 * How long after the answer's first frame what a press brought may start to show. Herdr measures a new line in the draw
 * after the one that brings it, and a growing box holds its height for a draw before it glides, so a line may first
 * show a draw and a frame later.
 */
const SHOWS_WITHIN_MS = NEXT_FRAME_MS + FRAME_MS
/** How long after a press the rule looks for what it brought, unless the next input or press comes first. */
const WINDOW_MS = 1000
/** The opacity at which a text has started to show. */
const STARTED = 0.01
/**
 * The fields of a block that hold words it draws. A row's age is left out, since the clock counts it on, apart from
 * `NEW_AGE`, which only a change to the row brings.
 */
const WORD_KEYS = new Set([
  'text',
  'label',
  'title',
  'name',
  'number',
  'lead',
  'error',
  'warning',
  'under',
  'unlisted',
  'hint',
  'aside',
  'does',
])
/** The age of a row that has just changed, as when the host takes a press on it. */
const NEW_AGE = 'now'
/** The fields whose objects hold no drawn words, such as a mark, which turns every frame while it runs. */
const SKIPPED = new Set(['id', 'mark', 'does', 'press', 'effects'])

/**
 * A drawn text with the part of its block it draws in, as its status line or its panel, so a status that reads a
 * button's label is new.
 */
const placedText = (s: ShownText) => `${s.place ?? ''}|${s.text}`

/** How the frame stand-in names a text field's text. */
const FIELD_TEXT = 'text field: '

/**
 * The words a block draws, from its fields that hold them. A text field it opens counts as the field's text. A status
 * that ends with its age counts as its words, since its age counts on between any two draws.
 */
export function wordsOf(v: unknown, key = ''): string[] {
  if (key === 'field' && v !== null && typeof v === 'object') return [FIELD_TEXT, ...wordsOf(v)]
  if (typeof v === 'string')
    return (WORD_KEYS.has(key) && v.trim() !== '') || (key === 'age' && v === NEW_AGE) ? [v] : []
  if (Array.isArray(v)) return v.flatMap(x => wordsOf(x, key))
  if (v === null || typeof v !== 'object') return []
  if ('aged' in v && v.aged !== null && typeof v.aged === 'object' && 'lead' in v.aged)
    return wordsOf({ ...v, text: v.aged.lead, aged: undefined }, key)
  return Object.entries(v).flatMap(([k, x]) =>
    SKIPPED.has(k) && typeof x !== 'string' ? [] : k === 'id' ? [] : wordsOf(x, k),
  )
}

/** Whether a drawn text draws part of a word: the word whole, a line it wraps to, or a text that holds it. */
export const draws = (text: string, word: string) =>
  text === word || (text.trim().length >= 3 && word.includes(text.replace(/…$/, ''))) || text.includes(word)

/**
 * The `press-shows` rule: the draw that answers a press shows what the press brought to its block. A press answers in
 * the person's own draw and again in the draw after the host applies its press file. What it brought is the words the
 * view gives the pressed block in its draws after the press, until the person's next input or the next press, that it
 * did not give it in the draw before, less the words that first came in a draw where a read changed it. A text shows
 * them only in a place where the frame before the press's first did not draw it (`placedText`). When the block draws one at `CUT_OPACITY` or more before the next input and
 * within `WINDOW_MS`, one must start to show within `SHOWS_WITHIN_MS` of the first frame after the press, or the
 * pressed button's label must go. A word drawn at `STARTED` or more within that time, and in every frame after it until
 * its growing box reaches it, within `HEIGHT_SETTLE_MS`, also shows the press, as a status under the buttons of a row
 * that is still opening. The host's answer also shows when a text its block showed at `CUT_OPACITY` or more, which the
 * answer takes away, starts to fade out within that time, as a status that turns into one of another kind fades out
 * before the new one fades in.
 */
export function pressShowsFailures(run: HerdrRun, shown: ShownText[], at: At): Failure[] {
  const out: Failure[] = []
  for (const p of run.presses) {
    const before = run.draws[p.draw - 1]
    const nextInput = Math.min(p.at + WINDOW_MS, ...run.inputStarts.filter(e => e.after > p.after).map(e => e.at))
    const next = Math.min(nextInput, ...run.presses.filter(x => x !== p && x.at > p.at).map(x => x.at))
    const drawnAfter = run.draws.slice(p.draw).filter(d => d.at < next)
    const after = drawnAfter.flatMap(d => d.blocks.filter(b => b.id === p.block))
    const now = after[0]
    if (!now || !before) continue
    const was = before.blocks.find(b => b.id === p.block)
    const had = new Set(wordsOf(was ?? null))
    const firstIn = new Map<string, HerdrDraw>()
    for (const d of drawnAfter)
      for (const w of wordsOf(d.blocks.find(b => b.id === p.block) ?? null)) if (!firstIn.has(w)) firstIn.set(w, d)
    const isFromRead = (w: string) => firstIn.get(w)?.fetched.has(p.block) === true
    const brought = [...firstIn.keys()].filter(w => !had.has(w) && !isFromRead(w))
    if (brought.length === 0) continue
    const first = shown.find(s => s.at >= p.at)?.at
    if (first === undefined) continue
    const from = judgedFrom(run, p, first, shown)
    if (from === null) continue
    const lastFrame = shown.findLast(s => s.at < first)?.at
    const drawnLast = shown.filter(s => s.at === lastFrame && baseOf(s.block) === p.block && s.opacity > 0)
    const drewBefore = lastFrame === undefined ? had : new Set(drawnLast.map(s => s.text))
    const drewHere = new Set(drawnLast.map(placedText))
    const isDrawnBefore = (s: ShownText) => (lastFrame === undefined ? had.has(s.text) : drewHere.has(placedText(s)))
    const isSeen = (text?: string) =>
      lastFrame === undefined ||
      shown.some(
        s =>
          s.at === lastFrame &&
          baseOf(s.block) === p.block &&
          (text === undefined || s.text === text) &&
          s.opacity * s.share >= CUT_OPACITY,
      )
    if (!isSeen() || (had.has(p.label) && !isSeen(p.label))) continue
    const ofPress = (s: ShownText) =>
      baseOf(s.block) === p.block && !isDrawnBefore(s) && brought.some(w => draws(s.text, w))
    const later = shown.find(s => s.at >= from && s.at < nextInput && ofPress(s) && s.opacity * s.share >= CUT_OPACITY)
    if (!later) continue
    const isEarly = (s: ShownText) => s.at >= from && s.at <= from + SHOWS_WITHIN_MS
    const isShown = shown.some(s => isEarly(s) && ofPress(s) && s.opacity >= STARTED && s.share > 0)
    const isDrawnFaint = (s: ShownText) => ofPress(s) && s.opacity >= STARTED
    const reached = shown.find(
      s => s.at >= from && s.at <= from + HEIGHT_SETTLE_MS && isDrawnFaint(s) && s.share > 0,
    )?.at
    const frames = [...new Set(shown.filter(s => s.at >= from && s.at <= (reached ?? from)).map(s => s.at))]
    const waitsForBox =
      reached !== undefined &&
      shown.some(s => isEarly(s) && isDrawnFaint(s)) &&
      frames.every(at => at <= from + SHOWS_WITHIN_MS || shown.some(s => s.at === at && isDrawnFaint(s)))
    const isButtonGone =
      drewBefore.has(p.label) &&
      !shown.some(s => s.at === first && baseOf(s.block) === p.block && s.text === p.label && s.opacity > 0)
    const nowWords = new Set(wordsOf(now))
    const isLeaving = (s: ShownText) =>
      !nowWords.has(s.text) &&
      drawnLast.some(
        l => placedText(l) === placedText(s) && l.opacity * l.share >= CUT_OPACITY && s.opacity < l.opacity,
      )
    const startsLeave = p.by === 'host' && shown.some(s => isEarly(s) && baseOf(s.block) === p.block && isLeaving(s))
    if (isShown || waitsForBox || isButtonGone || startsLeave) continue
    const answer = p.by === 'person' ? 'its own draw' : "the draw after the host's answer"
    out.push({
      ...at(from),
      rule: 'press-shows',
      detail: `the press "${p.label}" on ${p.block} showed nothing it brought in ${answer}: "${later.text}" first showed ${later.at - from} ms later`,
      seen: { press: p, brought, later },
    })
  }

  return out
}

/**
 * Whether a row settles or comes back between two draws, as Done or Undo makes it. Its lines fade out before its new
 * form fades in, as `docs/looks/differences-herdr-motion.md` says.
 */
const isRowFormSwap = (was: Block | undefined, now: Block) =>
  was?.kind === 'row' && now.kind === 'row' && (was.settled === null) !== (now.settled === null)

/**
 * The frame from which to judge the press `p`, or null when the pressed row's form change shows it. A row that settles
 * or comes back fades its old lines out before its new form fades in. A change in the press's own draw, or in any draw
 * until its first frame, `first`, shows the press from that fade, as when the agent closes the row in the same
 * millisecond. A change that started within `WINDOW_MS` before the press, whose new form has not yet shown at
 * `CUT_OPACITY`, holds what the press brought until that form shows, as when Undo comes while Dismiss still settles
 * the row. Such a press is judged from the frame where the new form starts to show.
 */
function judgedFrom(run: HerdrRun, p: Press, first: number, shown: ShownText[]): number | null {
  const blockAt = (i: number) => run.draws[i]?.blocks.find(b => b.id === p.block)
  const swapsAt = (i: number) => {
    const b = blockAt(i)
    return i > 0 && b !== undefined && isRowFormSwap(blockAt(i - 1), b)
  }
  const lastAt = Math.max(first, run.draws[p.draw]?.at ?? first)
  for (let i = p.draw; (run.draws[i]?.at ?? Infinity) <= lastAt; i++) if (swapsAt(i)) return null
  const start = run.draws.findLastIndex((d, i) => i < p.draw && d.at >= p.at - WINDOW_MS && swapsAt(i))
  if (start < 0) return first
  const had = new Set(wordsOf(blockAt(start - 1)))
  const brought = wordsOf(blockAt(start)).filter(w => !had.has(w))
  const startAt = run.draws[start]?.at
  if (startAt === undefined) return first
  const ofNewForm = (s: ShownText) =>
    baseOf(s.block) === p.block && !had.has(s.text) && brought.some(w => draws(s.text, w))
  const isShown = shown.some(s => s.at >= startAt && s.at < p.at && ofNewForm(s) && s.opacity * s.share >= CUT_OPACITY)
  if (brought.length === 0 || isShown) return first

  return shown.find(s => s.at >= first && ofNewForm(s) && s.opacity >= STARTED && s.share > 0)?.at ?? null
}

/** A block as it draws, apart from its ages, which count on between any two draws. */
const drawnForm = (b: Block | undefined) =>
  JSON.stringify(b ?? null, (k, v) => (k === 'age' || k === 'aged' ? undefined : v))

const isOpenBlock = (b: Block | undefined) => b?.kind === 'row' && isOpenRow(b)

/** The fields of a row that only its open form draws, or that open or close it. */
const OPEN_PARTS = new Set([
  'isSelected',
  'isCollapsed',
  'body',
  'buttons',
  'field',
  'connector',
  'sideBySide',
  'warning',
])

/** A block's drawn form without its age and the parts only its open form draws, so an open and a close leave it alone. */
const formWithoutOpen = (b: Block | undefined) =>
  JSON.stringify(b ?? null, (k, v) => (k === 'age' || k === 'aged' || OPEN_PARTS.has(k) ? undefined : v))

/**
 * The `press-hand-off` rule: a press whose block took its new form in the person's own draw draws that block the same
 * when its host's answer lands within the settle window, so the row neither moves nor draws a second time. A host that
 * refused the press gives the row back its earlier form, which the row's motion shows. When the answers to two presses on
 * one block land in one draw, as the Herdr app draws once per frame, the draw shows the last one, so only that one is
 * judged. An answer that lands in the draw of a person's input that opened or closed the block, and changed nothing
 * else in it, is not judged, since the input changed the block, as a click on another row closes this one. Nor is an
 * answer that lands in the draw of another press on the same block, since that press draws its own form there, or in a
 * draw that also brings an event of the agent's, such as its close of the row. Nor is a press whose block an event of
 * the agent's changed from the press's own draw until its answer, as a close in the same moment, since the host then
 * answers a row the agent changed, and may refuse the press there.
 */
export function handOffFailures(run: HerdrRun, at: At): Failure[] {
  const out: Failure[] = []
  const blockIn = (draw: number, id: string) => run.draws[draw]?.blocks.find(b => b.id === id)
  const hosts = run.presses.filter(p => p.by === 'host')
  const isLastInDraw = (h: Press) =>
    !hosts.some(o => o !== h && o.block === h.block && o.draw === h.draw && o.at >= h.at)
  for (const host of hosts.filter(isLastInDraw)) {
    const person = run.presses.findLast(
      p => p.by === 'person' && p.block === host.block && p.label === host.label && p.at <= host.at,
    )
    if (!person || host.at - person.at >= SETTLED_MS) continue
    const pressed = blockIn(person.draw, person.block)
    if (!pressed || !isRowFormSwap(blockIn(person.draw - 1, person.block), pressed)) continue
    const before = blockIn(host.draw - 1, host.block)
    const after = blockIn(host.draw, host.block)
    const draw = run.draws[host.draw]
    const isDrawnWithPress = run.presses.some(
      p => p !== person && p.by === 'person' && p.block === host.block && p.draw === host.draw,
    )
    const lastAt = run.draws[host.draw - 1]?.at ?? -Infinity
    const isDrawnWithAgent = draw !== undefined && run.agentAt.some(t => t > lastAt && t <= draw.at)
    const isAgentDraw = (i: number) =>
      run.agentAt.some(t => t > (run.draws[i - 1]?.at ?? -Infinity) && t <= (run.draws[i]?.at ?? -Infinity))
    const drawsBetween = Array.from({ length: host.draw - person.draw }, (_, k) => person.draw + k)
    const isChangedByAgent = drawsBetween.some(
      i => isAgentDraw(i) && drawnForm(blockIn(i - 1, host.block)) !== drawnForm(blockIn(i, host.block)),
    )
    const isOnlyOpenedOrClosedByInput =
      draw !== undefined &&
      run.inputAt.includes(draw.at) &&
      isOpenBlock(before) !== isOpenBlock(after) &&
      formWithoutOpen(before) === formWithoutOpen(after)
    if (
      !draw ||
      !after ||
      isDrawnWithPress ||
      isDrawnWithAgent ||
      isChangedByAgent ||
      isOnlyOpenedOrClosedByInput ||
      isRowFormSwap(before, after) ||
      drawnForm(before) === drawnForm(after)
    )
      continue
    out.push({
      ...at(draw.at),
      rule: 'press-hand-off',
      detail: `the host's answer to "${host.label}" on ${host.block} drew the block again after the press had drawn it`,
      seen: { before, after },
    })
  }

  return out
}
