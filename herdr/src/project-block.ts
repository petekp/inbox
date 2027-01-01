import type { SessionKey } from '../../core/domain/session-tree'
import type { GoalBar } from '../../core/view/goal-bar'
import type { Button, TreeStroke } from './blocks'

/** The icon of a project's row on an empty tab, in place of a mark. */
export type ProjectIcon = {
  /** Its picture's path in the app home, or null for its letter. */
  picture: string | null
  /** Whether the look still reads the picture, so the icon's place is empty. */
  isReading: boolean
  letter: string
  /** The letter's tile: a color of the theme or a hex color, or null for a quiet tile. */
  color: string | null
  name: string
  /** What a screen reader says of the closed row. */
  label: string
}

/** A project's name on All, above its goals. */
export type ProjectBlock = {
  kind: 'project'
  id: string
  name: string
  /** The rest of its repository's path, where another project on the page has the same name. */
  owner: string | null
  /** The page of its one session, or null for a project with several. */
  opens: SessionKey | null
}

/** The goal of a project's session, with its progress bar. */
export type GoalBlock = {
  kind: 'goal'
  id: string
  text: string
  origin: string | null
  /** The longer words that `origin` took the place of, whose room it keeps so nothing moves. */
  originRoom?: string
  bar: GoalBar | null
  /** The press that shows what else is left of it, and its session in a project with several, or null with neither. */
  toggle: Button | null
}

/** One line about work: a step under way, or a project or session with nothing for the person. */
export type WorkBlock = {
  kind: 'work'
  id: string
  /** Whether it is a whole project on one line, not a line under one. */
  isProject: boolean
  depth: number
  tree: TreeStroke[]
  isWorking: boolean
  /** The project or session, or null for a step or for a link whose text names its session. */
  name: string | null
  /** What follows the name, such as the project's owner or the session's app. */
  aside: string | null
  /** The longer words that `aside` took the place of, whose room it keeps so nothing moves. */
  asideRoom?: string
  /** What it does now, or empty where the lines around it say so. */
  text: string
  /** The page a press opens. */
  opens: SessionKey | null
  /** The press that shows a project's sessions under it, in place of a page. */
  toggle: Button | null
  isUnfolded: boolean
  /** Whether it only leads to a session's page, so it has no mark and does not read as a step. */
  isLink: boolean
  /** Whether another line of the page also opens its session, so that line alone is lit when the person comes back. */
  hasOtherLine?: boolean
  isSelected: boolean
}
