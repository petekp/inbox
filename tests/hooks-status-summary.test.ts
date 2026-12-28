import type { On } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'
import type { Session } from '../types'
import { test } from './test-with-timeout'
import { SESSION_VERSION } from '../core/domain/session-version'
import { demoSession } from '../core/view/demo'
import { CONTINUED_LABEL, CONTINUE_LABEL } from '../core/view/steps-summary'
import { WHAT_CHANGED_TEXT } from '../core/view/steps-note'
import type { FoldProps } from '../hooks/pane/fold-client'
import { w, world } from './hooks-world'
import { failTurn, PANE } from './hooks-helpers'

const NOW = 1_000_000_000
const HOUR = 3_600_000

type Look = 'terminal' | 'desktop'

function awaySession(): Session {
  const s = demoSession(NOW, 'Claude')
  const o = s.ledger.overview
  if (!o?.goal) throw new Error('the demo session has no goal')
  const goal = { ...o.goal, setAt: NOW - 8 * HOUR }
  const steps = Object.fromEntries(o.milestones.map(m => [m.id, m.id === 'm4' ? ('done' as const) : ('open' as const)]))

  return {
    ...s,
    place: { folder: '/tmp/project', branch: null },
    ledger: { ...s.ledger, overview: { ...o, goal } },
    presence: {
      ...s.presence,
      isTurnRunning: false,
      back: { at: NOW - 6 * HOUR, goalSetAt: goal.setAt, steps, read: null },
    },
  }
}

async function statusOf($: Engine, on: On, look: Look, session: Session) {
  const clock = mock.clock(on, { now: NOW })
  world($, on, [])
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
    const isOpen = async () => (await pane.find({ text: new RegExp(`^${WHAT_CHANGED_TEXT}$`) })) !== undefined
    const pressTitle = async () => {
      if (look === 'terminal') await pane.press({ key })
      else {
        const { isUnfolded } = (await pane.find({ key }))?.props.props as FoldProps
        await pane.post({ isUnfolded: !isUnfolded }, { in: key })
      }
      await clock.settle()
    }
    expect(await isOpen()).toBe(true)
    await pressTitle()
    expect(await isOpen()).toBe(false)
    await pressTitle()
    expect(await isOpen()).toBe(true)
  })
