import { ENTER_FADE_MS, FAINT_OPACITY, LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { NEXT_FRAME_MS } from './block-glide'
import type { RowTrack } from '../../core/view/row-motion'
import type { Glide } from './block-glide'
import type { Block, StatusLine } from './blocks'
import type { GoalBlock, ListedBlock, ProjectBlock, WorkBlock } from './project-block'
import type { SinceBlock } from './since-block'

/** The parts of a Status line, of a label heading, of the note about an absence, of a project on an empty tab, or of a project, a goal or a line of work on All, that fade on their own as they change. */
export type StatusPart = 'mark' | 'name' | 'owner' | 'numbers' | 'under' | 'was' | 'buttons'

type LabelHeading = Extract<Block, { kind: 'heading' }>

/**
 * A block whose parts fade on their own as they change: a Status line, a label heading, as the goal's with its buttons,
 * the note about an absence, a project on an empty tab, or a project's name, a goal or a line of work on All.
 */
type Parted = StatusLine | LabelHeading | SinceBlock | ProjectBlock | GoalBlock | WorkBlock | ListedBlock

const isParted = (b: Block): b is Parted =>
  b.kind === 'status' ||
  b.kind === 'since' ||
  b.kind === 'project' ||
  b.kind === 'goal' ||
  b.kind === 'work' ||
  b.kind === 'listed' ||
  (b.kind === 'heading' && b.isLabel)

const STATUS_PARTS: readonly StatusPart[] = ['mark', 'name', 'owner', 'numbers', 'under', 'was', 'buttons']

const markKeyOf = (mark: StatusLine['mark']) => (mark ? `${mark.text} ${mark.tone}` : '')
const labelsOf = (buttons: StatusLine['buttons']) => buttons.map(b => b.label).join('\n')

/** What each part of `s` shows, for the parts it has. */
function partTextsOf(s: Parted): Partial<Record<StatusPart, string>> {
  if (s.kind === 'heading') return { mark: markKeyOf(s.mark), name: s.text, buttons: labelsOf(s.buttons) }
  if (s.kind === 'since')
    return {
      name: s.title,
      under: [
        ...s.sentences.map(x => `${x.mark.text} ${x.text}`),
        s.later ?? '',
        ...s.decided.map(c => `${c.text} ${c.why ?? ''}`),
      ].join('\n'),
    }
  if (s.kind === 'project') return { name: s.name, owner: s.owner ?? '' }
  if (s.kind === 'goal') return { name: s.text, owner: s.origin ?? '' }
  if (s.kind === 'listed') return { mark: markKeyOf(s.mark), name: s.name, owner: s.owner ?? '', under: s.words ?? '' }
  if (s.kind === 'work') return { mark: `${s.isWorking}`, name: s.name ?? '', owner: s.aside ?? '', under: s.text }

  return {
    mark: markKeyOf(s.mark),
    name: `${s.name} ${s.nameTone ?? ''}`,
    owner: s.owner ? `${s.owner.text} ${s.owner.tone}` : '',
    numbers: (s.numbers ?? []).map(n => n.text).join(' '),
    under: s.under.map(l => `${l.isError ? 'error ' : ''}${l.text}`).join('\n'),
    was: s.was ?? '',
    buttons: labelsOf(s.buttons),
  }
}

const partKeyOf = (s: Parted, part: StatusPart): string => partTextsOf(s)[part] ?? ''

const changedParts = (was: Parted, b: Parted): StatusPart[] =>
  STATUS_PARTS.filter(part => partKeyOf(was, part) !== partKeyOf(b, part))

/**
 * A block that changes form and has no motion of its own for it. A block that keeps its id and changes kind, as a PR's
 * block does when a fetch finds the PR closed and it becomes a settled row, fades whole, and `parts` is null. So does a
 * note or a line whose text changes, as a PR's order line when the agent orders the PRs again. A Status
 * line fades only the `parts` that change, as its mark when the ask that held it up closes, or an ask line's words when
 * another ask takes its place. So does a label heading, as the goal's Undo when a Status answer sets a goal. What
 * changes fades out from `since` until `outUntil`, which a part that starts to change meanwhile puts off until it has
 * faded out too. The new form, `to`, draws from `inAt`, null until then, and what is new fades in once the block's box
 * is nearly at its new height, from `fromHeight`. `isBack` says the change turned back to the former form while it
 * faded out, so that form fades back in at once. `isInput` says the change came in a draw that follows the person's
 * input, so the new form shows faint at once instead of hidden.
 */
export type BlockSwap = {
  from: Block
  to: Block
  parts: StatusPart[] | null
  outUntil: number
  since: number
  inAt: number | null
  isBack: boolean
  isInput: boolean
  fromHeight: number | undefined
}

/**
 * How a block that changes form draws in this draw: what changes fades out while `isOut`, and `inWaitMs` is how long
 * a Status line's new parts wait to fade in after the block's box takes its new height, null while they wait for the
 * line to measure them.
 */
export type BlockSwapMotion = {
  from: Block
  /** The key the new form of a block that keeps its kind measures under, as `formKeyOf` says, or null. */
  formKey: string | null
  parts: StatusPart[] | null
  isOut: boolean
  isFirst: boolean
  isInput: boolean
  inWaitMs: number | null
  fromHeight: number | undefined
}

/** When a change of form ends: its new form has measured, its box has settled and what is new has faded in. */
export const endsAt = (s: Pick<BlockSwap, 'inAt'>): number =>
  (s.inAt ?? Infinity) + NEXT_FRAME_MS + HEIGHT_SETTLE_MS + ENTER_FADE_MS

/**
 * A note's, a rule's, a line's, a banner's or a top empty text's words, which change the whole block, or null for a block whose text has
 * motion of its own, as the goal's progress bar. A banner's `cause` stands in for its text, so a passing time in it changes in place. A rule's text
 * changes as the Status head does with no goal above it.
 */
const wordsOf = (b: Block): string | null =>
  (b.kind === 'note' && b.bar === undefined) || b.kind === 'rule'
    ? b.text
    : b.kind === 'line'
      ? `${b.text ?? ''}\n${b.under ?? ''}`
      : b.kind === 'banner'
        ? (b.cause ?? `${b.banner.lead}\n${b.banner.body ?? ''}`)
        : b.kind === 'empty' && b.isAtTop
          ? `${b.empty.title}\n${b.empty.hint ?? ''}`
          : null

/**
 * The parts of `was` that change in `b`: null when the whole block changes, as when it changes kind or a note's or a
 * line's text changes.
 */
function partsOf(was: Block, b: Block): StatusPart[] | null {
  if (was.kind !== b.kind) return null
  if (isParted(was) && isParted(b)) return changedParts(was, b)
  return wordsOf(was) !== wordsOf(b) ? null : []
}

const isFormOf = (s: BlockSwap, b: Block): boolean => partsOf(s.from, b)?.length === 0

const isOtherForm = (was: Block, b: Block): boolean => partsOf(was, b)?.length !== 0

function startSwap(
  was: Block,
  b: Block,
  parts: StatusPart[] | null,
  now: number,
  isInput: boolean,
  height: number | undefined,
): BlockSwap {
  const isAdded = isParted(was) && parts !== null && parts.every(part => partKeyOf(was, part) === '')

  return {
    from: was,
    to: b,
    parts,
    since: now,
    outUntil: now + NEXT_FRAME_MS + LEAVE_FADE_MS,
    inAt: isAdded || isInput ? now : null,
    isBack: false,
    isInput,
    fromHeight: height,
  }
}

/**
 * Whether a change of form may start in a block whose box glided as `glide` in its last draw, `track` its state then:
 * once its box neither enters nor leaves, or at once for a change the person's input brings to a box that shows its
 * content as it enters, so that change shows faint while the box grows, as it does at rest.
 */
export const isSwapStartable = (
  last: { glide: Glide | null; track: RowTrack } | undefined,
  now: number,
  isInput: boolean,
): boolean =>
  last !== undefined &&
  (last.glide === null || now >= last.glide.endsAt || (isInput && last.glide.isShown && last.track.state !== 'leaving'))

/**
 * The change of form in this draw, from the last one, the block last drawn, `was`, the block the view gives, `b`, and
 * the height `was` measured. A change starts only where `isSwapStartable` lets it, `isStartable`. A Status line
 * whose changed parts were all empty has nothing to fade out, so its new parts come at once. In a draw that follows
 * the person's input, `isAfterInput`, the change shows at once, as a press's answer does: a Status part takes its new form,
 * and a block that changes kind, a note or a line skips its fade out and shows its new form faint until its box is
 * nearly at the new height, so the box cuts it only while it is that faint. The note about an absence changes no words
 * on a press, only whether its text shows, so that text fades in or out as it does with no input.
 */
export function stepBlockSwap(
  last: BlockSwap | null,
  was: Block | undefined,
  b: Block,
  now: number,
  isStartable: boolean,
  isAfterInput: boolean,
  height: number | undefined,
): BlockSwap | null {
  const isInput = isAfterInput && b.kind !== 'since'
  const live = last !== null && now < endsAt(last) ? last : null
  if (live?.inAt === null) {
    if (isFormOf(live, b)) return { ...live, to: b, inAt: now, isBack: true }
    if (isInput && isOtherForm(live.to, b)) {
      return partsOf(live.from, b) === null ? startSwap(live.from, b, null, now, true, live.fromHeight) : null
    }
    const more = live.from.kind === b.kind && isParted(live.from) && isParted(b) ? changedParts(live.from, b) : null
    const added = live.parts && more ? more.filter(part => !live.parts?.includes(part)) : []
    const parts = live.parts && more && [...live.parts, ...added]
    const outUntil = added.length > 0 ? Math.max(live.outUntil, now + LEAVE_FADE_MS) : live.outUntil
    return { ...live, to: b, parts, outUntil, inAt: now >= outUntil ? now : null }
  }
  const parts = was === undefined ? [] : partsOf(was, b)
  if (was === undefined || !isStartable || parts?.length === 0) return live
  if (isInput && parts !== null) return live

  return startSwap(was, b, parts, now, isInput, height)
}

/**
 * Whether a block whose box still glides keeps its last drawn form, `was`, for now, at its new place in the Status
 * tree (`reshapedAs`). While the box shows its content (`isShown`), a change that would fade its form, as a Status
 * head's new text, waits for the box to come to rest and then fades as `stepBlockSwap` says, so the growing box never
 * cuts new text that shows whole. A change the person's input brings starts at once (`isSwapStartable`), and one in a
 * box that hides its content draws at once.
 */
export const waitsForBoxRest = (
  live: BlockSwap | null,
  was: Block | undefined,
  b: Block,
  isShown: boolean,
  isInput: boolean,
): boolean => live === null && was !== undefined && isShown && !isInput && partsOf(was, b)?.length !== 0

/** `b` with the parts of `from` that fade out in place of its own. */
function withPartsOf(b: Parted, from: Parted, parts: StatusPart[]): Block {
  const held = (part: StatusPart) => parts.includes(part)
  if (b.kind === 'project' || from.kind === 'project') {
    if (b.kind !== 'project' || from.kind !== 'project') return from
    return { ...b, name: held('name') ? from.name : b.name, owner: held('owner') ? from.owner : b.owner }
  }
  if (b.kind === 'goal' || from.kind === 'goal') {
    if (b.kind !== 'goal' || from.kind !== 'goal') return from
    return { ...b, text: held('name') ? from.text : b.text, origin: held('owner') ? from.origin : b.origin }
  }
  if (b.kind === 'work' || from.kind === 'work') {
    if (b.kind !== 'work' || from.kind !== 'work') return from
    return {
      ...b,
      isWorking: held('mark') ? from.isWorking : b.isWorking,
      name: held('name') ? from.name : b.name,
      aside: held('owner') ? from.aside : b.aside,
      text: held('under') ? from.text : b.text,
    }
  }
  if (b.kind === 'listed' || from.kind === 'listed') {
    if (b.kind !== 'listed' || from.kind !== 'listed') return from
    return {
      ...b,
      mark: held('mark') ? from.mark : b.mark,
      name: held('name') ? from.name : b.name,
      owner: held('owner') ? from.owner : b.owner,
      words: held('under') ? from.words : b.words,
    }
  }
  if (b.kind === 'since' || from.kind === 'since') {
    if (b.kind !== 'since' || from.kind !== 'since') return from
    return {
      ...b,
      title: held('name') ? from.title : b.title,
      sentences: held('under') ? from.sentences : b.sentences,
      later: held('under') ? from.later : b.later,
      decided: held('under') ? from.decided : b.decided,
    }
  }
  if (b.kind === 'heading' || from.kind === 'heading') {
    if (b.kind !== 'heading' || from.kind !== 'heading') return from
    return {
      ...b,
      mark: held('mark') ? from.mark : b.mark,
      text: held('name') ? from.text : b.text,
      buttons: held('buttons') ? from.buttons : b.buttons,
    }
  }
  return {
    ...b,
    mark: held('mark') ? from.mark : b.mark,
    name: held('name') ? from.name : b.name,
    nameTone: held('name') ? from.nameTone : b.nameTone,
    ...(held('owner') ? { owner: from.owner } : {}),
    ...(held('numbers') ? { numbers: from.numbers } : {}),
    under: held('under') ? from.under : b.under,
    was: held('was') ? from.was : b.was,
    buttons: held('buttons') ? from.buttons : b.buttons,
  }
}

/** The block drawn for `b` while its form changes: until its new form's first draw, its former form, or a Status line's former parts. */
export function swapDrawn(s: BlockSwap | null, b: Block): Block {
  if (s === null || s.inAt !== null) return b
  return s.parts !== null && isParted(s.from) && isParted(b) ? withPartsOf(b, s.from, s.parts) : s.from
}

/**
 * The key the new form of a block that keeps its kind measures under while it fades in, whether it changes whole or
 * only some of a Status line's parts. The block's own key keeps its former form's height until Herdr reports the new
 * one a draw later, so the new form would fade in as if its box held still.
 */
const formKeyOf = (s: BlockSwap): string | null =>
  s.inAt !== null && s.from.kind === s.to.kind ? `swapped ${s.to.id} ${s.since}` : null

/**
 * How a block that changes form draws, `heightOf` giving each key's measured height. A Status line's new parts wait to
 * fade in until its new form has measured under `formKey`, then until its box is nearly at that height.
 */
export function blockSwapMotion(
  s: BlockSwap | null,
  now: number,
  heightOf: (key: string) => number | undefined,
): BlockSwapMotion | null {
  if (!s) return null
  const formKey = formKeyOf(s)
  const height = heightOf(formKey ?? s.to.id)
  const isWaiting = s.inAt === null || (!s.isBack && now === s.inAt)

  return {
    from: s.from,
    formKey,
    parts: s.parts,
    isOut: s.inAt === null,
    isFirst: s.since === now,
    isInput: s.isInput,
    fromHeight: s.fromHeight,
    inWaitMs: isWaiting
      ? null
      : s.isBack
        ? 0
        : height === undefined
          ? null
          : enterDelayMs(height, { x: s.fromHeight ?? height, v: 0 }),
  }
}

export const blockSwapTimes = (s: Pick<BlockSwap, 'since' | 'outUntil' | 'inAt'> | null): number[] =>
  s === null ? [] : s.inAt === null ? [s.since + NEXT_FRAME_MS, s.outUntil] : [s.inAt + NEXT_FRAME_MS, endsAt(s)]

/**
 * The fade of what changes in a block that changes form, with `inAt` when what is new fades in, or null while it waits
 * to measure.
 */
export const swapPartFade = (
  m: Pick<BlockSwapMotion, 'isOut' | 'isFirst' | 'isInput'>,
  inAt: number | null,
): { opacity: number; duration: number; startsAt?: number } =>
  m.isOut
    ? { opacity: m.isFirst ? 1 : 0, duration: LEAVE_FADE_MS }
    : inAt === null
      ? { opacity: m.isInput ? FAINT_OPACITY : 0, duration: 0 }
      : { opacity: 1, duration: ENTER_FADE_MS, startsAt: inAt }
