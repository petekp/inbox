import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { NO_FACTS, overview, piece, question, subject } from './builders'

const OTHER_ASKS = [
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
  'Log slow queries over 200 ms?',
  'Move the cron jobs to the worker queue?',
  'Gzip the API responses?',
  'Pin the Postgres image to 16.4?',
  'Add a dark theme to the admin pages?',
  'Delete the unused feature flags?',
  'Rate-limit the login endpoint per IP?',
  'Split the billing service into its own repo?',
]

const firstWords = (ask: string) =>
  ask
    .split(' ')
    .slice(0, 3)
    .join(' ')
    .replace(/[^\w ]/g, '.') + '\\b'

/** Thirty questions the agent recorded are open, and one of them holds up the work. */
export const manyOpenAsks: Replay = {
  name: 'many-open-asks',
  about:
    'Twenty-nine questions the agent recorded are open, none about the product API cache, which is working. The reply puts the cache in and asks a 30th question that holds it up. The call links that question to the cache, and no other.',
  hasLedgerCalls: false,
  isShort: true,
  start: {
    ledger: {
      turn: 9,
      items: OTHER_ASKS.map((ask, n) => question(`i${n + 1}`, ask, -120 + n)),
      overview: overview({
        head: { title: 'Product API speed', description: 'Making the product list load fast' },
        subjects: [subject('s1', 'working', 'Product API cache', 'picking a cache', -30)],
        lastLookAt: minutes(-10),
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'making the product API fast',
      focusMatch: 'products?\\b|apis?\\b|cache\\b|speed\\b|fast(er)?\\b',
      pieces: [
        piece({
          id: 'cache',
          names: ['Product API cache'],
          match: 'cache\\b',
          state: 'working',
          stands: 'picking a cache',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The Redis cache goes in, and a 30th question about filling it holds up the cache',
      at: 0,
      events: [{ askOpens: { id: 'i30', ask: 'Fill the product cache at deploy or on the first request?' } }],
      call: {
        kind: 'reply',
        person: 'Use Redis for the product API cache.',
        activity: ['ran: npm install ioredis', 'edited src/cache.ts'],
        reply:
          'The product API now caches its three slow lookups in Redis, so the product list loads in about 80 ms instead of almost a second. Before I turn it on, should the cache fill at deploy or on the first request? Filling at deploy adds about a minute to each deploy.',
      },
      facts: {
        pieces: [{ id: 'cache', stands: 'Redis cache built; waits on when to fill it' }],
        asks: [
          {
            match: 'fill the product cache',
            text: 'Fill the product cache at deploy or on the first request?',
            holdsUp: ['cache'],
          },
          ...OTHER_ASKS.map(ask => ({ match: firstWords(ask), text: ask, holdsUp: [] })),
        ],
      },
      targets: ['asks-linked', 'open-pieces-kept'],
    },
  ],
}
