import { ENTER_FADE_MS, enterDelayMs, LEAVE_FADE_MS, leaveFaintMs, titleFades } from '../../core/view/row-motion'
import { fade, fadeShown, glides, isRunning, opacityOf } from './tab-glide'
import { fadeFaintWhileGrowing } from './tab-panel-fade'

/** The form a row leaves as it settles or as Undo brings it back, drawn over the form it takes. */
const LEFT = ':scope > .form-left'

/** A row's title in each form: its line's title, or its settled line's. */
const TITLE = '.title-part, .what'

/** An opening row's Holds up line in its closed form, which shows while its row opens from the closed form. */
const CLOSED_HOLDS_UP = '.content > .holds-up'

/** A row's panel: its body and buttons. */
const PANEL = '.panel'

/** The parts the opening path fades on its own: an opening row's panel, and its Holds up line. */
const OWN_FADES = `${PANEL}, ${CLOSED_HOLDS_UP}`

/** The opacity the title of the form an entry takes shows, or full when it draws none. */
export function takenTitleShown(el: HTMLElement): number {
  const title = el.firstElementChild?.querySelector<HTMLElement>(TITLE)

  return title ? opacityOf(title) : 1
}

/** The opacity each part of the form an entry takes shows beside its title, in the order `partsOf` gives. */
export function takenPartsShown(el: HTMLElement): number[] {
  const taken = el.firstElementChild

  return taken ? partsOf(taken, null).map(opacityOf) : []
}

/** Each row's form change, by its `since`, and how long its height holds (`formHoldMs`). */
const holds = new Map<string, { since: number; ms: number }>()

/**
 * How long a row's form change from `since` holds its height: until the form it leaves shows under `FAINT_OPACITY`,
 * from the opacity its parts showed as the change started, `partsShown`, as in Herdr. A change whose form showed
 * nothing yet holds for none.
 */
export function formHoldMs(key: string, since: number, partsShown: number[] | undefined): number {
  const held = holds.get(key)
  if (held?.since === since) return held.ms
  const ms = leaveFaintMs(partsShown?.length ? Math.max(...partsShown) : 1)
  holds.set(key, { since, ms })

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

/**
 * Fades a row's change of form, once its height move has started: the form it leaves fades out, its title over the
 * second half of `LEAVE_FADE_MS` and its other parts over the whole, while the height holds until they show under
 * `FAINT_OPACITY` (`leaveFaintMs`). The title of the form it takes fades in over `LEAVE_FADE_MS`, so the words both
 * titles share never dim, and its other parts fade in over `ENTER_FADE_MS` once the height starts to move. A part below
 * the height the row holds waits until its space is nearly open, so the moving edge never cuts it, or, in a change a
 * press brings (`isFaint`), shows faint at once and holds faint until then (`faintWhileGrowingFades`). A row Undo opens
 * from its settled form never drew its Holds up line in the closed form, so that form stays hidden and the line comes
 * with the panel. The panel of the form it leaves fades out from `panelShown`, the opacity the row's panel showed
 * before this draw, as when the row was still opening, and its other parts from `partsShown`, what the form it replaces
 * showed, and its title from `titleShown`, so a change turned back after its new form showed never brightens that form.
 * A change already fading, as when a row Undo brought back opens or closes before its settled form shows faint, keeps
 * the fades of the form it leaves, and the form it takes fades in from what it shows. Its title goes on from the
 * opacity the title it replaces showed, `titleShown`, and ends with the fade it goes on, `sinceMs` after it started.
 * The height move starts `holdMs` from now while no glide runs.
 */
export function fadeForms(
  el: HTMLElement,
  panelShown: number,
  titleShown: number,
  partsShown: number[],
  sinceMs: number,
  holdMs: number,
  isFaint: boolean,
) {
  const left = el.querySelector<HTMLElement>(LEFT)
  const taken = el.firstElementChild
  if (!left || !taken) return
  const { taken: titleIn, left: titleOut } = titleFades(false)
  const isGoingOn = partsOf(left, null).some(part => fadeShown(part) !== null)
  const leftParts = partsOf(left, null)
  const isSameParts = partsShown.length === leftParts.length
  for (const [i, part] of (isGoingOn ? [] : leftParts).entries())
    fade(part, part.matches(PANEL) ? panelShown : isSameParts ? (partsShown[i] ?? 1) : 1, 0, LEAVE_FADE_MS, true)
  const leftTitleShown = isSameParts && partsShown.length > 0 ? titleShown : 1
  for (const title of isGoingOn ? [] : left.querySelectorAll<HTMLElement>(TITLE))
    fade(title, leftTitleShown, 0, titleOut.ms, true, false, titleOut.delayMs)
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
  const titleMs = isGoingOn ? Math.max(0, titleIn.ms - sinceMs) : titleIn.ms
  for (const title of taken.querySelectorAll<HTMLElement>(TITLE))
    fade(
      title,
      isGoingOn ? (fadeShown(title) ?? titleShown) : 0,
      1,
      titleMs,
      false,
      false,
      showsAt(title, titleIn.delayMs),
    )
  const parts = partsOf(taken, OWN_FADES)
  const faintParts = holdsFaint ? parts.filter(isBelowHeld) : []
  for (const part of parts)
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
