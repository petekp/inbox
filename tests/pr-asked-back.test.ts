import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { endTurn, notePrompt } from '../core/runtime/session-turns'
import { emptySession } from '../core/view/session-files'
import type { Session } from '../types'
import { BLOCKED_PR } from './session-helpers'

const REF = 'acme/app#31'

function dismissedSession(text = 'Dismissed'): Session {
  const s = emptySession()

  return {
    ...s,
    prViews: { ...s.prViews, branchRef: 'acme/app#1', views: { [REF]: { ...BLOCKED_PR, ref: REF } } },
    lastActions: { ['pr:' + REF]: { kind: 'mark', action: 'pr-dismiss', text, at: 1, turnsStarted: 0 } },
  }
}

const said = (s: Session, text: string) => notePrompt(CLAUDE_CODE, s, text, false, null).state
const replied = (s: Session, reply: string) => endTurn(CLAUDE_CODE, s, reply, false, 1)
const isBack = (s: Session) => s.ledger.prs.includes(REF) && s.lastActions['pr:' + REF] === undefined

describe('a PR the user dismissed', () => {
  test('comes back when a message of theirs names it and then a reply does, in any form', () => {
    const asked = said(dismissedSession(), 'Put #31 back on my PRs tab')
    for (const reply of ['#31 is back.', 'Back: https://github.com/acme/app/pull/31', 'acme/app#31 is back.'])
      expect(isBack(replied(asked, reply))).toBe(true)
    expect(isBack(replied(said(replied(asked, 'Which one?'), 'That one'), '#31 is back.'))).toBe(true)
  })

  test('comes back though a later message, which no one says the user sent, names it too', () => {
    const asked = said(dismissedSession(), 'Put #31 back')
    const woken = notePrompt(CLAUDE_CODE, asked, 'Check whether #31 passed', false, null, false).state
    expect(isBack(replied(woken, '#31 is back.'))).toBe(true)
  })

  test('stays off while only the reply or only the message names it', () => {
    expect(isBack(replied(said(dismissedSession(), 'What is left?'), 'Only #31 is left.'))).toBe(false)
    expect(isBack(replied(said(dismissedSession(), 'Put #31 back'), 'Done.'))).toBe(false)
    expect(isBack(replied(said(dismissedSession(), 'Put #31 back'), 'Run `gh pr view #31`.'))).toBe(false)
  })

  test('stays off when the message came before the Dismiss, or from another agent', () => {
    const asked = said(dismissedSession(), 'Check #31')
    const again: Session = { ...asked, lastActions: dismissedSession().lastActions }
    expect(isBack(replied(said(again, 'What is left?'), 'Only #31 is left.'))).toBe(false)
    const fromAgent = said(dismissedSession(), '<hc from="t5">Put #31 back</hc>')
    expect(isBack(replied(fromAgent, '#31 is back.'))).toBe(false)
  })

  test('stays off once it merged or closed', () => {
    for (const text of ['Merged', 'Closed'])
      expect(isBack(replied(said(dismissedSession(text), 'Put #31 back'), '#31 has ended.'))).toBe(false)
  })
})
