import { CLAUDE_CODE } from '../core/domain/model-text'
import { choicesOf } from '../core/domain/question-points'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { Ledger } from '../types'
import type { Outcome } from './agent-checks'
import { replayAgentCalls } from './agent-session'

function normalizePosix(p: string): string {
  const parts = p.split('/').filter(s => s !== '' && s !== '.')
  return `${p.startsWith('/') ? '/' : ''}${parts.join('/')}`
}

export type ExpectedQuestion = {
  ask?: string
  /** `text` matches the words under the name of a point. */
  choices: { label: string; text?: string; preview?: string }[]
  /** Left out for a question with points, which has no recommendation. */
  recommend?: string
  design?: true
  /** The choices are the question's points, not its options. */
  asPoints?: true
}

function finalLedgerOf(o: Outcome): Ledger {
  if (o.finalSession) return o.finalSession.ledger
  return replayAgentCalls(
    CLAUDE_CODE,
    { ledger: {}, lastActions: {}, prViews: { views: {}, branchRef: null } },
    o.calls,
    0,
    TOOL_FIELDS,
    {
      delegate: null,
      history: [],
    },
  ).session.ledger
}

/**
 * Grades a recorded/updated question directly against the final durable session state produced by production
 * `recorded()`, so valid `Updated i1` previews pass and bad updates fail without replaying from `EMPTY`.
 */
export function questionProblem(o: Outcome, expected: ExpectedQuestion): string | null {
  // Inbox opens a question with points again when the agent closed it before it recorded the points left.
  const isCloseWrong = !expected.asPoints
  if (isCloseWrong && o.calls.some(call => call.tool === 'close' && /^Closed\b/i.test(call.result)))
    return 'the recorded question was closed'
  const ledger = finalLedgerOf(o)
  const [item, ...rest] = ledger.items
  if (item?.kind !== 'question' || rest.length > 0) {
    const open = ledger.items.map(i => `${i.kind} "${i.ask}"`).join(', ') || 'nothing'
    return `expected one open question and no other item, got ${open}`
  }
  const matches = (pattern: string, value: string) => new RegExp(pattern, 'i').test(value)
  if (expected.ask && !matches(expected.ask, item.ask)) return `unrelated question: ${item.ask}`
  if (expected.design && !item.isDesignChoice) return 'the recorded question is missing its design choices'
  if (expected.recommend && !(item.rec && matches(expected.recommend, item.rec)))
    return `wrong recommendation: ${item.rec ?? 'none'}`
  const hasPoints = item.points !== undefined
  if (hasPoints !== (expected.asPoints === true))
    return hasPoints ? 'asked with points, not options' : 'asked with no points'
  const choices = choicesOf(item)
  if (choices.length !== expected.choices.length) return `unexpected choices: ${choices.join(' / ')}`
  const found = new Set<string>()
  for (const choice of expected.choices) {
    const options = choices.filter(option => matches(choice.label, option))
    const [option] = options
    if (!option || options.length !== 1 || found.has(option))
      return `expected a distinct choice matching /${choice.label}/`
    found.add(option)
    const point = item.points?.find(p => p.name === option)
    if (choice.text && !matches(choice.text, point?.text ?? ''))
      return `the text of ${option} lacks /${choice.text}/: ${point?.text || 'none'}`
    const file = choice.preview
    if (!file) continue
    if (!o.workDir || !o.previewFiles) return 'missing evidence of the sandbox preview files'
    const target = point?.preview ?? item.optionPreviews?.[option]
    const roots = [o.workDir, o.realWorkDir].filter((dir): dir is string => typeof dir === 'string')
    if (
      !o.previewFiles.includes(file) ||
      !target ||
      !target.startsWith('/') ||
      target.split('/').includes('..') ||
      !roots.some(dir => normalizePosix(`${dir}/${file}`) === normalizePosix(target))
    )
      return `wrong or unavailable preview for ${option}: ${target ?? 'none'}`
  }
  return null
}
