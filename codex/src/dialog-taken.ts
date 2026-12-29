// Takes the questions of a dialog Codex's agent calls for as inbox rows, so that the hook can refuse the dialog.

import { dialogQuestions, RECOMMENDED_SUFFIX } from '../../core/domain/catch-up-text'
import { unsentAnswers } from '../../core/domain/last-actions'
import { addAgentItem } from '../../core/domain/ledger-update'
import { plainRecord } from '../../core/domain/plain-rows'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { delegateOf } from '../../core/remote/hc-terminals'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import { settledRefusal } from '../../core/runtime/record-tool'
import type { Item, Session } from '../../types'
import { dialogTakenText } from './texts'
import type { TakenQuestion } from './texts'

type Entry = Pick<Item, 'kind' | 'ask' | 'options' | 'rec' | 'helps' | 'isDesignChoice' | 'isFromDialog'>

/**
 * The questions of a dialog call as rows. Null for a call Codex refuses with its own error, which the agent has to
 * read: one with no questions, a blank title, or options that are empty or hold a blank one.
 */
function entriesOf(questions: unknown): Entry[] | null {
  const read = dialogQuestions(questions)
  const given = Array.isArray(questions) ? (questions as { options?: unknown }[]) : []
  const isEachWhole = given.every(({ options }, n) => {
    const isLeftOut = options === undefined || options === null
    return isLeftOut || (Array.isArray(options) && options.length > 0 && options.length === read[n]?.options.length)
  })
  if (read.length === 0 || read.length !== given.length || !isEachWhole) return null

  return read.map(q => {
    const recommended = q.options.find(o => RECOMMENDED_SUFFIX.test(o))
    const label = (option: string) => option.replace(RECOMMENDED_SUFFIX, '')
    const { raw, links } = plainRecord({ ask: q.question, options: q.options.map(label) }, [])
    const options = raw.options as string[]

    return {
      kind: 'question',
      ask: raw.ask as string,
      options,
      rec: recommended === undefined ? null : (options[q.options.indexOf(recommended)] ?? null),
      helps: links,
      isDesignChoice: false,
      isFromDialog: true,
    }
  })
}

/**
 * `s` with each question of a dialog call as an open question, in the call's order, and what the refused call tells
 * the agent. A question that is open already, or that the person settled, adds none. Null when the dialog has to open.
 */
function dialogTaken<S extends Session>(s: S, questions: unknown, now: number): { state: S; reason: string } | null {
  const entries = entriesOf(questions)
  if (!entries) return null
  const unsent = unsentAnswers(s.ledger.closed, s.lastActions)
  const added = new Set<string>()
  const taken: TakenQuestion[] = []
  let ledger = s.ledger
  for (const entry of entries) {
    const r = addAgentItem(ledger, entry, now, added)
    ledger = r.ledger
    if (r.is === 'added') added.add(r.id)
    if (r.is === 'closed')
      taken.push({ is: 'settled', ask: entry.ask, why: settledRefusal(r.record, unsent, TOOL_FIELDS) })
    else taken.push({ is: 'open', ask: entry.ask, openAs: ledger.items.find(i => i.id === r.id)?.ask ?? entry.ask })
  }

  return { state: { ...s, ledger }, reason: dialogTakenText(taken) }
}

/**
 * PreToolUse's answer to a dialog call: it refuses the dialog once the questions are saved. Null lets the dialog open:
 * when they cannot be saved, in a delegate session, whose questions the inbox leaves to the session that started it,
 * and for a subagent, which an answer in the inbox would not reach.
 */
export async function dialogAnswer<S extends Session>(
  call: { questions: unknown; isSubagent: boolean; delegate: () => Promise<DelegateRead> },
  write: (change: (s: S) => S) => Promise<S>,
  now: () => number,
): Promise<Record<string, unknown> | null> {
  if (call.isSubagent || delegateOf(await call.delegate())) return null
  let reason: string | null = null
  try {
    await write(s => {
      const taken = dialogTaken(s, call.questions, now())
      reason = taken?.reason ?? null

      return taken?.state ?? s
    })
  } catch {
    return null
  }
  if (reason === null) return null

  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  }
}
