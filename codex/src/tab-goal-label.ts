import { ENTER_FADE_MS, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { FADE_EASING } from './tab-glide'
import { reducedMotion } from './tab-motion'
import { root } from './tab-state'

/** The parts of the goal's heading that fade on their own as they change, as Herdr's `StatusPart`s do. */
const PARTS = ['goal-mark', 'goal-title', 'goal-actions'] as const

type Part = (typeof PARTS)[number]

type Shown = { key: string; copy: HTMLElement | null }

/** The goal heading's parts as drawn before a draw: what each says, and a copy of each where it shows. */
type GoalLabel = Map<Part, Shown>

const partOf = (part: Part) => root.querySelector<HTMLElement>(`.goal-heading > .${part}`)

const keyOf = (el: HTMLElement | null) => (el ? `${el.className} ${el.textContent}` : '')

/** A copy of `el` fixed where it shows now, at the opacity it shows. */
function copyOf(el: HTMLElement): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement
  const r = el.getBoundingClientRect()
  copy.style.cssText += `;position:absolute;margin:0;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;opacity:${getComputedStyle(el).opacity}`

  return copy
}

/** The goal heading's label as the page shows it before a draw, or null with no goal heading. */
export function goalLabelShown(): GoalLabel | null {
  if (!root.querySelector('.goal-heading')) return null

  return new Map(
    PARTS.map(part => {
      const el = partOf(part)
      return [part, { key: keyOf(el), copy: el ? copyOf(el) : null }]
    }),
  )
}

/** A layer over the page that holds `copies` where they showed, and fades them out. */
function fadeOutCopies(copies: HTMLElement[]) {
  const heading = document.createElement('div')
  heading.className = 'goal-heading'
  heading.style.cssText = 'position:absolute;inset:0;padding:0;display:block'
  heading.append(...copies)
  const layer = document.createElement('div')
  layer.className = 'status-page'
  layer.setAttribute('inert', '')
  layer.setAttribute('aria-hidden', 'true')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;padding:0;margin:0;background:none'
  layer.appendChild(heading)
  document.body.appendChild(layer)
  const remove = () => layer.remove()
  layer
    .animate([{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_FADE_MS, easing: FADE_EASING, fill: 'forwards' })
    .finished.then(remove, remove)
}

/**
 * Fades each part of the goal heading that the draw changed, as the Herdr look does: the old part fades out where it
 * was, then the new one fades in, so the title never shifts sideways while it shows.
 */
export function fadeGoalLabel(was: GoalLabel | null) {
  if (was === null || reducedMotion.matches || !root.querySelector('.goal-heading')) return
  const changed = PARTS.filter(part => was.get(part)?.key !== keyOf(partOf(part)))
  if (changed.length === 0) return
  fadeOutCopies(changed.flatMap(part => was.get(part)?.copy ?? []))
  for (const part of changed)
    partOf(part)?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: ENTER_FADE_MS,
      delay: LEAVE_FADE_MS,
      easing: FADE_EASING,
      fill: 'backwards',
    })
}
