import { expect, test } from 'bun:test'
import { isRemoteCommandPress } from '../../core/remote/remote-press'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { applyPress } from '../../core/view/press-reducer'
import { pressRowId } from '../../core/view/pr-press'
import { NO_HOLDS } from '../../core/view/timing'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'
import type { PointAnswer, Session } from '../../types'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { projectInbox } from '../bridge/inbox-projection'
import { applyPressText, commandProblem } from '../bridge/press-request'
import { fixtureSession } from '../tools/fixture-state'

const NOW = 1_700_000_000_000
const ANSWERS: Record<string, PointAnswer> = { Edges: { comment: 'Thinner', on: { text: 'No border' } } }
const TEXTS: Record<string, string> = { type: 'Use the pinch', 'answer-points': JSON.stringify(ANSWERS) }

async function refusedPresses(state: Session): Promise<{ press: string; problem: string }[]> {
  const { allowed, versions } = await projectInbox(
    { source: 'demo', socket: '/fixture/core.sock', appHome: '/fixture/app', session: 'fixture', terminal: 't1' },
    state,
    {
      ...{ sessionId: 'fixture', published: state, agent: 'Claude', signInHost: 'claude-code', name: 'Fixture' },
      ...{ connected: true, waiting: true, writtenAt: NOW, fetching: false, reliable: true, canPublish: true },
      ...{ durable: true, actions: RESUMING_REMOTE_ACTIONS },
    },
    NOW,
    { ...NO_HOLDS, shownSince: NOW - 60_000 },
    NO_VIEW_PREFERENCES,
  )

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

test('a host takes every press that a page offers, and Undo of a PR dismissed in Asks', async () => {
  const state = fixtureSession(NOW)
  const row = state.ledger.items.find(item => item.prAsk)
  if (!row) throw new Error('the sample has no row for a PR')
  const context = { turnsStarted: 0, holdMs: 0, sessionPrs: NO_SESSION_PRS, comparePage: '', compareInBackground: true }
  const dismissed = applyPress(state.ledger, undefined, { action: 'dismiss', id: row.id }, { ...context, now: NOW })
  if ('stale' in dismissed) throw new Error('Dismiss did not apply')
  const stopped: Session = {
    ...state,
    stop: {
      ...{ kind: 'api-error', apiError: { cause: 'overloaded', text: null }, detail: 'overloaded_error' },
      ...{ resets: null, at: NOW - 60_000 },
    },
  }

  expect(await refusedPresses(state)).toEqual([])
  expect(await refusedPresses(stopped)).toEqual([])
  expect(await refusedPresses({ ...state, ledger: dismissed.ledger })).toEqual([])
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
