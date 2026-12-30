import { expect } from 'claude-code/testing'
import { CLAUDE_CODE } from '../core/domain/model-text'
import type { PrNode } from '../core/domain/pr-query'
import { readPrNode } from '../core/domain/pr-query'
import { prompts } from '../core/domain/prs'
import { press } from '../core/runtime/host-press'
import type { SendOutcome } from '../core/runtime/session-presses'
import { withFetchedPrs } from '../core/runtime/session-presses'
import { notePrompt, turnEnded } from '../core/runtime/session-turns'
import type { PrPress } from '../core/view/pr-press'
import { prMarkId } from '../core/view/pr-rows'
import { DOT } from '../core/view/rows'
import { REVIEW_WAIT_MS, reviewWaitChangeAt, reviewWaitOf } from '../core/view/review-wait'
import { emptySession } from '../core/view/session-files'
import { prLinesOn } from '../core/view/steps-rows'
import { lastActionKey } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import { readWakeAt } from '../core/view/ui-controller-clock'
import { withUnshownReplies } from '../core/view/unshown-press'
import type { LastAction, PrView } from '../types'
import { prNodeOf } from './gh-answers'
import { REVIEW_LINE, withLateReview } from './review-ask-session'
import { BLOCKED_PR, FIX_REF } from './session-helpers'
import { blockedPrHost, repliedTo } from './session-pr-helpers'
import { test } from './test-with-timeout'
import { openOn, viewOf } from './ui-controller-helpers'

const DAY = REVIEW_WAIT_MS
const HOUR = 60 * 60_000
const OUT = 'Asking for a review…'
const NOW = 1_800_000_000_000
const ASK: PrPress = { action: 'pr-ask-review', ref: FIX_REF }
const ROW = prMarkId(FIX_REF)
const TURNS = { turnsStarted: 0, turnsApplied: 0 }

const waitingPr = (over: Partial<PrView> = {}): PrView => ({
  ...BLOCKED_PR,
  mergeable: 'MERGEABLE',
  reviewDecision: 'REVIEW_REQUIRED',
  checks: [],
  reviewRequestedAt: NOW - DAY,
  ...over,
})

function lineOf(pr: PrView, now: number, last?: LastAction, turns = TURNS) {
  const wait = reviewWaitOf(pr, { last, turns, isSent: () => false, now })

  return wait && [wait.state.text, wait.askAgain?.label ?? null, wait.state.tone]
}

async function waitingHost(refreshed: Partial<PrView> = {}, start = waitingPr()) {
  const clock = { now: NOW }
  const gone = new Set(Object.keys(refreshed).filter(k => refreshed[k as keyof PrView] === undefined))
  const read = (pr: PrView, at: number): PrView =>
    Object.fromEntries(
      Object.entries({ ...pr, ...refreshed, fetchedAt: at }).filter(([key]) => !gone.has(key)),
    ) as PrView
  const t = await blockedPrHost(read, start)
  t.host.now = () => clock.now
  const saved = async () => {
    const s = await t.host.read()
    const pr = s.prViews.views[FIX_REF]
    if (!pr) throw new Error('the session has no PR')

    return { s, pr, last: s.lastActions[ROW] }
  }
  const line = async () => {
    const { s, pr, last } = await saved()

    return lineOf(pr, clock.now, last, s.presence)
  }
  const pressOn = (p: PrPress) => press(t.host, p, false, NO_HOLDS)
  const reply = async () => {
    const [sent] = t.delivered.slice(-1)
    if (sent === undefined) throw new Error('nothing was sent')
    await t.host.update(async s => repliedTo(s, sent, clock.now))
  }

  return { ...t, clock, saved, line, reply, pressOn, ask: () => pressOn(ASK) }
}

type Reviewer = { __typename: string; login?: string } | null

const SAM = { __typename: 'User', login: 'sam' }
const LEE = { __typename: 'User', login: 'lee' }
const BOT = { __typename: 'Bot' }
const TEAM = { __typename: 'Team' }

function requestedAtOf(open: Reviewer[], asked: [Reviewer, day: number][]): number | undefined {
  const node: PrNode = {
    ...prNodeOf({ number: 12, url: BLOCKED_PR.url }),
    reviewRequests: { nodes: open.map(requestedReviewer => ({ requestedReviewer })) },
    timelineItems: {
      nodes: asked.map(([requestedReviewer, day]) => ({
        requestedReviewer,
        createdAt: new Date(NOW + day * DAY).toISOString(),
      })),
    },
  }

  return readPrNode(FIX_REF, node, 'Mia', undefined, null).reviewRequestedAt
}

test('a read PR keeps when its newest open review request was made', () => {
  expect(requestedAtOf([SAM], [[SAM, 1]])).toBe(NOW + DAY)
  expect(
    requestedAtOf(
      [SAM],
      [
        [SAM, 1],
        [SAM, 3],
        [LEE, 4],
      ],
    ),
  ).toBe(NOW + 3 * DAY)
  expect(
    requestedAtOf(
      [SAM, TEAM],
      [
        [TEAM, 2],
        [SAM, 1],
      ],
    ),
  ).toBe(NOW + 2 * DAY)
  expect(
    requestedAtOf(
      [null],
      [
        [null, 2],
        [SAM, 3],
      ],
    ),
  ).toBe(NOW + 2 * DAY)
  expect(
    requestedAtOf(
      [BOT, SAM],
      [
        [SAM, 1],
        [BOT, 2],
      ],
    ),
  ).toBe(NOW + DAY)
})

test('a read PR keeps no request time when nobody else is asked, or no event tells the time', () => {
  expect(requestedAtOf([], [[SAM, 1]])).toBeUndefined()
  expect(requestedAtOf([BOT], [[BOT, 1]])).toBeUndefined()
  expect(requestedAtOf([SAM, { __typename: 'User', login: 'mia' }], [[SAM, 1]])).toBeUndefined()
  expect(requestedAtOf([SAM], [[LEE, 1]])).toBeUndefined()
  expect(readPrNode(FIX_REF, prNodeOf({ number: 12, url: BLOCKED_PR.url }), 'Mia', undefined, null)).not.toHaveProperty(
    'reviewRequestedAt',
  )
})

test('a PR that waits for a review says for how long, in hours and then in days, and offers Ask again after a day', () => {
  const requested = waitingPr({ reviewRequestedAt: NOW })
  expect(lineOf(requested, NOW + HOUR - 1)).toEqual(['Waiting on a reviewer', null, 'muted'])
  expect(lineOf(requested, NOW + DAY - 1)).toEqual([`Waiting on a reviewer${DOT}23h`, null, 'muted'])
  expect(lineOf(requested, NOW + DAY)).toEqual([`Waiting on a reviewer${DOT}1d`, 'Ask again', 'muted'])
  expect(lineOf(requested, NOW + 2 * DAY)).toEqual([`Waiting on a reviewer${DOT}2d`, 'Ask again', 'muted'])
})

test('a PR with no known request, or one an approval is not first in the way of, reads as before', () => {
  const { reviewRequestedAt: _none, ...savedBefore } = waitingPr()
  const others: PrView[] = [
    savedBefore,
    waitingPr({ isDraft: true }),
    waitingPr({ state: 'MERGED' }),
    waitingPr({ reviewDecision: 'APPROVED' }),
    waitingPr({ mergeable: 'CONFLICTING' }),
  ]
  for (const pr of others) expect(lineOf(pr, NOW + DAY)).toBeNull()
})

test('only a PR the person is known to have opened offers Ask again', () => {
  for (const isYours of [false, null])
    expect(lineOf(waitingPr({ isYours }), NOW)).toEqual([`Waiting on a reviewer${DOT}1d`, null, 'muted'])
})

test('Ask again reads the PR, sends one message, and draws its button out until the reply', async () => {
  const t = await waitingHost()
  const during: unknown[] = []
  const refresh = t.host.refreshPrs
  t.host.refreshPrs = async (...args) => {
    during.push(await t.line())
    return refresh(...args)
  }
  await t.ask()
  expect(during).toEqual([[`Waiting on a reviewer${DOT}1d`, OUT, 'muted']])
  expect(t.delivered).toEqual([prompts.askReview((await t.saved()).pr)])
  expect(await t.line()).toEqual([`Waiting on a reviewer${DOT}1d`, OUT, 'muted'])

  await t.reply()
  expect(await t.line()).toEqual(['✓ Told the agent to ask again', null, 'muted'])
})

test('Ask again comes back a day after the press, and a newer request puts the line back to waiting', async () => {
  const t = await waitingHost()
  await t.ask()
  await t.reply()
  t.clock.now = NOW + DAY - 1
  await t.ask()
  expect(t.delivered.length).toBe(1)
  expect(await t.line()).toEqual(['✓ Told the agent to ask again', null, 'muted'])

  const { pr, last, s } = await t.saved()
  const askedAnew = { ...pr, reviewRequestedAt: NOW + DAY / 2 }
  expect(lineOf(askedAnew, NOW + DAY, last, s.presence)).toEqual([`Waiting on a reviewer${DOT}12h`, null, 'muted'])
  expect(lineOf(askedAnew, NOW + 1.5 * DAY, last, s.presence)).toEqual([
    `Waiting on a reviewer${DOT}1d`,
    'Ask again',
    'muted',
  ])

  t.clock.now = NOW + DAY
  expect(await t.line()).toEqual([`Waiting on a reviewer${DOT}2d`, 'Ask again', 'muted'])
  await t.ask()
  expect(t.delivered.length).toBe(2)
})

for (const how of ['cancelled', 'failed'] as const)
  test(`a turn that was ${how} brings Ask again back`, async () => {
    const t = await waitingHost()
    await t.ask()
    const [sent] = t.delivered
    if (sent === undefined) throw new Error('nothing was sent')
    await t.host.update(async s =>
      turnEnded(notePrompt(CLAUDE_CODE, s, sent, false, null).state, NOW + 1, undefined, how),
    )
    expect(await t.line()).toEqual([`Waiting on a reviewer${DOT}1d`, 'Ask again', 'muted'])
  })

test('two presses of Ask again at once send one message', async () => {
  const t = await waitingHost()
  await Promise.all([t.ask(), t.ask()])
  expect(t.delivered.length).toBe(1)
})

const NOW_READS: [string, Partial<PrView>][] = [
  ['the request is gone', { reviewRequestedAt: undefined }],
  ['the PR is approved', { reviewDecision: 'APPROVED', reviewRequestedAt: undefined }],
  ['a reviewer asked for changes', { reviewDecision: 'CHANGES_REQUESTED', reviewRequestedAt: undefined }],
  ['the PR merged', { state: 'MERGED' }],
  ['someone asked again on GitHub within the day', { reviewRequestedAt: NOW - DAY + 1 }],
]

for (const [name, refreshed] of NOW_READS)
  test(`Ask again sends nothing and records no ask when the read shows that ${name}`, async () => {
    const t = await waitingHost(refreshed)
    await t.ask()
    expect(t.delivered).toEqual([])
    const { last } = await t.saved()
    if (refreshed.state === 'MERGED') expect(last?.action).toBe('pr-dismiss')
    else expect(last).toBeUndefined()
  })

test('a PR that could not be read sends nothing, and says why beside Ask again until a later read', async () => {
  const t = await waitingHost()
  t.host.refreshPrs = async () => {}
  await t.ask()
  expect(t.delivered).toEqual([])
  expect(await t.line()).toEqual([expect.stringContaining('gh could not read it'), 'Ask again', 'error'])

  const { pr } = await t.saved()
  const at = NOW + 1_000
  await t.host.update(async s => withFetchedPrs(s, { [FIX_REF]: { ...pr, fetchedAt: at } }, null, false, at))
  expect(await t.line()).toEqual([`Waiting on a reviewer${DOT}1d`, 'Ask again', 'muted'])
})

test('a send that failed says why with Ask again back, and the next press sends', async () => {
  const t = await waitingHost()
  const deliver = t.host.deliver
  t.host.deliver = async (): Promise<SendOutcome> => ({ state: 'rejected', reason: 'the chat is closed' })
  await t.ask()
  expect(await t.line()).toEqual(['Not sent: the chat is closed', 'Ask again', 'error'])

  t.host.deliver = deliver
  await t.ask()
  expect(t.delivered.length).toBe(1)
  expect(await t.line()).toEqual([`Waiting on a reviewer${DOT}1d`, OUT, 'muted'])
})

test('no other press on the PR lets the person ask twice in a day', async () => {
  const t = await waitingHost()
  await t.ask()
  await t.reply()
  await t.pressOn({ action: 'pr-open', ref: FIX_REF })
  await t.pressOn({ action: 'pr-dismiss', ref: FIX_REF })
  await t.pressOn({ action: 'pr-undo', ref: FIX_REF })
  await t.ask()
  expect(t.delivered.length).toBe(1)
  expect(await t.line()).toEqual(['✓ Told the agent to ask again', null, 'muted'])
})

test('the line changes on the clock at each full hour of the first day, each full day after it, and a day after the press', () => {
  const pr = waitingPr({ reviewRequestedAt: NOW })
  const asked: LastAction = { kind: 'handoff', action: 'pr-ask-review', text: 'Ask again', at: NOW + 1.5 * DAY }
  expect(reviewWaitChangeAt(pr, undefined, NOW)).toBe(NOW + HOUR)
  expect(reviewWaitChangeAt(pr, undefined, NOW + DAY - 1)).toBe(NOW + DAY)
  expect(reviewWaitChangeAt(pr, undefined, NOW + DAY)).toBe(NOW + 2 * DAY)
  expect(reviewWaitChangeAt(pr, asked, NOW + 2 * DAY)).toBe(NOW + 2.5 * DAY)
  const { reviewRequestedAt: _none, ...noRequest } = pr
  expect(reviewWaitChangeAt(noRequest, undefined, NOW)).toBeNull()
})

function lateReviewView(now = NOW) {
  const s = withLateReview(emptySession(), NOW)
  const { ui } = openOn(s, now, 'overview')

  return { ui, view: viewOf(s, ui, now) }
}

type StepsView = ReturnType<typeof lateReviewView>['view']['steps']

const lineIn = (steps: StepsView) => {
  const line = prLinesOn(steps).find(pr => pr.id === REVIEW_LINE)
  if (!line) throw new Error('the page has no line for the PR')

  return line
}

test('a press on its way draws its button out, and the line keeps where the PR stands', () => {
  const { view } = lateReviewView()
  const out = {
    pressId: 1,
    rowId: ROW,
    tab: 'overview',
    action: ASK.action,
    by: 'click',
    isReply: false,
    at: NOW,
    lastBefore: lastActionKey(view, ROW),
  } as const
  expect(lineIn(view.steps).key?.press).toEqual(ASK)
  const open = { ...out, pressId: 2, action: 'pr-open' }
  for (const outs of [[out], [out, open]]) {
    const { state, key } = lineIn(withUnshownReplies(view, Object.fromEntries(outs.map(o => [o.pressId, o]))).steps)
    expect([state?.text, key?.label, key?.isOut]).toEqual([`Waiting on a reviewer${DOT}1d`, OUT, true])
  }
})

test('the page of an older server, which sends no PR lines, draws with none', () => {
  const { view } = lateReviewView()
  const older = {
    ...view,
    steps: {
      ...view.steps,
      steps: view.steps.steps.map(({ prs: _prs, ...step }) => step as typeof step & { prs: [] }),
    },
  }
  expect(prLinesOn(withUnshownReplies(older, {}).steps)).toEqual([])
})

test('an open page draws again when the wait it reads changes', () => {
  const wakeAt = (now: number) => {
    const { ui, view } = lateReviewView(now)

    return readWakeAt(ui, view, now)
  }
  expect(wakeAt(NOW - DAY / 2)).toBe(NOW - DAY / 2 + HOUR)
  expect(wakeAt(NOW + DAY / 2)).toBe(NOW + DAY)
})
