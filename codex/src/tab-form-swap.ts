import { ENTER_FADE_MS, enterDelayMs, LEAVE_FADE_MS, leaveFaintMs, sameWordsFades } from '../../core/view/row-motion'
import { fade, fadeLower, fadeShown, glides, isRunning, lowerShown, opacityOf } from './tab-glide'
import { formHolds } from './tab-state'
import { fadeFaintWhileGrowing } from './tab-panel-fade'
import { drawTitleAs, isDrawnAlike, lowerTop, shownTitle, TITLE, titleDrawn } from './tab-title-forms'
import type { TitleDrawn } from './tab-title-forms'

/** The form a row leaves as it settles or as Undo brings it back, drawn over the form it takes. */
const LEFT = ':scope > .form-left'

/** An opening row's Holds up line in its closed form, which shows while its row opens from the closed form. */
const CLOSED_HOLDS_UP = '.content > .holds-up'

/** A row's panel: its body and buttons. */
const PANEL = '.panel'

/** The parts the opening path fades on its own: an opening row's panel, and its Holds up line. */
const OWN_FADES = `${PANEL}, ${CLOSED_HOLDS_UP}`

/**
 * How the form an entry takes draws its title. While that title has yet to show, its lower lines are those of the form
 * the entry leaves, which still shows.
 */
export function takenTitleDrawn(el: HTMLElement): TitleDrawn {
  const drawn = titleDrawn(el.firstElementChild)

  return drawn.shown < 0.5 ? { ...drawn, lower: titleDrawn(el.querySelector(LEFT)).lower } : drawn
}

/** The opacity each part of the form an entry takes shows beside its title, in the order `partsOf` gives. */
export function takenPartsShown(el: HTMLElement): number[] {
  const taken = el.firstElementChild

  return taken ? partsOf(taken, null).map(opacityOf) : []
}

/**
 * How long a row's form change from `since` holds its height: until the form it leaves shows under `FAINT_OPACITY`,
 * from the opacity its parts showed as the change started, `partsShown`, as in Herdr. A change whose form showed
 * nothing yet holds for none.
 */
export function formHoldMs(key: string, since: number, partsShown: number[] | undefined): number {
  const held = formHolds.get(key)
  if (held?.since === since) return held.ms
  const ms = leaveFaintMs(partsShown?.length ? Math.max(...partsShown) : 1)
  formHolds.set(key, { since, ms })

  return ms
}

/** Whether an entry draws the form its row leaves over the form it takes. */
export const swapsForm = (el: HTMLElement): boolean => el.querySelector(LEFT) !== null

/** The parts of a row's form beside its title: each outermost element that holds no title, less those `skip` names. */
function partsOf(row: Element, skip: string | null): HTMLElement[] {
  const titles = [...row.querySelectorAll(TITLE)]
  const parts: HTMLElement[] = []
  const walk = (el: Element) => {
    for (const child of el.children) {
      if (!(child instanceof HTMLElement) || titles.includes(child) || (skip && child.matches(skip))) continue
      if (titles.some(t => child.contains(t))) walk(child)
      else parts.push(child)
    }
  }
  walk(row)

  return parts
}

/** Whether a part of each of a row's two forms draws the same words in the same places, as a result both forms show. */
const isSameText = (a: HTMLElement, b: HTMLElement): boolean =>
  a.textContent !== '' && a.textContent === b.textContent && isDrawnAlike(a, b)

/** A change of a row's form under way: whether it goes on from one a moment ago, `sinceMs` after that one started. */
type FormChange = { drawn: TitleDrawn; isGoingOn: boolean; sinceMs: number }

/**
 * Changes a row's title from the form it leaves to the form it takes. Two forms that draw the same words in the same
 * places cross-fade, so the words never dim (`sameWordsFades`). Otherwise the title changes in one draw, so no draw shows
 * two forms of it: once the lines only the form it leaves has have faded out over `LEAVE_FADE_MS`, and once `showsAt`
 * says the form it takes has its space. The lines only that form has then fade in over `ENTER_FADE_MS`. A change that
 * comes before the form it leaves ever showed its title, `drawn`, draws the title at once.
 */
function changeTitle(
  left: Element,
  taken: Element,
  { drawn, isGoingOn, sinceMs }: FormChange,
  showsAt: (title: HTMLElement, at: number) => number,
) {
  if (!isGoingOn) drawTitleAs(left, drawn)
  const [from, to] = [shownTitle(left), shownTitle(taken)]
  if (!from || !to) return
  const leftTitles = left.querySelectorAll<HTMLElement>(TITLE)
  const takenTitles = taken.querySelectorAll<HTMLElement>(TITLE)
  const restMs = isGoingOn ? Math.max(0, LEAVE_FADE_MS - sinceMs) : LEAVE_FADE_MS
  if (isDrawnAlike(from, to)) {
    const { taken: comes, left: goes } = sameWordsFades(false)
    if (!isGoingOn) for (const title of leftTitles) fade(title, drawn.shown, 0, goes.ms, true, false, goes.delayMs)
    for (const title of takenTitles) {
      const shown = isGoingOn ? (fadeShown(title) ?? drawn.shown) : 0
      fade(title, shown, 1, restMs, false, false, showsAt(title, comes.delayMs))
    }
    return
  }
  const isLeftHidden = (isGoingOn ? (fadeShown(from) ?? 1) : drawn.shown) < 0.5
  const swapsAt = isLeftHidden ? 0 : showsAt(to, restMs)
  for (const title of leftTitles) fade(title, isLeftHidden ? 0 : 1, 0, 0, true, false, swapsAt)
  for (const title of takenTitles) fade(title, isLeftHidden ? 1 : 0, 1, 0, false, false, swapsAt)
  const leavesAt = lowerTop(from, from, to)
  if (leavesAt !== null && !isGoingOn)
    fadeLower(from, leavesAt, 1, 0, LEAVE_FADE_MS, true, Math.max(0, swapsAt - LEAVE_FADE_MS), drawn.lower)
  const comesAt = lowerTop(to, to, from)
  if (comesAt !== null && lowerShown(to) === null)
    fadeLower(to, comesAt, isLeftHidden ? drawn.lower.lower : 0, 1, ENTER_FADE_MS, false, showsAt(to, swapsAt))
}

/**
 * Fades a row's change of form, once its height move has started: the parts of the form it leaves beside its title fade
 * out over `LEAVE_FADE_MS`, while the height holds until they show under `FAINT_OPACITY` (`leaveFaintMs`). The parts of
 * the form it takes fade in over `ENTER_FADE_MS` once the height starts to move. `changeTitle` changes its title. A part
 * below the height the row holds waits until its space is nearly open, so the moving edge never cuts it, or, in a change a
 * press brings (`isFaint`), shows faint at once and holds faint until then (`faintWhileGrowingFades`). A row Undo opens
 * from its settled form never drew its Holds up line in the closed form, so that form stays hidden and the line comes
 * with the panel. The panel of the form it leaves fades out from `panelShown`, the opacity the row's panel showed
 * before this draw, as when the row was still opening, and its other parts from `partsShown`, what the form it replaces
 * showed, and its title from how that form drew it, `titleWas`, so a change turned back after its new form showed never
 * brightens that form. A change already fading, as when a row Undo brought back opens or closes before its settled form
 * shows faint, keeps the fades of the form it leaves, and the form it takes fades in from what it shows. Its title goes on
 * from how the title it replaces showed, and ends with the fade it goes on, `sinceMs` after it started.
 * The height move starts `holdMs` from now while no glide runs.
 */
export function fadeForms(
  el: HTMLElement,
  panelShown: number,
  titleWas: TitleDrawn,
  partsShown: number[],
  sinceMs: number,
  holdMs: number,
  isFaint: boolean,
) {
  const left = el.querySelector<HTMLElement>(LEFT)
  const taken = el.firstElementChild
  if (!left || !taken) return
  const isGoingOn = partsOf(left, null).some(part => fadeShown(part) !== null)
  const leftParts = partsOf(left, null)
  const isSameParts = partsShown.length === leftParts.length
  const parts = partsOf(taken, OWN_FADES)
  const kept = isGoingOn ? [] : parts.filter(part => leftParts.some(l => isSameText(l, part)))
  const { taken: comes, left: goes } = sameWordsFades(false)
  for (const [i, part] of (isGoingOn ? [] : leftParts).entries()) {
    const shown = part.matches(PANEL) ? panelShown : isSameParts ? (partsShown[i] ?? 1) : 1
    if (kept.some(k => isSameText(part, k))) fade(part, shown, 0, goes.ms, true, false, goes.delayMs)
    else fade(part, shown, 0, LEAVE_FADE_MS, true)
  }
  const isTitleKnown = isGoingOn || (isSameParts && partsShown.length > 0)
  const shownOf = (part: HTMLElement) => (isGoingOn ? (fadeShown(part) ?? 0) : 0)
  const g = glides.get(el)
  const isGliding = g !== undefined && isRunning(g.anim)
  const top = el.getBoundingClientRect().top
  const held = isGliding ? g.from.x : el.getBoundingClientRect().height
  const movesAt = isGliding ? g.delay : holdMs
  const opensAt = isGliding ? g.delay + enterDelayMs(g.to, g.from) : holdMs
  const isBelowHeld = (part: HTMLElement) => part.getBoundingClientRect().bottom - top > held + 0.5
  const showsAt = (part: HTMLElement, at: number) => (isBelowHeld(part) ? Math.max(at, opensAt) : at)
  const holdsFaint = isFaint && isGliding
  const drawn = isTitleKnown ? titleWas : titleDrawn(left)
  changeTitle(left, taken, { drawn, isGoingOn, sinceMs }, showsAt)
  for (const part of kept) fade(part, 0, 1, LEAVE_FADE_MS, false, false, showsAt(part, comes.delayMs))
  const newParts = parts.filter(part => !kept.includes(part))
  const faintParts = holdsFaint ? newParts.filter(isBelowHeld) : []
  for (const part of newParts)
    if (!faintParts.includes(part)) fade(part, shownOf(part), 1, ENTER_FADE_MS, false, false, showsAt(part, movesAt))
  if (g && faintParts.length > 0)
    fadeFaintWhileGrowing(
      el,
      faintParts.map(part => [part, shownOf(part)] as const),
      g.to,
      g.from,
      movesAt,
    )
  for (const closed of taken.querySelectorAll<HTMLElement>(CLOSED_HOLDS_UP)) fade(closed, 0, 0, 0, true)
}
