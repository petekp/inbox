import type { SessionKey } from '../../core/domain/session-tree'
import type { GoalBar } from '../../core/view/goal-bar'
import type { ProjectLine } from '../../core/view/project-list'
import type { Button, Mark, TreeStroke } from './blocks'

/** The first line of a project's row on an empty tab: its name, and the line for its goal's steps at the right end. */
export type ProjectLead = {
  name: string
  /** The rest of its repository's path, where another project in the list has the same name. */
  owner: string | null
  line: ProjectLine | null
}

/** A project on an empty tab with no question or stop open in it. One with an open question is a row with a `lead`. */
export type ListedBlock = ProjectLead & {
  kind: 'listed'
  id: string
  mark: Mark | null
  /** What it does now, or null for one that shows only its name. */
  words: string | null
  isQuiet: boolean
  /** What a press does: opens the page of a session, shows the Status of the page's own, or opens a waiting row in place, or null for nothing. */
  does: { is: 'open'; key: SessionKey } | { is: 'status' } | { is: 'row'; id: string } | null
  /** What a screen reader says of it. */
  label: string
  isSelected: boolean
  gapAbove?: number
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
  /** The project or session, or null for a step. */
  name: string | null
  /** What follows the name, such as the project's owner or the session's app. */
  aside: string | null
  /** What it does now, or empty where the lines around it say so. */
  text: string
  /** The page a press opens. */
  opens: SessionKey | null
  /** The press that shows a project's sessions under it, in place of a page. */
  toggle: Button | null
  isUnfolded: boolean
  /** Whether it only leads to a session's page, so it has no mark and does not read as a step. */
  isLink: boolean
  isSelected: boolean
}
