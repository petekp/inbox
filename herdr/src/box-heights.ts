import type { Block } from './blocks'
import type { BlockSwapMotion } from './block-swap'
import { addedRise, droppedDrop } from './body-lines'
import { panelId, prHeadId, restId, titleId } from './heights'
import type { Heights } from './heights'
import { heldLineDrop, lineRise } from './held-line'
import type { RowMotion } from './motion'
import { padOf } from './paint-gaps'
import type { Paint } from './paint-theme'
import { PR_TAIL_PARTS, prStatusHeight, prTailHeight, prTailId } from './pr-status'
import { settledLabelRise } from './settled-label'
import { isTitleOpen, shortTitleOf } from './title-cut'
import type { TitledBlock } from './title-cut'
import { undoDrop } from './undo-left'
import { underId } from './under-line'
import { warningBoxId, warningRise } from './warning-line'

/**
 * The height a row's title box moves to: the title's measured height while the row is open or holds its height, which
 * is undefined until its first measure, and never under the height its short form rests at, except while a reopening row has yet to measure. Else that height, which
 * is undefined until the whole title is measured (`shortTitleOf`), or its measure in the draw after a page formed.
 */
export const titleHeightOf = (r: TitledBlock, p: Paint): number | undefined => {
  const m = p.motion.get(r.id)
  const rest = shortTitleOf(r, p.heights).height
  const measured = p.heights.get(titleId(r.id))
  if (!isTitleOpen(r) && m?.isHeightHeld !== true) return p.heights.wasForming ? (measured ?? rest) : rest

  return measured === undefined || rest === undefined || m?.isReopenUnmeasured === true
    ? measured
    : Math.max(measured, rest)
}

/**
 * The height a block's content box moves to: its measured height, less a closing row's panel while `isPanelLeftOut`.
 * A row's height is its padding, its project's line, its title's and the rest's, the last two each measured on its own, so the row's box springs in step
 * with its title's box. A choice's is its padding and its title's. A PR's is its title's, its status line box's and the lines' under it, so its box springs in step
 * with its status line's box. A block that changed kind takes its former form's height until its new form measures, so its
 * box glides between the two. Undefined until the block's first measure.
 */
export function fitHeight(b: Block, m: RowMotion | undefined, p: Paint): number | undefined {
  const id = b.id
  const panel = m?.isPanelLeftOut ? (p.heights.get(panelId(id)) ?? 0) : 0
  const former = () => (m?.former ? fitHeight(m.former, undefined, p) : undefined)
  if (b.kind === 'pr') {
    const head = p.heights.get(prHeadId(id))
    const status = p.heights.get(underId(id))
    const tail = PR_TAIL_PARTS.map(part => prTailHeight(b, part, m, p) ?? p.heights.get(prTailId(part, id)))
    const warning = p.heights.get(warningBoxId(id))
    if (head === undefined || status === undefined || warning === undefined || tail.some(h => h === undefined))
      return former()
    const lines = tail.reduce((sum: number, h) => sum + (h ?? 0), warning + warningRise(b, m, p))

    return head + (prStatusHeight(b, m, p) ?? status) + lines
  }
  if (b.kind === 'choice') {
    const title = titleHeightOf(b, p)

    return title === undefined ? former() : 2 * padOf(b) + title
  }
  if (b.kind !== 'row') {
    const formKey = m?.blockSwap?.formKey ?? null
    const measured = p.heights.get(formKey ?? id) ?? (formKey !== null ? m?.blockSwap?.fromHeight : undefined)

    return measured === undefined ? former() : measured - panel + warningRise(b, m, p)
  }
  const title = titleHeightOf(b, p)
  const rest = p.heights.get(restId(id))

  if (title === undefined || rest === undefined) return former()

  const rise =
    lineRise(b, p.now, p.heights) + addedRise(b, p.now, p.heights) + warningRise(b, m, p) + settledLabelRise(b, m, p)

  const drop =
    heldLineDrop(b, p.now, p.heights) +
    droppedDrop(b, p.now, p.heights) +
    undoDrop(id, m?.undoLeft ?? null, p.now, p.heights)

  return 2 * padOf(b) + title + rest - panel - drop + rise
}

/** The name of the box block `id`'s content sits in, whose height springs. */
export const contentBoxId = (id: string, m: RowMotion | undefined): string => `fit ${m?.springId ?? id}`

/**
 * The height block `b`'s content box springs to in this draw, as `contentEl` says, or undefined for its content's, as
 * when it was left out and has no measured height. `measured` is its `fitHeight`. */
export function contentBoxHeight(
  b: Block,
  m: RowMotion | undefined,
  measured: number | undefined,
  p: Paint,
): number | undefined {
  const ownKeys = b.kind === 'row' ? [titleId(b.id), restId(b.id)] : [b.kind === 'choice' ? titleId(b.id) : b.id]
  const isAtOnce = ownKeys.some(key => p.isAtOnce(key))
  const atRest = isAtOnce || b.kind === 'empty' ? undefined : measured
  const isOpeningFromNone = m?.box === 'open' && !isAtOnce && !p.wasLeftOut(b.id)
  const height = m?.box === 'shut' ? 0 : isOpeningFromNone ? (measured ?? 0) : atRest

  return height
}

/** Half of a banner's border: the most a banner's box may still hide as its new form starts to fade in. */
const BANNER_SLACK_PX = 0.5

/**
 * The heights a block that changes whole fades between (`kindFadeEl`): its new form's, once measured, the height its box
 * springs from, and when that box took its aim. A block that keeps its kind measures its new form under the swap's
 * `formKey` and springs from the height the swap kept, since its own key still holds its former form's height. A banner
 * ends in its border, so its new form waits until its box shows the border.
 */
export function kindSizeOf(b: Block, m: RowMotion, s: BlockSwapMotion, p: Paint) {
  const height = s.isOut
    ? undefined
    : s.formKey !== null
      ? p.heights.get(s.formKey)
      : fitHeight(b, { ...m, former: null }, p)
  const from = (s.formKey !== null ? s.fromHeight : fitHeight(s.from, undefined, p)) ?? height

  const slackPx = b.kind === 'banner' ? BANNER_SLACK_PX : undefined

  return { height, from, boxAt: p.boxes.at(contentBoxId(b.id, m)) ?? p.now, slackPx }
}

/**
 * Whether a page that moves its blocks by `motion` can take the sizes reported since: they are only of blocks at rest
 * that no page worked out before it measured. A row whose panel just went counts that panel in its height until the next
 * page is worked out.
 */
export const takesSizes = (motion: ReadonlyMap<string, RowMotion>, { isPageDue, newlySized }: Heights): boolean =>
  !isPageDue && [...motion].every(([id, m]) => !m.isPanelLeftOut && !(m.box && newlySized.has(id)))
