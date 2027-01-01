import type { PrPress } from '../view/pr-press'
import type { RowPress } from './presses'
import { OPEN_PREVIEWS_LABEL } from './option-previews'

export function actionId(p: RowPress | PrPress): string {
  if (p.action === 'open-point') return `open-point-${p.name}`

  return p.action === 'step' ? `step-${p.step}` : p.action
}

export function pressText(p: RowPress): string {
  switch (p.action) {
    case 'answer':
      return p.option
    case 'type':
    case 'answer-points':
      return 'Reply'
    case 'issue':
      return ISSUE_LABEL
    case 'show-explanation':
      return SHOW_EXPLANATION_LABEL
    case 'step':
      return p.label
    case 'previews':
      return OPEN_PREVIEWS_LABEL
    case 'open-point':
      return `Open ${p.name}`
    case 'remove-goal':
      return 'Remove'
    case 'restore-goal':
      return 'Undo'
    case 'start-goal':
      return START_GOAL_LABEL
    case 'open-result':
    case 'start-result':
      return OPEN_RESULT_LABEL
    default:
      return capitalized(p.action)
  }
}

export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export const START_GOAL_LABEL = 'Start this'
export const OPEN_RESULT_LABEL = 'Open'
export const ISSUE_LABEL = 'File issue'
export const SHOW_EXPLANATION_LABEL = 'Show explanation'
