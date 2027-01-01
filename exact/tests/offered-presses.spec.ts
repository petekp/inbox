import { expect, test } from 'bun:test'
import { isRemoteCommandPress } from '../../core/remote/remote-press'
import { DISMISS_PR_ASK, RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { applyPress } from '../../core/view/press-reducer'
import { pressRowId } from '../../core/view/pr-press'
import { NO_HOLDS } from '../../core/view/timing'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'
import type { PointAnswer, Session } from '../../types'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { projectInbox } from '../bridge/inbox-projection'
import { applyPressText, commandProblem } from '../bridge/press-request'
import { DISMISS_THERE } from '../bridge/row-view'
import { fixtureSession } from '../tools/fixture-state'

const NOW = 1_700_000_000_000
const ANSWERS: Record<string, PointAnswer> = { Edges: { comment: 'Thinner', on: { text: 'No border' } } }
const TEXTS: Record<string, string> = { type: 'Use the pinch', 'answer-points': JSON.stringify(ANSWERS) }

const pageOf = (state: Session, actions = RESUMING_REMOTE_ACTIONS) =>
  projectInbox(
    { source: 'demo', socket: '/fixture/core.sock', appHome: '/fixture/app', session: 'fixture', terminal: 't1' },
    state,
    {
      ...{ sessionId: 'fixture', published: state, agent: 'Claude', signInHost: 'claude-code', name: 'Fixture' },
      ...{ connected: true, waiting: true, writtenAt: NOW, fetching: false, reliable: true, canPublish: true },
      ...{ durable: true, actions },
    },
    NOW,
    { ...NO_HOLDS, shownSince: NOW - 60_000 },
    NO_VIEW_PREFERENCES,
  )

async function refusedPresses(state: Session): Promise<{ press: string; problem: string }[]> {
  const { allowed, versions } = await pageOf(state)

  return [...allowed.values()].flatMap(({ press, disabled, localEffects }) => {
    if (disabled || localEffects) return []
    const filled = applyPressText(press, TEXTS[press.action] ?? '')
    if ('refused' in filled) return [{ press: JSON.stringify(press), problem: filled.refused }]
    const command = {
      ...{ format: 2, kind: 'command', id: 'k0-00000000000000000000', session: 'fixture', issuedAt: NOW },
      ...{ expected: versions.get(pressRowId(press)), press: filled.press },
    }
    const problem = commandProblem(JSON.stringify(command), filled.press)
    return problem ? [{ press: JSON.stringify(press), problem }] : []
  })
}

function withPrDismissed(state: Session): { id: string; dismissed: Session } {
  const row = state.ledger.items.find(item => item.prAsk)
  if (!row) throw new Error('the sample has no row for a PR')
  const context = { turnsStarted: 0, holdMs: 0, sessionPrs: NO_SESSION_PRS, comparePage: '', compareInBackground: true }
  const applied = applyPress(state.ledger, undefined, { action: 'dismiss', id: row.id }, { ...context, now: NOW })
  if ('stale' in applied) throw new Error('Dismiss did not apply')

  return { id: row.id, dismissed: { ...state, ledger: applied.ledger } }
}

test('a host takes every press that a page offers, and Undo of a PR dismissed in Asks', async () => {
  const state = fixtureSession(NOW)
  const { dismissed } = withPrDismissed(state)
  const stopped: Session = {
    ...state,
    stop: {
      ...{ kind: 'api-error', apiError: { cause: 'overloaded', text: null }, detail: 'overloaded_error' },
      ...{ resets: null, at: NOW - 60_000 },
    },
  }

  expect(await refusedPresses(state)).toEqual([])
  expect(await refusedPresses(stopped)).toEqual([])
  expect(await refusedPresses(dismissed)).toEqual([])
})

test("a PR's row offers Dismiss and Undo only to a session that takes them, and else says where to press Dismiss", async () => {
  const state = fixtureSession(NOW)
  const { id, dismissed } = withPrDismissed(state)
  const older = RESUMING_REMOTE_ACTIONS.filter(action => action !== DISMISS_PR_ASK)
  const offered = async (shown: Session, actions: readonly string[]) => {
    const { snapshot } = await pageOf(shown, actions)
    const buttons = snapshot.asks.find(row => row.id === id)?.allActions ?? []
    return buttons.flatMap(b => (['Dismiss', 'Undo'].includes(b.label) ? [[b.label, b.disabled, b.reason]] : []))
  }

  expect(await offered(state, RESUMING_REMOTE_ACTIONS)).toEqual([['Dismiss', false, '']])
  expect(await offered(state, older)).toEqual([['Dismiss', true, DISMISS_THERE]])
  expect(await offered(dismissed, RESUMING_REMOTE_ACTIONS)).toEqual([['Undo', false, '']])
  expect(await offered(dismissed, older)).toEqual([])
})

test('the button of a Cancel drawn for an earlier press takes back no newer one', async () => {
  const state = fixtureSession(NOW)
  const held = (at: number): Session => {
    const delivery = { state: 'held' as const, message: 'Merge it.', until: NOW + 5000, by: null }
    const last = { kind: 'handoff' as const, action: 'pr-merge', text: 'Merge', turnsStarted: 0, at, delivery }
    return { ...state, lastActions: { ...state.lastActions, ['pr:acme/visor#31']: last } }
  }
  const cancels = async (at: number) => {
    const { allowed } = await pageOf(held(at))
    return [...allowed].flatMap(([key, { press }]) => (press.action === 'undo' ? [key] : []))
  }
  const [earlier, newer] = [await cancels(NOW - 2000), await cancels(NOW - 1000)]

  expect(earlier.length).toBeGreaterThan(0)
  expect(newer.filter(key => earlier.includes(key))).toEqual([])
})

test("Dismiss and Undo take a PR's row and a merge order's, and no other row takes them", () => {
  const taken = (id: string) => ['dismiss', 'undo'].map(action => isRemoteCommandPress({ action, id }))

  expect(taken('pr:acme/visor#31')).toEqual([true, true])
  expect(taken('pr:gitlab.example.com/acme/app/visor!31')).toEqual([true, true])
  expect(taken('pr:merge-order')).toEqual([true, true])
  expect(taken('pr:refresh')).toEqual([false, false])
  expect(taken('pr:../visor')).toEqual([false, false])
  expect(isRemoteCommandPress({ action: 'done', id: 'pr:acme/visor#31' })).toBe(false)
})

test('a refused press says it is too large only when it is', () => {
  const unknown = { action: 'dismiss', id: 'dialog:permission' } as const
  const long = { action: 'type', id: 'i11', text: 'é'.repeat(40_000) } as const

  expect(commandProblem(JSON.stringify({ press: unknown }), unknown)).toBe(
    'This app cannot send this action. Press it in the agent’s own Inbox.',
  )
  expect(commandProblem(JSON.stringify({ press: long }), long)).toStartWith('This action is too large')
})
