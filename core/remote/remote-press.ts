import { isChoiceId } from '../domain/choices'
import { GOAL_RESULT_ID } from '../domain/goal-result'
import { MAX_POINTS } from '../domain/field-limits'
import { arePointAnswers } from '../domain/point-answers'
import type { RowPress } from '../domain/presses'
import type { PrPress } from '../view/pr-press'
import { MERGE_ORDER_ID, prMarkId } from '../view/pr-rows'

export const REMOTE_PR_ACTIONS = [
  'thread-address',
  'thread-draft',
  'thread-discuss',
  'pr-conflicts',
  'pr-ask-review',
  'pr-address-all',
  'pr-merge',
  'pr-fix-all',
  'pr-merge-order',
  'pr-merge-first',
  'pr-dismiss',
  'pr-undo',
  'check-fix',
  'check-rerun',
  'pr-rank-again',
  'pr-refresh',
  'pr-clear-finished',
] as const satisfies readonly PrPress['action'][]

/** A GitHub PR's ref, "owner/repo#12". */
const GITHUB_REF = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9][0-9]{0,15}$/
/** One part of a GitLab ref's host or path. No GitLab path starts with "-", and a "." or ".." part would name a folder. */
const GITLAB_PART = String.raw`(?!-)(?!\.\.?(?:[/:!]|$))[A-Za-z0-9_.-]+`
/** A GitLab merge request's ref, "host/group/project!12", with an optional port and nested groups. */
const GITLAB_REF = new RegExp(`^${GITLAB_PART}(?::[0-9]{1,5})?(?:/${GITLAB_PART}){2,}![1-9][0-9]{0,15}$`)

export function isRemotePrPress(value: unknown): value is PrPress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as Record<string, unknown>
  if (typeof p.action !== 'string' || !(REMOTE_PR_ACTIONS as readonly string[]).includes(p.action)) return false
  const tab = ['pr-rank-again', 'pr-refresh', 'pr-clear-finished'].includes(p.action)
  const thread = p.action.startsWith('thread-')
  const check = p.action.startsWith('check-')
  const fields = tab
    ? ['action']
    : thread
      ? ['action', 'ref', 'thread']
      : check
        ? ['action', 'ref', 'check']
        : ['action', 'ref']
  if (Object.keys(p).length !== fields.length || !Object.keys(p).every(key => fields.includes(key))) return false
  if (tab) return true
  if (!isRemoteRef(p.ref)) return false
  const target = thread ? p.thread : check ? p.check : null
  return (
    target === null ||
    (typeof target === 'string' && target.length > 0 && target.length <= 1024 && !/[\u0000-\u001f]/.test(target))
  )
}

const isRemoteRef = (ref: unknown): ref is string =>
  typeof ref === 'string' && ref.length <= 256 && (GITHUB_REF.test(ref) || GITLAB_REF.test(ref))

/** Whether `id` is a pull request's row in Asks, or the row of a merge order. */
const isPrAskId = (id: string): boolean =>
  id === MERGE_ORDER_ID || (id.startsWith(prMarkId('')) && isRemoteRef(id.slice(prMarkId('').length)))

/** Whether a press of `action` on row `id` dismisses a pull request's row in Asks or brings it back. */
export const isPrAskDismissal = ({ action, id }: { action: string; id?: unknown }): boolean =>
  typeof id === 'string' && isPrAskId(id) && (action === 'dismiss' || action === 'undo')

const hasOnly = (value: object, fields: readonly string[]): boolean => Object.keys(value).every(k => fields.includes(k))

/** The most answers of one press: one for each point, and the comments on points that the agent has replaced since. */
export const MAX_ANSWERS = 2 * MAX_POINTS

/** Whether `press` answers the points of a question. */
function isRemoteAnswers(press: Record<string, unknown>): boolean {
  const { id, answers } = press
  const isRow = typeof id === 'string' && /^i\d{1,16}$/.test(id)
  if (!isRow || !hasOnly(press, ['action', 'id', 'answers']) || !arePointAnswers(answers)) return false
  const given = Object.values(answers)

  return (
    given.length > 0 &&
    given.length <= MAX_ANSWERS &&
    given.every(a => hasOnly(a, ['comment', 'on']) && hasOnly(a.on, ['text', 'preview']))
  )
}

export function isRemoteCommandPress(value: unknown): value is RowPress | PrPress {
  if (isRemotePrPress(value)) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as Record<string, unknown>
  const actions = [
    'type',
    'answer',
    'step',
    'done',
    'address',
    'undo',
    'dismiss',
    'discuss',
    'explain',
    'compare',
    'issue',
    'discard',
    'remove-goal',
    'restore-goal',
    'start-goal',
    'resume',
    'open-result',
  ]
  if (p.action === 'answer-points') return isRemoteAnswers(p)
  if (typeof p.action !== 'string' || !actions.includes(p.action) || typeof p.id !== 'string') return false
  const goal = p.id === 'goal' && ['type', 'remove-goal', 'restore-goal', 'start-goal', 'undo'].includes(p.action)
  const resume = p.id === 'session' && p.action === 'resume'
  if (p.action === 'resume' && !resume) return false
  const isResult = p.id === GOAL_RESULT_ID && p.action === 'open-result'
  if (isResult) return hasOnly(p, ['action', 'id'])
  const choice = isChoiceId(p.id) && (p.action === 'type' || p.action === 'undo')
  const prAsk = isPrAskDismissal({ action: p.action, id: p.id })
  if (!goal && !resume && !choice && !prAsk && !/^[if]\d{1,16}$/.test(p.id)) return false
  const hasText = p.action === 'type' || p.action === 'start-goal'
  const isGoalEdit = p.id === 'goal' && p.action === 'type' && 'from' in p
  const fields = isGoalEdit
    ? ['action', 'id', 'text', 'from']
    : hasText
      ? ['action', 'id', 'text']
      : p.action === 'answer'
        ? ['action', 'id', 'option']
        : p.action === 'step'
          ? ['action', 'id', 'step', 'label']
          : ['action', 'id']
  if (Object.keys(p).length !== fields.length || !Object.keys(p).every(key => fields.includes(key))) return false
  if (hasText || p.action === 'answer') {
    const texts = [hasText ? p.text : p.option, ...(isGoalEdit ? [p.from] : [])]
    return texts.every(text => typeof text === 'string' && text.trim() !== '' && text.length <= 8000)
  }
  return (
    p.action !== 'step' ||
    (typeof p.step === 'number' &&
      Number.isInteger(p.step) &&
      p.step >= 0 &&
      p.step < 256 &&
      typeof p.label === 'string' &&
      p.label.trim() !== '' &&
      p.label.length <= 256)
  )
}
