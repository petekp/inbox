import { expect, test } from 'bun:test'

import { ago } from '../../core/domain/text'
import { bannerOf, signInBanner } from '../../core/view/banners'
import { HOOKS_TRUST_TEXT } from '../../core/view/hooks-trust'
import { demoSession } from '../../core/view/demo'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { readSession } from '../../core/remote/herdr-read'
import { DOT } from '../../core/view/rows'
import { buildScopedView } from '../../core/view/scoped-view'
import { sessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { LastAction, Session, Stop } from '../../types'
import type { Block } from '../src/blocks'
import { drawAllScreen } from '../src/draw-all'
import { CommandCopies } from '../src/draw-press-reading'
import { bannerBlocks } from '../src/draw-scoped-tree'
import type { CachedSession } from '../src/herdr-provider'
import { screenOf } from '../src/screen'
import { AGENT, NOW, demoEnvelopeText, lookPresses, uiOn } from './fixtures'

const FOLLOWED = {
  is: 'session',
  terminal: 't1',
  sessionId: 's1',
  machine: null,
  appHome: null,
  agent: 'Claude',
} as const
const OVERLOADED: Stop = {
  kind: 'api-error',
  apiError: { cause: 'overloaded', text: null },
  detail: 'overloaded_error',
  resets: null,
  at: NOW - 3 * 60_000,
}
const USAGE_LIMIT: Stop = {
  kind: 'usage-limit',
  apiError: null,
  detail: 'rate_limit',
  resets: '7:33pm',
  at: NOW - 60_000,
}

type Published = {
  host?: string
  stop?: Stop | null
  remoteActions?: string[]
  resumed?: LastAction
  sent?: Session['sent']
  hooksTrust?: unknown
  isNotTakingPresses?: boolean
}

function readFor(o: Published) {
  const s = demoSession(NOW, AGENT)
  const session = {
    ...s,
    stop: o.stop ?? null,
    lastActions: o.resumed ? { ...s.lastActions, session: o.resumed } : s.lastActions,
    sent: o.sent ?? s.sent,
  }
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW }
  const envelope = herdrEnvelope({ ...source, ...(o.remoteActions && { remoteActions: o.remoteActions }) }, session)
  return readSession(
    JSON.stringify({
      ...envelope,
      ...(o.host !== undefined && { host: o.host }),
      ...(o.hooksTrust !== undefined && { hooksTrust: o.hooksTrust }),
      ...(o.isNotTakingPresses && { isNotTakingPresses: true }),
    }),
  )
}

function screenFor(
  o: Published,
  tab: ShownTab = 'needsYou',
  pressNote: { text: string; isError: boolean } | null = null,
  copies = new CommandCopies(),
) {
  const read = readFor(o)
  const presses = lookPresses(read)
  const screen = screenOf(FOLLOWED, read, uiOn(tab), { ...presses, queue: { ...presses.queue, copies }, pressNote })
  if (screen.is !== 'inbox') throw new Error('the published session did not draw an inbox')
  return screen
}

const stopOf = (blocks: Block[]) => {
  const first = blocks[0]
  return first?.kind === 'banner' && first.id === 'session' ? first : null
}

test('a stop Resume continues past draws at the top of Asks with how long ago it stopped and Resume, which reads Resuming… once sent', () => {
  const stop = stopOf(screenFor({ stop: OVERLOADED, remoteActions: ['resume'] }).blocks)
  expect(stop?.banner).toMatchObject({
    kind: 'stopped',
    tone: 'error',
    lead: 'Stopped',
    body: 'The API is overloaded.',
  })
  expect(stop?.after).toBe(`${DOT}${ago(3 * 60_000)}`)
  expect(stop?.buttons.map(b => [b.label, b.isOut])).toEqual([['Resume', false]])
  expect(stop?.buttons[0]?.does).toEqual({
    is: 'press',
    press: { action: 'resume', id: 'session' },
    effects: [],
    kind: 'handoff',
  })

  const resumed: LastAction = {
    kind: 'handoff',
    action: 'resume',
    text: 'Resume',
    at: NOW - 1000,
    turnsStarted: demoSession(NOW, AGENT).presence.turnsStarted,
    delivery: { state: 'queued', message: 'Continue' },
  }
  const sent = stopOf(screenFor({ stop: OVERLOADED, remoteActions: ['resume'], resumed }).blocks)
  expect(sent?.buttons.map(b => [b.label, b.isOut])).toEqual([['Resuming…', true]])

  const failed = { ...resumed, delivery: { state: 'failed' as const, reason: 'Claude Code is not running' } }
  const refused = stopOf(screenFor({ stop: OVERLOADED, remoteActions: ['resume'], resumed: failed }).blocks)
  expect([refused?.buttons.map(b => b.label), refused?.feedback]).toEqual([
    ['Resume'],
    { text: 'Not sent: Claude Code is not running', tone: 'error' },
  ])

  const sending = { ...resumed, delivery: { state: 'unconfirmed' as const, message: 'Continue', id: 'd1' } }
  const attempt = (phase: 'attempting' | 'uncertain') => ({
    text: 'Continue',
    press: null,
    at: NOW - 1000,
    row: 'session',
    queuedId: null,
    pressedAt: NOW - 1000,
    deliveryId: 'd1',
    phase,
  })
  const stopWhile = (phase: 'attempting' | 'uncertain') =>
    stopOf(screenFor({ stop: OVERLOADED, remoteActions: ['resume'], resumed: sending, sent: [attempt(phase)] }).blocks)
  const onItsWay = stopWhile('attempting')
  expect([onItsWay?.buttons.map(b => [b.label, b.isOut]), onItsWay?.feedback]).toEqual([[['Resuming…', true]], null])
  const unconfirmed = stopWhile('uncertain')
  expect([unconfirmed?.buttons.map(b => [b.label, b.isOut]), unconfirmed?.feedback?.tone]).toEqual([
    [['Resume', false]],
    'muted',
  ])
})

test('a stop with no Resume, because Resume cannot continue past it or the host takes none from the look, gives the fix in its text', () => {
  const limited = stopOf(screenFor({ stop: USAGE_LIMIT, remoteActions: ['resume'] }).blocks)
  expect([limited?.banner.body, limited?.buttons]).toEqual(['Usage limit reached. Resume after 7:33pm.', []])

  const older = stopOf(screenFor({ stop: OVERLOADED }).blocks)
  expect([older?.banner.body, older?.buttons]).toEqual(['The API is overloaded. Send a message to resume.', []])
})

test('only Asks draws the stop, and a session that has not stopped draws none', () => {
  expect(stopOf(screenFor({ stop: OVERLOADED, remoteActions: ['resume'] }, 'findings').blocks)).toBeNull()
  expect(stopOf(screenFor({ remoteActions: ['resume'] }).blocks)).toBeNull()
})

test('while Codex does not run the inbox hooks every tab shows the Codex tab banner first, and a press note follows in its own tone', () => {
  const hooks = bannerOf('hooks-trust', HOOKS_TRUST_TEXT.modified)
  for (const tab of ['overview', 'needsYou', 'findings', 'prs'] as const)
    expect(screenFor({ hooksTrust: 'modified' }, tab).banners).toEqual([hooks])

  const note = { text: 'Not sent: the session ended', isError: true }
  expect(screenFor({ hooksTrust: 'modified' }, 'needsYou', note).banners).toEqual([
    hooks,
    bannerOf('press-failed', note.text),
  ])
  expect(screenFor({}, 'needsYou', { text: 'That item changed.', isError: false }).banners).toEqual([
    bannerOf('press-note', 'That item changed.'),
  ])
  expect(screenFor({ hooksTrust: 'stale' }).banners).toEqual([])
})

test("a sign-in stop from a host the look does not know names that host's agent in its step", () => {
  const signedOut: Stop = { kind: 'sign-in', apiError: null, detail: 'authentication_failed', resets: null, at: NOW }
  const known = screenFor({ stop: signedOut })
  const newer = screenFor({ stop: signedOut, host: 'a-newer-host' })
  expect(known.banners.map(b => b.body)).toEqual(['Run /login, then send a message.'])
  expect(newer.banners.map(b => b.body)).toEqual([`Sign in to ${AGENT}, then send a message.`])
  expect(signInBanner(signedOut, { agent: '\x1b[31mNewAgent\x1b[0m' })?.body).toBe(
    'Sign in to NewAgent, then send a message.',
  )
  expect(signInBanner(signedOut, { agent: '\x1b[31m' })?.body).toBe('Sign in, then send a message.')
})

const pressesBannerOf = (blocks: Block[]) => {
  const first = blocks[0]
  return first?.kind === 'banner' && first.id === 'presses' ? first : null
}

test('while the host is not reading presses, every tab opens with a banner that says how to fix it, with Copy command and Go to session', () => {
  for (const tab of ['overview', 'needsYou', 'findings', 'prs'] as const) {
    const banner = pressesBannerOf(screenFor({ isNotTakingPresses: true }, tab).blocks)
    expect(banner?.banner).toEqual({
      kind: 'not-taking-presses',
      tone: 'warning',
      lead: "Claude isn't picking up what you press here.",
      body: 'Quit Claude in the session, then run claude --resume s1 to fix it.',
    })
    expect(banner?.buttons.map(b => [b.label, b.does])).toEqual([
      ['Copy command', { is: 'copy', id: 's1', text: 'claude --resume s1', name: 'the command' }],
      ['Go to session', { is: 'focusTerminal' }],
    ])
  }
  const omp = pressesBannerOf(screenFor({ isNotTakingPresses: true, host: 'omp' }).blocks)
  expect([omp?.banner.body, omp?.buttons.map(b => b.label)]).toEqual([
    'Type /restart in the session to fix it.',
    ['Go to session'],
  ])
  expect(pressesBannerOf(screenFor({}).blocks)).toBeNull()
})

test('Copy command puts the command on the clipboard and its banner says so, or in red why not, until a read says the host takes presses again', () => {
  const copies = new CommandCopies()
  const notTaking = () => pressesBannerOf(screenFor({ isNotTakingPresses: true }, 'needsYou', null, copies).blocks)
  const copy = notTaking()?.buttons[0]?.does
  if (copy?.is !== 'copy') throw new Error('the banner has no Copy command')
  const copied: string[] = []
  copies.copy(copy, { write_to_clipboard: text => void copied.push(text), notify: () => undefined })
  expect(copied).toEqual(['claude --resume s1'])
  expect(notTaking()?.feedback).toEqual({ text: '✓ Copied the command', tone: 'done' })

  const refusing = {
    write_to_clipboard: () => {
      throw new Error('no clipboard')
    },
    notify: () => undefined,
  }
  copies.copy(copy, refusing)
  expect(notTaking()?.feedback).toEqual({ text: 'Could not copy the command: no clipboard', tone: 'error' })

  expect(pressesBannerOf(screenFor({}, 'needsYou', null, copies).blocks)).toBeNull()
  expect(notTaking()?.feedback).toEqual({ text: 'Could not copy the command: no clipboard', tone: 'error' })
  copies.took(readFor({}))
  expect(notTaking()?.feedback).toBeNull()
})

test('the look forgets its Copy command result when a read of the session says the host takes presses again', async () => {
  const { openPanel } = await import('./gpui-stand-in')
  const { panel, cx } = await openPanel()
  const copy = { is: 'copy', id: 's1', text: 'claude --resume s1', name: 'the command' } as const
  panel.queue.copies.copy(copy, { write_to_clipboard: () => undefined, notify: () => undefined })
  const notTaking = readSession(demoEnvelopeText({ isNotTakingPresses: true }))
  await panel.took({ read: notTaking, unreachable: null }, cx as never)
  expect(panel.queue.copies.of('s1')?.state).toBe('done')
  await panel.took({ read: readSession(demoEnvelopeText()), unreachable: null }, cx as never)
  expect(panel.queue.copies.of('s1')).toBeNull()
})

const MIN = 60_000

function groupPageAt(now: number, change: Partial<Session>) {
  const s = demoSession(NOW, AGENT)
  const { overview } = s.ledger
  if (!overview) throw new Error('the demo has no Status')
  const quiet = { ...overview, changedAt: NOW - 12 * MIN, quietCalls: 5 }
  const session = { ...s, ledger: { ...s.ledger, overview: quiet }, ...change }
  const root = { view: sessionView(session, now, 0, NO_HOLDS), readable: null } as unknown as CachedSession
  const view = buildScopedView({ summaries: [], scope: { kind: 'fleet', rootKey: 'root' }, degradedSources: [] })

  return bannerBlocks(
    drawAllScreen({ view, selectedKey: null, expandedFolds: new Set(), now, lookup: () => root }).banners,
  )
}

test('the time in the stale Status banner on Group changes in place, and a new cause fades in', async () => {
  const { framesOf } = await import('./frames')
  const stale = groupPageAt(NOW, {})
  const later = groupPageAt(NOW + MIN, {})
  const failed = groupPageAt(NOW + MIN, { overviewFailure: { at: NOW } as Session['overviewFailure'] })
  const shownAfter = (next: Block[]) =>
    framesOf(
      [
        [0, stale],
        [400, next],
      ],
      1800,
    ).shown.filter(s => s.at >= 400)

  const minute = shownAfter(later)
  expect(minute.every(s => s.opacity === 1)).toBe(true)
  expect(minute.at(0)?.text).toBe('Not updated in 13m')
  const cause = shownAfter(failed)
  expect(cause.some(s => s.opacity < 1)).toBe(true)
  expect(cause.at(-1)?.text).not.toContain('Not updated in')
})
