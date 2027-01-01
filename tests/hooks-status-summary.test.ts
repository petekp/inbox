import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'
import type { Session } from '../types'
import { noteOf, said } from './away-helpers'
import { test } from './test-with-timeout'
import { SESSION_VERSION } from '../core/domain/session-version'
import { choiceId } from '../core/domain/choices'
import { DECIDED_ID } from '../core/view/decided-line'
import { demoSession } from '../core/view/demo'
import { SETTLED_MS } from '../core/view/timing'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../core/view/steps-summary'
import type { FoldProps } from '../hooks/pane/fold-client'
import { REVIEW_WAIT_MS } from '../core/view/review-wait'
import { prNodeOf, prsAnswerOf } from './gh-answers'
import { w, world } from './hooks-world'
import { REVIEW_LINE, withLateReview } from './review-ask-session'
import { BLOCKED_PR } from './session-helpers'
import { failTurn, PANE, replyField, replyKey } from './hooks-helpers'

const NOW = 1_000_000_000
const HOUR = 3_600_000

type Look = 'terminal' | 'desktop'

function awaySession(): Session {
  const s = demoSession(NOW, 'Claude')
  const o = s.ledger.overview
  if (!o?.goal) throw new Error('the demo session has no goal')
  const goal = { ...o.goal, setAt: NOW - 8 * HOUR }

  return {
    ...s,
    place: { folder: '/tmp/project', branch: null },
    ledger: { ...s.ledger, overview: { ...o, goal } },
    presence: {
      ...s.presence,
      isTurnRunning: false,
      back: {
        at: NOW - 6 * HOUR,
        read: null,
        endedAt: NOW - 1000,
        note: noteOf(NOW - 6 * HOUR, {
          answer: { sentences: [said('next', ['s2'], 'Pairing reaches you next.')], coversTo: NOW },
        }),
      },
    },
  }
}

async function statusOf($: Engine, on: On, look: Look, session: Session, answerGh = () => {}) {
  const clock = mock.clock(on, { now: NOW })
  world($, on, [])
  answerGh()
  w.paneState = { isShown: true, isFocused: true }
  w.surfaces = [look]
  w.stored.set('s:session-1', JSON.stringify({ version: SESSION_VERSION, savedAt: NOW, ...session }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: look })
  if (look === 'terminal') await pane.press({ key: 'tab-key-overview' })
  else await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await clock.settle()

  return { clock, pane }
}

async function pressFold(pane: Awaited<ReturnType<typeof statusOf>>['pane'], look: Look, key: string) {
  if (look === 'terminal') {
    await pane.press({ key })
    return
  }
  const { isUnfolded } = (await pane.find({ key }))?.props.props as FoldProps
  await pane.post({ isUnfolded: !isUnfolded }, { in: key })
}

const noteKeyOf = async (pane: Pick<Mounted, 'findAll'>) => {
  const fold = (await pane.findAll({})).find(n => n.key?.startsWith('fold-status-since-you-left'))
  if (!fold?.key) throw new Error('the page draws no note')

  return fold.key
}

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, Tell the agent to continue sends once and then stays out in its place, saying it was told`, async ($, on) => {
    const { clock, pane } = await statusOf($, on, look, awaySession())
    await failTurn($, 'API Error: 500 Internal server error', 't2')
    await clock.settle()
    const button = async () => pane.find({ key: 'resume-continue' })
    const label = (await button())?.text || (await button())?.props.label
    expect(label).toBe(look === 'terminal' ? `c: ${CONTINUE_LABEL}` : CONTINUE_LABEL)

    await pane.press({ key: look === 'terminal' ? 'resume-continue-key' : 'resume-continue' })
    await clock.settle()
    expect(w.sent).toEqual(['Continue'])
    expect(await pane.find({ text: new RegExp(`✓ ${CONTINUED_LABEL}`) })).toBeDefined()
    expect(await pane.find({ key: 'resume-continue-key' })).toBeUndefined()
    expect(await pane.find({ text: new RegExp(CONTINUE_LABEL) })).toBeUndefined()
  })

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, the note of what changed while the person was away starts open, and its title shuts it and opens it again`, async ($, on) => {
    const { clock, pane } = await statusOf($, on, look, awaySession())
    const key = await noteKeyOf(pane)
    const isOpen = async () => (await pane.find({ key: 'status-note-said-1' })) !== undefined
    const pressTitle = async () => {
      await pressFold(pane, look, key)
      await clock.settle()
    }
    expect(await isOpen()).toBe(true)
    await pressTitle()
    expect(await isOpen()).toBe(false)
    await pressTitle()
    expect(await isOpen()).toBe(true)
  })

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, the line opens to the choice, the choice to Change this and its field, and Send puts what was sent in its place`, async ($, on) => {
    const s = awaySession()
    const { overview } = s.ledger
    const choice = { at: NOW - HOUR, what: 'Photos stay out of glances', why: 'They slowed the fade' }
    const decided = { ...s, ledger: { ...s.ledger, overview: overview && { ...overview, decided: [choice] } } }
    const id = choiceId(choice)
    const { clock, pane } = await statusOf($, on, look, decided)
    const why = async () => pane.find({ text: /They slowed the fade/ })
    expect(await pane.find({ key: `fold-status-${id}` })).toBeUndefined()
    for (const key of [DECIDED_ID, id]) {
      expect(await why()).toBeUndefined()
      await pressFold(pane, look, `fold-status-${key}`)
      await clock.settle()
    }
    expect(await why()).toBeDefined()
    if (look === 'terminal')
      for (let n = 0; n < 20 && !(await pane.find({ key: `type-choice-${id}-key` })); n++) {
        await pane.press({ key: 'next' })
        await clock.settle()
      }

    await pane.press({ key: look === 'terminal' ? `type-choice-${id}-key` : `type-choice-${id}` })
    await clock.settle()
    expect((await replyField(pane, id))?.props.placeholder).toBe('What should it do instead?')
    expect(await pane.find({ key: `type-choice-${id}` })).toBeUndefined()

    await pane.input({ key: await replyKey(pane, id), text: 'Keep them in' })
    await clock.settle()
    const line = async () => (await pane.find({ key: `status-${id}-reply` }))?.text
    expect(await replyField(pane, id)).toBeUndefined()
    expect(await line()).toBe('Sending: Keep them in')
    expect(w.sent).toEqual([])
    expect((await pane.findAll({})).some(n => n.key?.startsWith(`undo-${id}`))).toBe(true)

    await clock.advance(SETTLED_MS)
    await clock.settle()
    expect(w.sent).toEqual([expect.stringContaining('What to do instead: Keep them in')])
    expect(await line()).toBe('✓ Sent: Keep them in')
  })

function answerWithLateReview() {
  const requestedReviewer = { __typename: 'User', login: 'sam' }
  const node = {
    ...prNodeOf(
      { number: 12, url: BLOCKED_PR.url, title: BLOCKED_PR.title, state: 'OPEN', mergeable: 'MERGEABLE' },
      { author: { login: 'mia' } },
    ),
    reviewDecision: 'REVIEW_REQUIRED',
    reviewRequests: { nodes: [{ requestedReviewer }] },
    timelineItems: { nodes: [{ requestedReviewer, createdAt: new Date(NOW - REVIEW_WAIT_MS).toISOString() }] },
  }
  let query = ''
  w.ghAnswers.push({ match: argv => argv.includes('view'), stdout: JSON.stringify({ url: BLOCKED_PR.url }) })
  w.ghAnswers.push({
    match: argv => {
      const asked = argv.find(a => a.startsWith('query=query { viewer'))
      query = asked ?? query
      return asked !== undefined
    },
    get stdout() {
      return prsAnswerOf(query, () => ({ node }), 'mia')
    },
  })
}

for (const look of ['terminal', 'desktop'] as const)
  test(`in the ${look} look, Ask again on a PR whose review is a day late asks the agent once, and its button says so`, async ($, on) => {
    const { clock, pane } = await statusOf($, on, look, withLateReview(awaySession(), NOW), answerWithLateReview)
    const ask = `pr-ask-review-${REVIEW_LINE}`
    if (look === 'terminal')
      for (let n = 0; n < 20 && !(await pane.find({ key: `${ask}-key` })); n++) {
        await pane.press({ key: 'next' })
        await clock.settle()
      }
    expect(await pane.find({ text: /Waiting\son\sa\sreviewer\s·\s1d/ })).toBeDefined()

    await pane.press({ key: look === 'terminal' ? `${ask}-key` : ask })
    await clock.settle()
    expect(w.sent).toEqual([expect.stringContaining('Ask again for a review of PR #12')])
    expect((await pane.find({ key: ask }))?.text).toMatch(/Asking\sfor\sa\sreview…$/)
    await pane.press({ key: ask })
    await clock.settle()
    expect(w.sent.length).toBe(1)
  })
