import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Ledger, Session } from '../types'
import { closedText } from '../core/domain/inbox-text'
import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { withPersonTurn } from '../core/domain/ledger-expiry'
import { addAgentItem, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { notePrompt } from '../core/runtime/session-turns'
import { outcomeLabel } from '../core/view/rows'
import { emptySession } from '../core/view/session-files'
import { REPLY } from './ledger-helpers'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recordItem } from '../core/runtime/record-tool'

const ASKS = [
  'Rename the search index to catalog?',
  'Drop Node 18 from the CI matrix?',
  'Ship the uploads fix behind a flag?',
  'Retry webhooks with exponential backoff?',
  'Export invoices as CSV or PDF?',
  'Store avatars in S3 or on disk?',
  'Charge payments in cents or dollars?',
  'Send metrics to Datadog or Grafana?',
  'Regenerate sitemaps nightly or hourly?',
  'Crop thumbnails square or keep the aspect ratio?',
  'Let coupons stack with sales?',
  'Sync calendars over CalDAV?',
  'Email receipts right away or batch them?',
  'Shuffle playlists by default?',
  'Burn captions into the video?',
  'Sort bookmarks by date or title?',
  'Show forecasts in Celsius?',
  'Publish the glossary on the docs site?',
  'Track shipments through FedEx?',
  'Expire vouchers after a year?',
  'Merge the tokenizer branch today?',
]

function parsed(reply: string) {
  const update = parseReply(reply)
  if (!update) throw new Error(`parseReply read no update from ${reply}`)

  return update
}

function firstClosed(ledger: Ledger) {
  const closed = ledger.closed[0]
  if (!closed) throw new Error('the ledger closed no item')

  return closed
}

function record(ledger: Ledger, ask: string, now: number): Ledger {
  return addAgentItem(ledger, { kind: 'question', ask, options: ['Yes', 'No'], rec: null, helps: [] }, now).ledger
}

function recordedAll(asks: string[]): Ledger {
  return asks.reduce((l, ask, n) => record(l, ask, 1000 + n), { ...EMPTY, turn: 1 })
}

const newLines = (asks: string[]) => asks.map(ask => `NEW: decide | - | ${ask} | Yes / No | -`).join('\n')

describe('expiry of open items', () => {
  test('a question the inbox model adds stays open beside 20 questions the agent recorded', () => {
    const recorded = recordedAll(ASKS.slice(0, 20))
    const asked = applyUpdate({ ...recorded, turn: 2 }, parsed(newLines(['Deploy the docs site on Friday?'])), 2000, 2)
    expect(asked.items.map(i => i.ask)).toContain('Deploy the docs site on Friday?')
    expect(asked.items.length).toBe(21)
    expect(asked.closed).toEqual([])
  })

  test('questions the agent recorded never expire, and past 20 the record answer asks it to close what is settled', () => {
    const recorded = recordedAll(ASKS.slice(0, 20))
    const answer = recordItem(
      CLAUDE_CODE,
      recorded,
      { kind: 'question', ask: ASKS[20], options: ['Yes', 'No'] },
      2000,
      TOOL_FIELDS,
    )
    expect(answer.ledger.items.length).toBe(21)
    expect(answer.ledger.closed).toEqual([])
    expect(answer.result).toContain(
      'You have 21 recorded questions and tasks open. Close each one the work has settled, with a reason.',
    )
    const later = applyUpdate({ ...answer.ledger, turn: 30 }, parsed('NONE'), 3000, 30)
    expect(later.items.length).toBe(21)
  })

  test('past 20 items the inbox model added, the oldest closes and says why', () => {
    const recorded = record({ ...EMPTY, turn: 1 }, 'Move billing to the new Postgres cluster?', 1000)
    const added = applyUpdate({ ...recorded, turn: 2 }, parsed(newLines(ASKS)), 2000, 2)
    const personTurns = Array.from({ length: 7 }, (_, n) => n + 3)
    const full = applyUpdate({ ...added, turn: 9, personTurns }, parsed('NONE'), 3000, 9)
    expect(full.items.filter(i => i.from === 'record').length).toBe(1)
    expect(full.items.filter(i => i.from !== 'record').length).toBe(20)
    const crowdedOut = firstClosed(full)
    expect([full.closed.length, crowdedOut.ask]).toEqual([1, ASKS[0]])
    expect(outcomeLabel(crowdedOut)).toBe('Expired: too many open items')
    expect(closedText([crowdedOut])).toBe(
      `Closed since you last read the inbox:\n- "${crowdedOut.ask}" → expired before the user answered: too many items were open. Ask it again if it still matters.`,
    )
  })

  test('30 items added in turns the person did not start stay open until 7 of the person’s turns have passed them, then the oldest close down to 20', () => {
    const asks = [
      ...ASKS,
      'Paint the office walls green?',
      'Order lunch from the Thai place?',
      'Translate the manual into French?',
      'Lock doors at sunset?',
      'Rotate the logs weekly?',
      'Water the plants on Mondays?',
      'Tune the piano before the concert?',
      'Archive old newsletters?',
      'Name the robot Biscuit?',
    ]
    const next = (l: Ledger, reply: string) => applyUpdate({ ...l, turn: l.turn + 1 }, parsed(reply), 1, l.turn + 1)
    const personNext = (l: Ledger, reply = 'NONE') => {
      const started = withPersonTurn({ ...l, turn: l.turn + 1 })
      return applyUpdate(started, parsed(reply), 2, started.turn)
    }
    const overnight = asks.reduce<Ledger>((l, ask) => next(l, newLines([ask])), { ...EMPTY, turn: 1 })
    expect(overnight.items.map(i => i.ask)).toEqual(asks)

    const passed = Array.from({ length: 6 }).reduce<Ledger>(l => personNext(l), overnight)
    expect([passed.items.length, passed.closed.length]).toEqual([30, 0])
    const later = personNext(passed, newLines(['Deploy the docs site on Friday?']))
    expect(later.items.map(i => i.ask)).toEqual([...asks.slice(11), 'Deploy the docs site on Friday?'])
    expect(later.closed.map(c => c.ask)).toEqual(asks.slice(0, 11))
  })

  test('an item the inbox model added closes after 12 replies with no answer, and says so', () => {
    const first = applyUpdate({ ...EMPTY, turn: 1 }, parsed(REPLY), 1, 1)
    const personTurns = Array.from({ length: 13 }, (_, n) => n + 2)
    const later = applyUpdate({ ...first, turn: 14, personTurns }, parsed('NONE'), 2, 14)
    const stale = firstClosed(later)
    expect(outcomeLabel(stale)).toBe('Expired: no answer after 12 replies')
    expect(closedText([stale])).toBe(
      `Closed since you last read the inbox:\n- "${stale.ask}" → expired before the user answered: no answer after 12 replies. Ask it again if it still matters.`,
    )
  })

  test('an item the inbox model added stays open through turns the person did not start, then closes after 13 they did', () => {
    const prompted = (s: Session, text: string, isFromPerson = true) =>
      notePrompt(CLAUDE_CODE, s, text, false, null, isFromPerson).state
    const times = (count: number, s: Session, next: (s: Session) => Session) =>
      Array.from({ length: count }).reduce<Session>(next, s)
    const openIn = ({ ledger }: Session) => applyUpdate(ledger, parsed('NONE'), 2, ledger.turn).items.length
    const press = { id: 'i9', action: 'answer' as const }
    const sent = { text: 'Yes', press, at: 1, row: null, queuedId: null, pressedAt: 1, deliveryId: null }

    const start = prompted(emptySession(), 'Add a greeting CLI')
    const asked = { ...start, ledger: applyUpdate(start.ledger, parsed(newLines(['Ship on Friday?'])), 1, 1) }
    const fromAgents = times(13, asked, s => prompted(s, '<hc from="t9">CI is green</hc>'))
    const unattended = times(13, fromAgents, s => prompted(s, 'Check the build', false))
    expect([unattended.ledger.turn, openIn(unattended)]).toEqual([27, 1])

    const answered = times(12, unattended, s => prompted(s, 'Go on'))
    expect(openIn(answered)).toBe(1)
    const pressed = prompted({ ...answered, sent: [sent] }, 'Yes', false)
    expect(openIn(pressed)).toBe(0)
    const ahead = times(3, pressed, s => prompted(s, 'Go on'))
    expect(applyUpdate(ahead.ledger, parsed('NONE'), 2, pressed.ledger.turn).items.length).toBe(0)
  })

  test('a message counts as the person’s turn unless all it holds is messages from other agents and hc’s notices', () => {
    const pasted = (text: string) => `<pasted_content id="a1">\n${text}\n</pasted_content id="a1">`
    const fromAgent = '<hc from="t9">CI is green</hc>'
    const notice = '<hc>t9 ended</hc>'
    const isCounted = (text: string) =>
      notePrompt(CLAUDE_CODE, emptySession(), text, false, null).state.ledger.personTurns.length === 1
    expect(
      [
        pasted(fromAgent),
        notice,
        pasted(notice),
        `${notice}\n\nStart it again`,
        pasted(`${fromAgent}\n<hc from="t8">Merged</hc>`),
        `${pasted(fromAgent)}\n\nDo what it says`,
        pasted(`Read this:\n${fromAgent}`),
        pasted('The build log'),
        '<hc> notices still count, fix it',
        '<hcp>Plan the release</hcp></hc>',
      ].map(isCounted),
    ).toEqual([false, false, false, true, false, true, true, true, true, true])
  })

  test('an item in a ledger saved without the turns the person started waits for 13 new ones', () => {
    const { personTurns: _, ...saved } = applyUpdate({ ...EMPTY, turn: 1 }, parsed(REPLY), 1, 1)
    const loaded = upgradeLedger({ ...saved, turn: 40 } as Ledger)
    expect(applyUpdate(loaded, parsed('NONE'), 2, 40).items.length).toBe(3)
    const later = Array.from({ length: 13 }).reduce<Ledger>(l => withPersonTurn({ ...l, turn: l.turn + 1 }), loaded)
    expect(applyUpdate(later, parsed('NONE'), 3, later.turn).items.length).toBe(0)
  })

  test('findings the agent recorded never close to make room, and past 30 the record answer asks it to close what is settled', () => {
    const full = Array.from({ length: 30 }, (_, n) => n).reduce(
      (l, n) =>
        recordItem(
          CLAUDE_CODE,
          l,
          { kind: 'finding', title: `${ASKS[n % ASKS.length]} (${n})`, detail: 'd', finding_kind: 'issue' },
          1000 + n,
          TOOL_FIELDS,
        ).ledger,
      EMPTY,
    )
    expect(full.findings.length).toBe(30)
    const answer = recordItem(
      CLAUDE_CODE,
      full,
      { kind: 'finding', title: 'Log rotation never deletes old files', detail: 'd', finding_kind: 'issue' },
      2000,
      TOOL_FIELDS,
    )
    expect([answer.ledger.findings.length, answer.ledger.closedFindings.length]).toEqual([31, 0])
    expect(answer.result).toContain(
      'You have 31 findings open. Close each one that is fixed or no longer matters, with a reason.',
    )
  })
})
