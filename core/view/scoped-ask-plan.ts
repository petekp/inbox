import type { RowPress } from '../domain/presses'
import { actionLabel } from './rows'
import type { ScopedAskRow } from './scoped-view'

/**
 * The keys of a scoped ask's answers, in order. The digits switch tabs, so no answer takes one. The letters left out
 * are the keys of the row's other buttons and of moving the selection.
 */
const ANSWER_KEYS = ['y', 'n', ...'abcfhilm']

type ScopedAskButton =
  | { is: 'press'; press: RowPress; label: string; emphasis: 'primary' | 'normal' | 'quiet'; hotkey: string | null }
  | { is: 'reply'; label: 'Reply'; emphasis: 'primary' | 'quiet'; hotkey: 't' }
  | { is: 'go-to-session'; label: 'Go to session'; emphasis: 'normal'; hotkey: 'g' }

/**
 * The buttons of a scoped ask, in the order every look draws them: its answers, with the recommended one first, or
 * Done for a task, then Reply, Go to session and Dismiss. A stopped session offers Resume and Go to session. A dialog or
 * permission prompt offers Go to session, or its answers in a look that cannot show the session, which passes
 * `canGoToSession` false.
 */
export function scopedAskButtons(row: ScopedAskRow, canGoToSession: boolean): ScopedAskButton[] {
  const { ask } = row
  const goToSession: ScopedAskButton[] = canGoToSession
    ? [{ is: 'go-to-session', label: 'Go to session', emphasis: 'normal', hotkey: 'g' }]
    : []
  if (ask.kind === 'stop') {
    const resume: ScopedAskButton[] = ask.actions.includes('Resume')
      ? [{ is: 'press', press: { action: 'resume', id: 'session' }, label: 'Resume', emphasis: 'primary', hotkey: 'r' }]
      : []
    return [...resume, ...goToSession]
  }
  const options = scopedAskOptions(row)
  const answers: ScopedAskButton[] = options.map((option, i) => {
    const isRecommended = option === ask.rec
    return {
      is: 'press',
      press: { action: 'answer', id: ask.id, option },
      label: actionLabel({ label: option, isPrimary: isRecommended }),
      emphasis: isRecommended ? 'primary' : 'normal',
      hotkey: ANSWER_KEYS[i] ?? null,
    }
  })
  if (ask.kind === 'dialog' || ask.kind === 'permission') return canGoToSession ? goToSession : answers
  const isTaskWithoutOptions = options.length === 0 && ask.kind === 'task'
  if (isTaskWithoutOptions)
    answers.push({
      is: 'press',
      press: { action: 'done', id: ask.id },
      label: 'Done',
      emphasis: 'primary',
      hotkey: 'y',
    })
  const hasDirectAnswer = answers.length > 0
  return [
    ...answers,
    { is: 'reply', label: 'Reply', emphasis: hasDirectAnswer ? 'quiet' : 'primary', hotkey: 't' },
    ...goToSession,
    { is: 'press', press: { action: 'dismiss', id: ask.id }, label: 'Dismiss', emphasis: 'quiet', hotkey: 'd' },
  ]
}

/** A scoped ask's answer options, with the recommended one first. */
export function scopedAskOptions(row: ScopedAskRow): string[] {
  const { options, rec } = row.ask
  return rec && options.includes(rec) ? [rec, ...options.filter(o => o !== rec)] : [...options]
}
