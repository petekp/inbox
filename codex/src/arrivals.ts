import type { ListedTab } from '../../core/view/arrivals'

export type Group = 'question' | 'task' | 'pr' | 'finding'

export const TAB_OF: Record<Group, ListedTab> = {
  question: 'needsYou',
  task: 'needsYou',
  pr: 'needsYou',
  finding: 'findings',
}
