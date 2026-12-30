import type { GoalBar } from '../../core/view/goal-bar'
import type { TextLevel } from '../../core/view/status-page-parts'
import type { Button, Tone, TreeStroke } from './blocks'
import type { PressLine } from './press-line'

/**
 * A line of text. `isHead` keeps it close to the head's other lines, as the Status page's head does. `isAtEdge` starts it
 * at the panel's edge, not where rows' text starts. `isStrong` draws it
 * as the head's title: the goal, or what the session is for.
 */
export type NoteBlock = {
  kind: 'note'
  id: string
  text: string
  tone: Tone
  /** Faint draws the text at the faint level in place of its tone's color, as a Prev line. */
  level?: TextLevel
  isHead: boolean
  isAtEdge: boolean
  isStrong: boolean
  depth: number
  /** The goal's progress bar, drawn in place of the text, which is what a screen reader says for it. */
  bar?: GoalBar
  /** Buttons drawn after the text on its last line, or under it when they do not fit. */
  buttons?: Button[]
  /** The buttons always go under the text, as a long sentence's. */
  areButtonsUnder?: true
  /** The row its buttons press. How a press that did not go through ended is its `feedback`, drawn under them. */
  pressRow?: string
  feedback?: { text: string; tone: Tone } | null
  tree?: TreeStroke[]
  gapAbove?: number
}

/**
 * A line with a text and the buttons after it, as the PR order's changed line or the refresh line. `warning` is the
 * stopped warning above it, from `prStoppedWarningOf`.
 */
export type LineBlock = {
  kind: 'line'
  id: string
  warning?: string
  text: string | null
  under: string | null
  buttons: Button[]
  /** With no text, its buttons start at the edge, as those under a suggested goal's steps do. */
  areButtonsFirst?: true
  feedback: PressLine | null
}
