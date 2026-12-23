import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { EMPTY } from '../core/domain/ledger'
import { addAgentItem, addFinding, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { recordClose, toolAnswer } from '../core/runtime/tools'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { Ledger } from '../types'

const NO_PRESSES = { lastActions: {}, turnStartedAt: null }
const QUESTION = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'Memcached'] }

describe("the user's answer after the agent closed a question with a reason", () => {
  const closedWithReason = (): Ledger => {
    const asked = addAgentItem({ ...EMPTY, turn: 1 }, { ...QUESTION, kind: 'question', rec: null, helps: [] }, 1000)
    return recordClose(CLAUDE_CODE, asked.ledger, { id: 'i1', reason: 'moved to the checklist' }, 1100, NO_PRESSES)
      .ledger
  }

  test('a question back is refused and keeps the earlier reason', () => {
    const late = recordClose(CLAUDE_CODE, closedWithReason(), { id: 'i1', answer: 'Why not Redis?' }, 1200, NO_PRESSES)
    expect([late.result, late.personLine]).toEqual([
      'Not closed: the user asked a question back, so it keeps your earlier reason. Answer them in your reply, and close it when they decide.',
      null,
    ])
    expect(late.ledger.closed.map(c => [c.how, c.outcome])).toEqual([
      ['claude', 'closed by Claude: moved to the checklist'],
    ])
  })

  test('a question back on a task is refused, open or after the agent closed it with a reason', () => {
    const task = { kind: 'task' as const, ask: 'Sign in to the staging dashboard', options: [], rec: null, helps: [] }
    const open = addAgentItem({ ...EMPTY, turn: 1 }, task, 1000).ledger
    const closed = recordClose(CLAUDE_CODE, open, { id: 'i1', reason: 'moved to the checklist' }, 1100, NO_PRESSES)
    const openRefused = recordClose(CLAUDE_CODE, open, { id: 'i1', answer: 'Where do I sign in?' }, 1200, NO_PRESSES)
    expect([openRefused.result, openRefused.ledger]).toEqual([
      'Not closed: the user asked a question back about this task, so it stays open. Answer them in your reply, and close the task once they do it.',
      open,
    ])
    const closedRefused = recordClose(
      CLAUDE_CODE,
      closed.ledger,
      { id: 'i1', answer: 'Where do I sign in?' },
      1200,
      NO_PRESSES,
    )
    expect([closedRefused.result, closedRefused.ledger]).toEqual([
      'Not closed: the user asked a question back about this task, so it keeps your earlier reason. Answer them in your reply, and close the task once they do it.',
      closed.ledger,
    ])
  })

  test('an answer or reason that says the row stays open closes nothing', () => {
    const asked = addAgentItem({ ...EMPTY, turn: 1 }, { ...QUESTION, kind: 'question', rec: null, helps: [] }, 1000)
    for (const [ledger, input, field] of [
      [asked.ledger, { id: 'i1', answer: 'kept open' }, 'answer'],
      [asked.ledger, { id: 'i1', reason: 'kept open' }, 'reason'],
      [closedWithReason(), { id: 'i1', answer: 'leave it open' }, 'answer'],
      [asked.ledger, { id: 'i1', reason: 'It stays open' }, 'reason'],
      [asked.ledger, { id: 'i1', reason: 'I left it open for now' }, 'reason'],
      [closedWithReason(), { id: 'i1', answer: "It's still open" }, 'answer'],
      [closedWithReason(), { id: 'i1', answer: 'It’s still open' }, 'answer'],
      [asked.ledger, { id: 'i1', reason: "I'll leave it open" }, 'reason'],
      [asked.ledger, { id: 'i1', reason: "I'm keeping it open" }, 'reason'],
      [asked.ledger, { id: 'i1', reason: "I've left it open" }, 'reason'],
      [asked.ledger, { id: 'i1', reason: 'The question stays open' }, 'reason'],
      [asked.ledger, { id: 'i1', reason: 'I left it open until they decide' }, 'reason'],
    ] as const) {
      const r = recordClose(CLAUDE_CODE, ledger, input, 1200, NO_PRESSES)
      expect([r.result, r.ledger]).toEqual([
        `Not closed: the ${field} says it stays open. To keep it open, make no close call.`,
        ledger,
      ])
    }
  })

  test('a reason that kept the row open for a while and then closed it closes the row', () => {
    const asked = addAgentItem({ ...EMPTY, turn: 1 }, { ...QUESTION, kind: 'question', rec: null, helps: [] }, 1000)
    for (const reason of [
      'I kept it open until CI passed; merged now',
      'It was left open by mistake, fixed in #1650',
    ]) {
      const r = recordClose(CLAUDE_CODE, asked.ledger, { id: 'i1', reason }, 1200, NO_PRESSES)
      expect([r.ledger.items, r.ledger.closed.map(c => c.id)]).toEqual([[], ['i1']])
    }
  })

  test('an answer to a question about opening or closing something closes it, even when it says to keep it open', () => {
    const asking = (ask: string, options: string[]) =>
      addAgentItem({ ...EMPTY, turn: 1 }, { kind: 'question', ask, options, rec: null, helps: [] }, 1000).ledger
    const issue = asking('Close GitHub issue 12?', ['Close it', 'Keep it open'])
    const lateIssue = recordClose(CLAUDE_CODE, issue, { id: 'i1', reason: 'moved to the checklist' }, 1100, NO_PRESSES)
    for (const [ledger, answer] of [
      [issue, 'Keep it open'],
      [issue, 'Keep it open for now'],
      [issue, 'Keep it open.'],
      [asking('Leave PR 40 open while I rebase?', []), 'leave it open'],
      [lateIssue.ledger, 'Keep it open for now'],
    ] as const) {
      const r = recordClose(CLAUDE_CODE, ledger, { id: 'i1', answer }, 1200, NO_PRESSES)
      expect(r.ledger.closed.map(c => [c.how, c.outcome])).toEqual([['answered', answer]])
    }
  })

  test('the answer closes it as answered now, so recording it again this turn reopens it', () => {
    const answered = recordClose(CLAUDE_CODE, closedWithReason(), { id: 'i1', answer: 'Redis' }, 1500, NO_PRESSES)
    expect(answered.ledger.closed.map(c => [c.how, c.outcome, c.at])).toEqual([['answered', 'Redis', 1500]])
    const again = toolAnswer(
      CLAUDE_CODE,
      answered.ledger,
      { views: {}, branchRef: null },
      'record',
      QUESTION,
      1600,
      { lastActions: {}, turnStartedAt: 1400 },
      TOOL_FIELDS,
      null,
    )
    expect(again.result).toStartWith('Reopened: you closed it earlier in this turn.')
  })

  test('"Not now" reopens the finding the question replaced, as it does on an open question', () => {
    const open = addFinding(EMPTY, {
      kind: 'issue',
      title: 'Dismissed findings come back when recorded again',
      detail: 'd',
      path: null,
      at: 1,
    }).ledger
    const reply =
      'NEW: decide | - | Fix dismissed findings coming back when recorded again? | Yes / Not now | -\nASKED: f1 | new 1'
    const update = parseReply(reply)
    if (!update) throw new Error('The reply did not parse.')
    const asked = applyUpdate(open, update, 6, 1)
    const closed = recordClose(CLAUDE_CODE, asked, { id: 'i2', reason: 'moved to the checklist' }, 8, NO_PRESSES)
    expect(closed.ledger.findings).toEqual([])
    const late = recordClose(CLAUDE_CODE, closed.ledger, { id: 'i2', answer: 'Not now' }, 9, NO_PRESSES)
    expect([late.ledger.findings.map(f => [f.id, f.reopenedAt]), late.ledger.closedFindings]).toEqual([[['f1', 9]], []])
  })
})
