import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Ledger } from '../types'
import { closedText } from '../core/domain/inbox-text'
import { EMPTY } from '../core/domain/ledger'
import { addAgentItem, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { outcomeLabel } from '../core/view/rows'
import { REPLY } from './ledger-helpers'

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

describe('expiry of open items', () => {
  test('items the agent recorded stay open past the cap, and the oldest items the inbox model added close instead', () => {
    const first = record({ ...EMPTY, turn: 1 }, 'Move billing to the new Postgres cluster?', 1000)
    const added = applyUpdate({ ...first, turn: 2 }, parsed(REPLY), 1100, 2)
    const full = ASKS.reduce((l, s, n) => record(l, s, 1200 + n), added)
    const recordedIds = full.items.filter(i => i.from === 'record').map(i => i.id)
    expect(recordedIds.length).toBe(ASKS.length + 1)
    expect(full.closed.map(c => [c.id, c.item?.from, c.how])).toEqual([
      ['i2', 'update', 'expired'],
      ['i3', 'update', 'expired'],
      ['i4', 'update', 'expired'],
    ])
    const crowdedOut = firstClosed(full)
    expect(outcomeLabel(crowdedOut)).toBe('Expired: too many open items')
    expect(closedText([crowdedOut])).toBe(
      `Closed since you last read the inbox:\n- "${crowdedOut.ask}" → expired before the user answered: too many items were open. Ask it again if it still matters.`,
    )
  })

  test('an item the inbox model added closes after 12 replies with no answer, and says so', () => {
    const first = applyUpdate({ ...EMPTY, turn: 1 }, parsed(REPLY), 1, 1)
    const later = applyUpdate({ ...first, turn: 14 }, parsed('NONE'), 2, 14)
    const stale = firstClosed(later)
    expect(outcomeLabel(stale)).toBe('Expired: no answer after 12 replies')
    expect(closedText([stale])).toBe(
      `Closed since you last read the inbox:\n- "${stale.ask}" → expired before the user answered: no answer after 12 replies. Ask it again if it still matters.`,
    )
  })
})
