import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY } from '../core/domain/ledger'
import { closeByAgent } from '../core/domain/ledger-close'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { addAgentItem, addFinding, applyCatchUp, applyExchangeUpdate, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { appliedCatchUp } from '../core/runtime/session-status'
import { emptySession } from '../core/view/session-files'
import type { Exchange, Item, Ledger, Session } from '../types'

const exchange = (person: string | null, reply: string): Exchange => ({
  person,
  trigger: null,
  activity: [],
  reply,
  turn: 2,
  press: null,
  screen: '',
  tasks: [],
})

function recorded(ask: string, options: string[], rec: string | null, at = 1): Ledger {
  return addAgentItem({ ...EMPTY, turn: 1 }, { kind: 'question', ask, options, rec, helps: [] }, at).ledger
}

const update = (text: string) => {
  const parsed = parseReply(text)
  if (!parsed) throw new Error(`not an update: ${text}`)
  return parsed
}

const only = (ledger: Ledger): Item => {
  const [item] = ledger.items
  if (!item) throw new Error('no open item')
  return item
}

describe('what a model update may change on a question', () => {
  test('a question that copies a dialog question keeps its ask, options and recommendation', () => {
    const base = recorded('Deploy to production now?', ['Yes', 'No'], 'No')
    const linked = {
      ...base,
      items: base.items.map(i => ({ ...i, dialog: { callId: 'c1', index: 0, question: 'Deploy to production now?' } })),
    }
    for (const line of [
      'UPDATE: i1 | Yes / No / Later | - | Deploy to staging only?',
      'UPDATE: i1 | Yes / No | Yes | Deploy to staging only?',
    ]) {
      const next = only(applyUpdate(linked, update(line), 2, 2))
      expect([next.ask, next.options, next.rec]).toEqual(['Deploy to production now?', ['Yes', 'No'], 'No'])
    }
  })

  test('new options drop the old options previews and their page', () => {
    const base = recorded('Which layout?', ['Grid', 'List'], null)
    const paged = {
      ...base,
      items: base.items.map(i => ({
        ...i,
        optionPreviews: { Grid: '/tmp/grid.png', List: '/tmp/list.png' },
        optionDescriptions: { Grid: 'Cards in rows', List: 'One per line' },
        previewPage: '/state/previews/i1.html',
      })),
    }
    const next = only(applyUpdate(paged, update('UPDATE: i1 | Grid / Table | -'), 2, 2))
    expect([next.options, next.optionPreviews, next.optionDescriptions, next.previewPage]).toEqual([
      ['Grid', 'Table'],
      { Grid: '/tmp/grid.png' },
      { Grid: 'Cards in rows' },
      undefined,
    ])
  })

  test('an answer that lands after the agent recorded the question again leaves what the agent recorded', () => {
    const base = recorded('Which cache should the API use?', ['Redis', 'Valkey'], 'Valkey')
    const recordedAgain = { ...base, items: base.items.map(i => ({ ...i, reportedAt: 7 })) }
    const lines =
      'UPDATE: i1 | Redis / Memcached | Redis\nNEW: decide | - | Which cache should the API use? | - | Redis'
    const late = only(applyUpdate(recordedAgain, update(lines), 9, 2, 5))
    expect([late.options, late.rec]).toEqual([['Redis', 'Valkey'], 'Valkey'])
    expect(applyUpdate(recordedAgain, update('CLOSED: i1 | Redis'), 9, 2, 5).items.map(i => i.id)).toEqual(['i1'])
    const onTime = only(applyUpdate(recordedAgain, update('UPDATE: i1 | - | Redis'), 9, 2, 8))
    expect(onTime.rec).toBe('Redis')
  })

  test('an answer that lands after the agent changed a question the model added leaves what the agent set', () => {
    const added = applyUpdate(
      { ...EMPTY, turn: 1 },
      update('NEW: decide | - | Merge the docs PR? | Yes / No | Yes'),
      1,
      1,
    )
    const changed = { ...added, items: added.items.map(i => ({ ...i, rec: 'No', reportedAt: 7 })) }
    expect(only(applyUpdate(changed, update('UPDATE: i1 | - | Yes'), 9, 2, 5)).rec).toBe('No')
  })

  test('new options keep only a recommendation that is one of them', () => {
    const base = recorded('Ship the build tonight?', ['Yes, after QA', 'Yes', 'No'], 'Yes, after QA')
    const unrelated = exchange('how is the build going?', 'The build passed.')
    expect(only(applyExchangeUpdate(base, update('UPDATE: i1 | Yes / No | Yes'), unrelated, 2, 2)).rec).toBe(null)
  })

  test('a recorded recommendation moves to Yes or No only when the exchange says it', () => {
    const base = recorded('Ship the build tonight?', ['Yes', 'No'], 'No')
    const unrelated = exchange('how is the build going?', 'The build passed.')
    for (const line of ['UPDATE: i1 | - | Yes | -', 'NEW: decide | - | Ship the build tonight? | Yes / No | Yes'])
      expect(only(applyExchangeUpdate(base, update(line), unrelated, 2, 2)).rec).toBe('No')
    const said = exchange('yes, ship it tonight', 'Shipping it.')
    expect(only(applyExchangeUpdate(base, update('UPDATE: i1 | - | Yes | -'), said, 2, 2)).rec).toBe('Yes')
  })

  test('a NEW line that restates a recorded question once a question the model added closes still needs the exchange to say Yes', () => {
    const staging = applyUpdate(
      { ...EMPTY, turn: 1 },
      update('NEW: decide | - | Deploy the API to staging now? | Yes / No | Yes'),
      1,
      1,
    )
    const both = addAgentItem(
      staging,
      { kind: 'question', ask: 'Deploy the API to production now?', options: ['Yes', 'No'], rec: 'No', helps: [] },
      1,
    ).ledger
    const lines = 'CLOSED: i1 | done: deployed to staging\nNEW: decide | - | Deploy the API now? | Yes / No | Yes'
    const next = applyExchangeUpdate(both, update(lines), exchange('status?', 'Staging is done.'), 2, 2)
    expect(next.items.map(i => [i.id, i.rec])).toEqual([['i2', 'No']])
  })
})

describe('what a model update may close', () => {
  test('a fix closes its finding when the exchange holds only another agent message', () => {
    const found = addFinding(EMPTY, {
      kind: 'issue',
      title: 'The upload request has no timeout',
      detail: 'A slow server hangs the upload.',
      path: null,
      at: 1,
    }).ledger
    const fromLead = exchange('<hc from=lead>Fix the timeout</hc>', 'Added the missing timeout to the upload request.')
    const next = applyExchangeUpdate(found, update('FIXED: f1 | Added the missing timeout'), fromLead, 2, 2)
    expect([next.findings, next.closedFindings.map(f => f.id)]).toEqual([[], ['f1']])
  })

  test('a close that copies an agent close, or another close in the same update, closes nothing', () => {
    const asks = applyUpdate(
      { ...EMPTY, turn: 1 },
      update(
        'NEW: decide | - | Post the crash report upstream? | Yes / No | -\nNEW: decide | - | Link the crash report in the notes? | Yes / No | -\nNEW: decide | - | Tell the reviewer about the crash report? | Yes / No | -',
      ),
      1,
      1,
    )
    const agentClosed = closeByAgent(CLAUDE_CODE, asks, 'i1', { reason: 'done: posted the issue as #615' }, 2).ledger
    const copied = applyUpdate(agentClosed, update('CLOSED: i2 | done: posted the issue as #615'), 3, 3)
    expect(copied.items.map(i => i.id)).toEqual(['i2', 'i3'])
    const twice = applyUpdate(
      asks,
      update('CLOSED: i2 | done: posted the issue as #615\nCLOSED: i3 | done: posted the issue as #615'),
      3,
      3,
    )
    expect(twice.items.map(i => i.id)).toEqual(['i1', 'i3'])
    const [agentClose] = agentClosed.closed
    if (!agentClose) throw new Error('the agent close was not saved')
    const whole = applyUpdate(agentClosed, update(`CLOSED: i2 | ${agentClose.outcome}`), 3, 3)
    expect(whole.items.map(i => i.id)).toEqual(['i2', 'i3'])
  })

  test('a close that cannot apply leaves its outcome free for another item', () => {
    const asked = recorded('Post the crash report upstream?', ['Yes', 'No'], null)
    const both = applyUpdate(
      asked,
      update('NEW: decide | - | Link the crash report in the notes? | Yes / No | -'),
      1,
      2,
    )
    const lines = 'CLOSED: i1 | done: posted the issue as #615\nCLOSED: i2 | done: posted the issue as #615'
    expect(both.items.map(i => i.id)).toEqual(['i1', 'i2'])
    expect(applyUpdate(both, update(lines), 3, 3).items.map(i => i.id)).toEqual(['i1'])
  })

  test('a catch-up closes a question with an answer from a turn it read, when the pending exchange is an agent message', () => {
    const base = recorded('Which cache should the API use?', ['Redis', 'In-memory'], null)
    const pending = [{ turnsStarted: 2, ex: exchange('<hc from=lead>status?</hc>', 'Still on the cache.') }]
    const s: Session = { ...emptySession(), ledger: base, pending }
    const conversation = 'Person: which cache?\nAgent: Redis or in-memory?\nPerson: Redis\nAgent: Using Redis.'
    const answer = { update: update('CLOSED: i1 | Redis'), conversation, askedAt: 2 }
    const caughtUp = appliedCatchUp(s, s, answer, 2, false)
    expect(caughtUp.ledger.closed.map(c => [c.id, c.outcome])).toEqual([['i1', 'Redis']])
    const unsaid = applyCatchUp(base, update('UPDATE: i1 | Redis / Valkey | -'), conversation, 2, 2)
    expect(only(unsaid).options).toEqual(['Redis', 'In-memory'])
  })

  test('a catch-up takes no answer when every message it read for the person came from another agent', () => {
    const base = recorded('Deploy the billing service?', ['Yes', 'No'], null)
    const conversation = 'Person: <hc from=lead>Yes</hc>\nAgent: Waiting for approval.'
    expect(only(applyCatchUp(base, update('CLOSED: i1 | Yes'), conversation, 2, 2)).id).toBe('i1')
  })
})
