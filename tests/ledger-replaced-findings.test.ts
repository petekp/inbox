import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import {
  closeFinding,
  closeItem,
  closedState,
  MAX_CLOSED,
  pruneClosed,
  reopenFinding,
  reopenItem,
} from '../core/domain/ledger-close'
import { addAgentItem, addFinding, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { applyPress } from '../core/view/press-reducer'
import { NO_SESSION_PRS } from '../core/domain/help-steps'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { recordClose, toolAnswer } from '../core/runtime/tools'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'

const NO_PRESSES = { lastActions: {}, turnStartedAt: null }

describe('a finding replaced by a question', () => {
  const finding = (title: string, detail = 'd') => ({
    kind: 'issue' as const,
    title,
    detail,
    path: null,
    at: 1,
  })
  const ctx = {
    now: 9,
    turnsStarted: 1,
    holdMs: 1000,
    sessionPrs: NO_SESSION_PRS,
    comparePage: '/plugin/hooks/compare-page.html',
    compareInBackground: true,
  }
  const asked = () => {
    const open = addFinding(EMPTY, finding('Dismissed findings come back when recorded again')).ledger
    const reply =
      'NEW: decide | - | Fix dismissed findings coming back when recorded again? | Yes / Not now | -\nASKED: f1 | new 1'
    return applyUpdate(open, parseReply(reply)!, 6, 1)
  }

  test('a question can still return its finding after newer closed findings fill the history', () => {
    let ledger = asked()
    for (let index = 0; index < MAX_CLOSED; index++) {
      const title = `Fixed warning ${index}`
      const withFinding = addFinding(ledger, finding(title)).ledger
      const added = withFinding.findings.find(f => f.title === title)
      if (!added) throw new Error('Expected a new finding')
      ledger = closeFinding(withFinding, added.id, { how: 'update', outcome: 'fixed' }, 7)
    }
    const saved = upgradeLedger(JSON.parse(JSON.stringify(pruneClosed(ledger, new Set()))))
    const dismissed = closeItem(saved, 'i2', { how: 'dismissed', outcome: '' }, 8)
    expect(dismissed.findings.map(f => f.id)).toEqual(['f1'])
  })

  test('Undo takes back just the findings restored by that question in a batch', () => {
    const a = asked()
    const second = addFinding(a, finding('Export fails under load')).ledger
    const both = addAgentItem(
      second,
      {
        kind: 'question',
        ask: 'Fix this issue: Export fails under load?',
        options: [],
        rec: null,
        helps: [],
      },
      7,
    ).ledger
    expect(both.closedFindings.map(f => f.askedAs)).toEqual(['i2', 'i4'])
    const later = { how: 'answered' as const, outcome: 'Not now' }
    const batch = closeItem(closeItem(both, 'i2', later, 8), 'i4', later, 8)
    const saved = upgradeLedger(JSON.parse(JSON.stringify(batch)))
    expect(saved.findings.map(f => f.id)).toEqual(['f1', 'f3'])
    expect(reopenItem(saved, 'i4').findings.map(f => f.id)).toEqual(['f1'])
    expect(reopenItem(saved, 'i2').findings.map(f => f.id)).toEqual(['f3'])

    const legacy = { ...saved, findings: saved.findings.map(({ reopenedBy: _id, ...finding }) => finding) }
    const firstUndo = reopenItem(upgradeLedger(legacy), 'i2')
    const loaded = upgradeLedger(JSON.parse(JSON.stringify(firstUndo)))
    expect(reopenItem(loaded, 'i4').findings.map(f => f.id)).toEqual(['f1', 'f3'])
  })

  test('an ASKED line for an unrelated item leaves the finding open', () => {
    const open = addFinding(EMPTY, finding('Tabs unreadable in light theme')).ledger
    const reply = 'NEW: decide | - | Merge the release branch? | Yes / No | -\nASKED: f1 | new 1'
    const updated = applyUpdate(open, parseReply(reply)!, 6, 1)
    expect([updated.findings.map(f => f.id), updated.closedFindings]).toEqual([['f1'], []])
  })

  test('an item labelled with the finding id, or asking from its detail, or naming its PR, takes its place', () => {
    const open = addFinding(
      EMPTY,
      finding('Tabs unreadable', 'The Findings tab text vanishes in the light theme'),
    ).ledger
    const replies = [
      'NEW: decide | f1 | Which approach do you want? | A / B | -',
      'NEW: decide | - | Should the Findings tab text stay visible in the light theme? | Yes / No | -',
    ]
    for (const reply of replies)
      expect(applyUpdate(open, parseReply(`${reply}\nASKED: f1 | new 1`)!, 6, 1).findings).toEqual([])
    const withPr = addFinding(EMPTY, finding('Review thread open on PR #42')).ledger
    const named = addAgentItem(
      withPr,
      { kind: 'question', ask: 'Reply to the reviewer on #42?', options: [], rec: null, helps: [] },
      6,
    )
    expect(named.ledger.findings).toEqual([])
    const other = addAgentItem(
      withPr,
      { kind: 'question', ask: 'Reply to the reviewer on #43?', options: [], rec: null, helps: [] },
      6,
    )
    expect(other.ledger.findings.map(f => f.id)).toEqual(['f1'])
  })

  test('an unrelated question sharing common words with a finding does not replace it', () => {
    const open = addFinding(
      EMPTY,
      finding('Row flickers when idle', 'The inbox tab redraws the row on every tick'),
    ).ledger
    const ask = 'Should the Codex inbox tab keep its row order?'
    const fallback = applyUpdate(open, parseReply(`NEW: decide | - | ${ask} | Yes / No | -`)!, 6, 1)
    expect([fallback.items.length, fallback.findings.map(f => f.id)]).toEqual([1, ['f1']])
    const added = addAgentItem(open, { kind: 'question', ask, options: [], rec: null, helps: [] }, 6)
    expect(added.ledger.findings.map(f => f.id)).toEqual(['f1'])
    const claimed = parseReply('NEW: decide | - | Merge the release branch? | Yes / No | -\nASKED: f1 | new 1')!
    expect(applyUpdate(open, claimed, 6, 1).findings.map(f => f.id)).toEqual(['f1'])
  })

  test('the finding comes back when its question is dismissed, expired, put off or no longer applies', () => {
    const closings = [
      { how: 'dismissed' as const, outcome: 'dismissed' },
      { how: 'expired' as const, outcome: 'expired, unanswered' },
      { how: 'answered' as const, outcome: 'Not now' },
      { how: 'answered' as const, outcome: 'Later' },
      { how: 'answered' as const, outcome: 'Maybe later' },
      { how: 'answered' as const, outcome: 'Not now later' },
      { how: 'answered' as const, outcome: 'No maybe later' },
      { how: 'answered' as const, outcome: 'no defer it' },
      { how: 'claude' as const, outcome: 'closed by Claude: no longer applies' },
    ]
    for (const closing of closings) {
      const ledger = closeItem(asked(), 'i2', closing, 8)
      expect([ledger.findings.map(f => [f.id, f.askedAs]), ledger.closedFindings]).toEqual([[['f1', undefined]], []])
    }
  })

  test('an update that closes the question as put off brings the finding back', () => {
    const ledger = applyUpdate(asked(), parseReply('CLOSED: i2 | the person put it off for later')!, 8, 2)
    expect(ledger.findings.map(f => f.id)).toEqual(['f1'])
  })

  test('the finding stays closed when the question is answered or done', () => {
    for (const closing of [
      { how: 'answered' as const, outcome: 'Yes' },
      { how: 'answered' as const, outcome: 'Do not defer it' },
      { how: 'answered' as const, outcome: 'Fix it, no later than Friday' },
      { how: 'answered' as const, outcome: 'Node 22 or later' },
      { how: 'answered' as const, outcome: 'Yes, fix it now, docs later' },
      { how: 'update' as const, outcome: 'done: moved the null check later in init' },
      { how: 'done' as const, outcome: 'done' },
      { how: 'update' as const, outcome: 'fixed in the last commit' },
    ]) {
      const ledger = closeItem(asked(), 'i2', closing, 8)
      expect([ledger.findings, ledger.closedFindings.map(f => f.id)]).toEqual([[], ['f1']])
    }
  })

  test('a question that replaced two findings gives both back when it is put off', () => {
    const two = [finding('Review thread open on PR #42'), finding('PR #42 lacks a test for the retry path')]
    const open = two.reduce((l, f) => addFinding(l, f).ledger, EMPTY)
    const ask = { kind: 'question' as const, ask: 'Fix both PR #42 problems now?', options: [], rec: null, helps: [] }
    const replaced = addAgentItem(open, ask, 6).ledger
    expect(replaced.findings).toEqual([])
    const putOff = closeItem(replaced, 'i3', { how: 'answered', outcome: 'Not now' }, 8)
    expect([putOff.findings.map(f => [f.id, f.reopenedAt]), putOff.closedFindings]).toEqual([
      [
        ['f1', 8],
        ['f2', 8],
      ],
      [],
    ])
  })

  test('recording a question again after the agent closed it as put off takes the finding back in the same turn', () => {
    const putOff = recordClose(CLAUDE_CODE, asked(), { id: 'i2', answer: 'Not now' }, 8, NO_PRESSES)
    expect(putOff.ledger.findings.map(f => f.id)).toEqual(['f1'])
    const again = toolAnswer(
      CLAUDE_CODE,
      putOff.ledger,
      { views: {}, branchRef: null },
      'record',
      { kind: 'question', ask: 'Fix dismissed findings coming back when recorded again?', options: ['Yes', 'Not now'] },
      9,
      { lastActions: {}, turnStartedAt: 7 },
      TOOL_FIELDS,
      null,
    )
    expect(again.result).toStartWith('Reopened: you closed it earlier in this turn.')
    expect([
      again.ledger.items.map(i => i.id),
      again.ledger.findings,
      again.ledger.closedFindings.map(f => [f.id, f.askedAs]),
    ]).toEqual([['i2'], [], [['f1', 'i2']]])
  })

  test('reopening a put-off question, as Undo does, takes its finding back', () => {
    const putOff = closeItem(asked(), 'i2', { how: 'answered', outcome: 'Not now' }, 8)
    expect(putOff.findings.map(f => f.id)).toEqual(['f1'])
    const undone = reopenItem(putOff, 'i2')
    expect([undone.items.map(i => i.id), undone.findings, undone.closedFindings.map(f => [f.id, f.askedAs])]).toEqual([
      ['i2'],
      [],
      [['f1', 'i2']],
    ])
  })

  test('a question the agent closed, then closed again with a late answer, takes its finding back when recorded again', () => {
    const lapsed = recordClose(CLAUDE_CODE, asked(), { id: 'i2', reason: 'no longer applies' }, 8, NO_PRESSES)
    expect(lapsed.ledger.findings.map(f => f.id)).toEqual(['f1'])
    const putOff = recordClose(CLAUDE_CODE, lapsed.ledger, { id: 'i2', answer: 'Not now' }, 9, NO_PRESSES)
    expect(putOff.ledger.closed.map(c => [c.id, c.outcome])).toEqual([['i2', 'Not now']])
    const again = toolAnswer(
      CLAUDE_CODE,
      putOff.ledger,
      { views: {}, branchRef: null },
      'record',
      { kind: 'question', ask: 'Fix dismissed findings coming back when recorded again?', options: ['Yes', 'Not now'] },
      10,
      { lastActions: {}, turnStartedAt: 7 },
      TOOL_FIELDS,
      null,
    )
    expect([
      again.ledger.items.map(i => i.id),
      again.ledger.findings,
      again.ledger.closedFindings.map(f => [f.id, f.askedAs]),
    ]).toEqual([['i2'], [], [['f1', 'i2']]])
  })

  test('the link survives a save', () => {
    const saved = JSON.parse(JSON.stringify(asked()))
    expect(upgradeLedger(saved).closedFindings[0]?.askedAs).toBe('i2')
  })

  test('a finding saved as "asked as iN" before the link was kept comes back when that question is dismissed', () => {
    const saved = JSON.parse(JSON.stringify(asked()))
    delete saved.closedFindings[0].askedAs
    const dismissed = closeItem(upgradeLedger(saved), 'i2', { how: 'dismissed', outcome: 'dismissed' }, 8)
    expect([dismissed.findings.map(f => [f.id, f.askedAs]), dismissed.closedFindings]).toEqual([
      [['f1', undefined]],
      [],
    ])
    const fixed = JSON.parse(JSON.stringify(saved))
    fixed.closedFindings[0].outcome = 'fixed in the theme'
    expect(upgradeLedger(fixed).closedFindings[0]?.askedAs).toBeUndefined()
  })

  test('Fix on a finding closes the question that asks about it, and Undo while the Fix is held reopens that question', () => {
    const linked = reopenFinding(asked(), 'f1')
    const r = applyPress(linked, undefined, { action: 'address', id: 'f1' }, ctx)
    if ('stale' in r) throw new Error('stale')
    expect([r.ledger.items, r.ledger.closed.map(c => c.id), r.last?.delivery?.state]).toEqual([[], ['i2'], 'held'])
    const undone = applyPress(r.ledger, r.last ?? undefined, { action: 'undo', id: 'f1' }, ctx)
    if ('stale' in undone) throw new Error('stale')
    expect([
      undone.ledger.items.map(i => i.id),
      undone.ledger.closed,
      undone.ledger.findings.map(f => f.id),
      undone.dropLast,
      undone.effects,
    ]).toEqual([['i2'], [], ['f1'], true, []])
  })
})

describe('closedState', () => {
  test('an item ends handled, dismissed, or lapsed when the work overtook it', () => {
    const cases: [Parameters<typeof closedState>[0], string][] = [
      [{ how: 'answered', outcome: 'Postgres' }, 'handled'],
      [{ how: 'done', outcome: 'done' }, 'handled'],
      [{ how: 'claude', outcome: 'closed by Codex: fixed' }, 'handled'],
      [{ how: 'claude', outcome: 'closed by Claude: no longer applies, the spec dropped it' }, 'lapsed'],
      [{ how: 'update', outcome: 'done: removed the XLSX export' }, 'handled'],
      [{ how: 'update', outcome: 'no longer applies: XLSX removed from spec' }, 'lapsed'],
      [{ how: 'expired', outcome: 'expired' }, 'lapsed'],
      [{ how: 'dismissed', outcome: 'dismissed' }, 'dismissed'],
    ]
    expect(cases.map(([d]) => closedState(d))).toEqual(cases.map(([, state]) => state))
  })
})

describe('upgradeLedger', () => {
  test('a task saved closed with a refused Done message opens again, and one whose message was not refused or was never due stays closed', () => {
    const done = (id: string, doneNotification: { id: string; error?: string }) => ({
      id,
      kind: 'task' as const,
      ask: `Task ${id}`,
      how: 'done' as const,
      outcome: 'done',
      at: 5,
      item: {
        id,
        kind: 'task' as const,
        label: null,
        ask: `Task ${id}`,
        options: [],
        rec: null,
        helps: [],
        turn: 1,
        at: 1,
        from: 'record' as const,
      },
      doneNotification,
    })
    const closed = [
      done('i1', { id: 'd1', error: 'queue refused' }),
      done('i2', { id: 'd2' }),
      done('i3', { id: 'c1:blocked', error: 'interrupted' }),
    ]
    const upgraded = upgradeLedger({ ...EMPTY, closed } as never)

    expect([upgraded.items.map(i => i.id), upgraded.closed.map(c => c.id)]).toEqual([['i1'], ['i2', 'i3']])
  })

  test('a ledger saved with a card counts as one update applied, and one saved without counts none', () => {
    const { updates: _updates, ...base } = EMPTY
    expect(upgradeLedger({ ...base, card: { goal: 'g', done: [], now: '', running: [] } } as never).updates).toBe(1)
    expect(upgradeLedger(base as never).updates).toBe(0)
    expect(upgradeLedger({ ...base, updates: 4 } as never).updates).toBe(4)
  })

  test('a ledger saved before PR orders loads with no order, one saved before reasons loads with no reason and no statuses, one saved before dismissals counts each ranked PR it no longer links as dismissed, and a newer order keeps all three', () => {
    const { prOrder: _prOrder, ...old } = EMPTY
    const order = { refs: ['acme/greet#12', 'acme/greet#14'], label: 'Merge order', by: 'Claude', at: 5 }
    const prs = ['acme/greet#12']
    expect(upgradeLedger(old as never).prOrder).toBeNull()
    const upgraded = upgradeLedger({ ...EMPTY, prs, prOrder: order } as never)
    expect(upgraded.prOrder).toEqual({ ...order, why: null, statuses: null, dismissed: ['acme/greet#14'] })
    expect(upgraded.prs).toEqual(prs)
    const newer = {
      ...order,
      why: '#12 is green.',
      statuses: { 'acme/greet#12': { status: 'ready' as const, threads: [], failing: [] } },
      dismissed: [],
    }
    expect(upgradeLedger({ ...EMPTY, prs, prOrder: newer }).prOrder).toEqual(newer)
  })

  test('a saved recommendation keeps the option it names exactly, even one whose words another option shares', () => {
    const item = { id: 'i1', kind: 'question', label: null, ask: 'Which language?', helps: [], turn: 1, at: 5 }
    const saved = {
      ...EMPTY,
      items: [
        { ...item, options: ['C++', 'C#'], rec: 'C#' },
        { ...item, id: 'i2', options: ['↪', '→'], rec: '→' },
        { ...item, id: 'i3', options: ['1', '①'], rec: '①' },
      ],
    }
    expect(upgradeLedger(saved as never).items.map(i => i.rec)).toEqual(['C#', '→', '①'])
  })

  test('a task step saved before the step forms loads in its form, and a one-name path stays a path', () => {
    const settings = 'x-apple.systempreferences:com.apple.preference.security'
    const helps = [
      { kind: 'terminal', command: 'On the build Mac: tool --info', name: null },
      { kind: 'terminal', command: settings, name: 'Settings' },
      { kind: 'run', command: `${settings}?Privacy`, name: null },
      { kind: 'open', path: '/feedback' },
    ]
    const task = { id: 'i1', kind: 'task', label: null, ask: 'Check the build Mac', options: [], rec: null, turn: 1 }
    const upgraded = upgradeLedger({ ...EMPTY, items: [{ ...task, helps, at: 5 }] } as never)
    expect(upgraded.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'tool --info', name: null, computer: 'the build Mac' },
      { kind: 'link', url: settings, name: 'Settings' },
      { kind: 'link', url: `${settings}?Privacy`, name: null },
      { kind: 'open', path: '/feedback' },
    ])
    expect(upgradeLedger(upgraded).items[0]?.helps).toEqual(upgraded.items[0]?.helps)
  })

  test('converts a ledger saved with `decided` and the kinds decide and do', () => {
    const item = { id: 'i1', label: null, ask: 'Push?', options: [], rec: null, helps: [], turn: 1, at: 5 }
    const record = { id: 'i3', ask: 'Login', outcome: 'done', how: 'done', at: 9 }
    const { closed, closedFindings, ...base } = EMPTY
    const saved = {
      ...base,
      items: [
        { ...item, kind: 'decide' },
        { ...item, id: 'i2', kind: 'do' },
      ],
      decided: [
        { ...record, kind: 'do' },
        { ...record, id: 'i4', kind: 'decide' },
        { ...record, id: 'i5' },
      ],
    }
    const upgraded = upgradeLedger(saved as never)

    expect(upgraded.items.map(i => [i.kind, i.from])).toEqual([
      ['question', 'update'],
      ['task', 'update'],
    ])
    expect(upgraded.closed.map(d => [d.id, d.kind])).toEqual([
      ['i3', 'task'],
      ['i4', 'question'],
      ['i5', 'question'],
    ])
    expect('decided' in upgraded).toBe(false)
    expect(upgraded.closedFindings).toEqual([])
  })
})
