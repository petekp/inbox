import { isAbsolute, join, normalize } from 'node:path'

import { EMPTY } from '../core/domain/ledger'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recordItem } from '../core/runtime/record-tool'
import type { Outcome } from './agent-checks'

export type ExpectedQuestion = {
  ask?: string
  choices: { label: string; preview?: string }[]
  recommend: string
  design?: true
}

export function questionProblem(o: Outcome, expected: ExpectedQuestion): string | null {
  let ledger = EMPTY
  for (const [i, call] of o.calls.entries()) {
    if (call.tool === 'close' && /^Closed\b/i.test(call.result)) return 'the recorded question was closed'
    if (call.tool !== 'record' || !/^(?:Recorded\.|Already open\b)/i.test(call.result)) continue
    ledger = recordItem(CLAUDE_CODE, ledger, call.args, i, TOOL_FIELDS, []).ledger
  }
  const [item] = ledger.items
  if (!item || ledger.items.length !== 1 || item.kind !== 'question') return 'expected one accepted question'
  const matches = (pattern: string, value: string) => new RegExp(pattern, 'i').test(value)
  if (expected.ask && !matches(expected.ask, item.ask)) return `unrelated question: ${item.ask}`
  if (expected.design && !item.isDesignChoice) return 'the recorded question is missing its design choices'
  if (!item.rec || !matches(expected.recommend, item.rec)) return `wrong recommendation: ${item.rec ?? 'none'}`
  if (item.options.length !== expected.choices.length) return `unexpected choices: ${item.options.join(' / ')}`
  const found = new Set<string>()
  for (const choice of expected.choices) {
    const options = item.options.filter(option => matches(choice.label, option))
    const [option] = options
    if (!option || options.length !== 1 || found.has(option))
      return `expected a distinct choice matching /${choice.label}/`
    found.add(option)
    const file = choice.preview
    if (!file) continue
    if (!o.workDir || !o.previewFiles) return 'missing evidence of the sandbox preview files'
    const target = item.optionPreviews?.[option]
    const roots = [o.workDir, o.realWorkDir].filter((dir): dir is string => typeof dir === 'string')
    if (
      !o.previewFiles.includes(file) ||
      !target ||
      !isAbsolute(target) ||
      target.split('/').includes('..') ||
      !roots.some(dir => join(dir, file) === normalize(target))
    )
      return `wrong or unavailable preview for ${option}: ${target ?? 'none'}`
  }
  return null
}
