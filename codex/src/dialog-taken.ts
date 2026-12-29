// Takes the questions of a dialog Codex's agent calls for as inbox rows, so that the hook can refuse the dialog.

import { dialogQuestions, RECOMMENDED_SUFFIX } from '../../core/domain/catch-up-text'
import { closedAnswers } from '../../core/domain/closed-answers'
import { dismissedFindingOf, repeatsSettled, sameAsk } from '../../core/domain/ask-match'
import { rewordsRequest } from '../../core/domain/ask-request'
import { words } from '../../core/domain/ask-words'
import { addNewItem, restatedItem } from '../../core/domain/ledger-update'
import { plainRecord } from '../../core/domain/plain-rows'
import { choicesOf } from '../../core/domain/question-points'
import { TOOL_FIELDS } from '../../core/domain/tool-schemas'
import { delegateOf } from '../../core/remote/hc-terminals'
import type { DelegateRead } from '../../core/remote/hc-terminals'
import { settledRefusal } from '../../core/runtime/record-tool'
import type { Closed, ClosedFinding, Item, Ledger, Session } from '../../types'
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

/** Whether `entry` offers the choices of `item`, or none, so that an answer to `item` answers it too. */
function isSameChoice(item: Pick<Item, 'options' | 'points'>, entry: Entry): boolean {
  const key = (options: readonly string[]) =>
    options
      .map(o => words(o).join(' '))
      .toSorted()
      .join('\n')

  return entry.options.length === 0 || key(choicesOf(item)) === key(entry.options)
}

/**
 * The open question `entry` asks again. In another turn or in the same dialog, one with other choices is a new question,
 * since "How should I proceed?" can ask about anything.
 */
function openRepeatOf(ledger: Ledger, entry: Entry, sameDialog: ReadonlySet<string>): Item | undefined {
  return ledger.items.find(i => {
    if (i.kind !== 'question') return false
    if (sameDialog.has(i.id)) return sameAsk(i.ask, entry.ask) && isSameChoice(i, entry)
    const isSameRequest = sameAsk(i.ask, entry.ask) || rewordsRequest({ ask: i.ask, options: choicesOf(i) }, entry)

    return isSameRequest && (i.turn === ledger.turn || isSameChoice(i, entry))
  })
}

/** What the person settled that `entry` asks again: a question they dismissed or answered in this turn, or a dismissed finding. */
function settledOf(ledger: Ledger, entry: Entry): Closed | ClosedFinding | undefined {
  const candidate = { ...entry, label: null }
  const isSettled = (c: Closed) =>
    c.how === 'dismissed' || (c.how === 'answered' && c.item?.turn !== undefined && c.item.turn === ledger.turn)

  return (
    ledger.closed.findLast(
      c => isSettled(c) && repeatsSettled(c, candidate) && (!c.item || isSameChoice(c.item, entry)),
    ) ?? dismissedFindingOf(ledger.closedFindings, entry.ask)
  )
}

/** A dialog call's questions as rows: the state with them, each one's row id or null when settled, and the refusal. */
type Taken<S extends Session> = { state: S; rowIds: (string | null)[]; reason: string }

/**
 * `s` with each question of a dialog call as an open question, in the call's order, and what a refused call tells
 * the agent. A question that is open already, or that the person settled, adds none. Null for a call `entriesOf` leaves
 * to Codex.
 */
function dialogTaken<S extends Session>(s: S, questions: unknown, now: number): Taken<S> | null {
  const entries = entriesOf(questions)
  if (!entries) return null
  const answers = closedAnswers(s.ledger.closed, s.lastActions)
  const added = new Set<string>()
  const taken: TakenQuestion[] = []
  const rowIds: (string | null)[] = []
  let ledger = s.ledger
  for (const entry of entries) {
    const open = openRepeatOf(ledger, entry, added)
    const settled = open ? undefined : settledOf(ledger, entry)
    if (settled) {
      taken.push({ is: 'settled', ask: entry.ask, why: settledRefusal(settled, answers, TOOL_FIELDS) })
      rowIds.push(null)
      continue
    }
    const r = open ? restatedItem(ledger, open, entry, now) : addNewItem(ledger, entry, now)
    ledger = r.ledger
    if (r.is === 'added') added.add(r.id)
    rowIds.push(r.id)
    const keptOptions = open && !isSameChoice(open, entry) ? choicesOf(open) : null
    taken.push({ is: 'open', ask: entry.ask, openAs: open?.ask ?? entry.ask, keptOptions })
  }

  return { state: { ...s, ledger }, rowIds, reason: dialogTakenText(taken) }
}

/** The rows linked to the questions of the dialog `callId` opens, so that an answer to either settles both. */
function linkedToDialog<S extends Session>({ state, rowIds }: Taken<S>, questions: unknown, callId: string): S {
  const titles = dialogQuestions(questions).map(q => q.question)
  const items = state.ledger.items.map(item => {
    const index = rowIds.indexOf(item.id)
    const question = titles[index]

    return question === undefined ? item : { ...item, dialog: { callId, index, question } }
  })

  return { ...state, ledger: { ...state.ledger, items } }
}

/**
 * PreToolUse's answer to a dialog call. It saves the questions as rows, and refuses the dialog when a look can show
 * them. Null lets the dialog open: when no look can, when the questions cannot be saved, in a delegate session, whose
 * questions the inbox leaves to the session that started it, and for a subagent, which an answer in the inbox would
 * not reach. Once the rows are saved, a later failure does not open the dialog, which would show each question twice.
 */
export async function dialogAnswer<S extends Session>(
  call: {
    questions: unknown
    callId: string | undefined
    isSubagent: boolean
    isShown: (s: S) => boolean
    delegate: () => Promise<DelegateRead>
  },
  store: { read: () => Promise<S>; update: (change: (s: S) => S) => Promise<S> },
  now: () => number,
): Promise<Record<string, unknown> | null> {
  if (call.isSubagent || delegateOf(await call.delegate())) return null
  const refusals: Taken<S>[] = []
  const change = (s: S): S => {
    const taken = dialogTaken(s, call.questions, now())
    if (!taken) return s
    if (call.isShown(s)) refusals.push(taken)
    else if (call.callId !== undefined) return linkedToDialog(taken, call.questions, call.callId)

    return taken.state
  }
  const saved = await store.update(change).catch(() => store.read().catch(() => null))
  const [refusal] = refusals
  if (!refusal || !saved) return null
  const savedIds = new Set(saved.ledger.items.map(i => i.id))
  const isEachSaved = refusal.rowIds.every(id => id === null || savedIds.has(id))
  if (!isEachSaved) return null

  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: refusal.reason,
    },
  }
}
