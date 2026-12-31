import { root, tabState } from './tab-state'
import { cancelTimer, later } from './tab-host'

export const isMotionReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const isPageHidden = () => document.visibilityState !== 'visible'

/** The first read asked for since the page last showed. Null once it has been drawn, and while the page was never hidden. */
let returnRead: number | null = null

/**
 * Whether a draw moves nothing: the person asked for less motion, or the draw shows what changed while they could not
 * see the page.
 */
export const drawsAtRest = (): boolean => isMotionReduced() || isPageHidden() || returnRead !== null

function markAtRest(isAtRest: boolean) {
  document.documentElement.classList.toggle('at-rest', isAtRest)
}

/** How long after the page shows its first read can still move it to Asks. By then the person reads the tab they see. */
const RETURN_CHOICE_MS = 1000
let choiceEnds: number | undefined

/** Takes the page as hidden or shown. Call it before the read a shown page starts. */
export function noteSight() {
  cancelTimer(choiceEnds)
  choiceEnds = later(() => {
    tabState.ui = { ...tabState.ui, opensOnAsks: false }
  }, RETURN_CHOICE_MS)
  returnRead = tabState.requested + 1
  markAtRest(true)
}

/** Takes over from the page this one replaces. While that one is at rest, this one stays so until its own next read. */
export function takeSight() {
  if (document.documentElement.classList.contains('at-rest')) noteSight()
}

/** Takes the read `seq` as drawn. The first one asked for since the page showed ends the draws at rest. */
export function noteReadDrawn(seq: number) {
  if (returnRead === null || isPageHidden() || seq < returnRead) return
  returnRead = null
  // A transition takes its length as its style changes, so the draw's style is computed while the mark still holds.
  root.getBoundingClientRect()
  markAtRest(false)
}
