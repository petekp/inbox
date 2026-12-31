import { expect, test } from 'bun:test'
import { startSuggestion } from '../../core/domain/goal-suggestions'
import { NO_SESSION_PRS } from '../../core/domain/help-steps'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { isRemoteCommandPress } from '../../core/remote/remote-press'
import { isMcpPress } from '../../core/view/mcp-tab'
import { applyPress } from '../../core/view/press-reducer'
import { GOAL_KEYS_ID } from '../../core/view/status-keys'
import { suggestionId } from '../../core/view/suggested-goals'
import { NO_HOLDS } from '../../core/view/timing'
import type { Session } from '../../types'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { projectInbox } from '../bridge/inbox-projection'
import { NO_SUGGESTED } from '../bridge/suggested-view'
import { fixtureSession } from '../tools/fixture-state'

const NOW = 1_700_000_000_000
const CTX = { turnsStarted: 0, holdMs: 0, sessionPrs: NO_SESSION_PRS, comparePage: '', compareInBackground: true }
const RESTART = 'Glances survive a restart'
const DIM_ROOM = 'Glances hold still in a dim room'

function withNoGoal(count: number): Session {
  const state = structuredClone(fixtureSession(NOW))
  const { overview } = state.ledger
  if (!overview) throw new Error('the fixture session has no Status')
  const suggestions = [
    { text: RESTART, evidence: 'Snoozed glances came back twice', steps: ['Layout saved', 'Layout restored'] },
    { text: DIM_ROOM, evidence: 'An open finding says they drift', steps: ['Poor tracking noticed', 'Glances stop'] },
  ].slice(0, count)
  state.ledger.overview = { ...overview, goal: null, goalRemoved: null, milestones: [], suggestions }
  return state
}

const project = (state: Session, folds: string[] = []) =>
  projectInbox(
    { source: 'demo', socket: '/fixture/core.sock', appHome: '/fixture/app', session: 'fixture', terminal: 't1' },
    state,
    {
      sessionId: 'fixture',
      published: state,
      agent: 'Claude',
      signInHost: 'claude-code',
      name: 'Fixture',
      connected: true,
      waiting: true,
      writtenAt: NOW,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: REMOTE_ACTIONS,
    },
    NOW,
    NO_HOLDS,
    { ...NO_VIEW_PREFERENCES, folds },
  )

test('with no goal the snapshot leads with the best suggestion and hides the empty goal', async () => {
  const { snapshot } = await project(withNoGoal(2))
  expect(snapshot).toMatchObject({ statusLabel: '', statusTitle: '', statusHasGoal: false })
  expect(snapshot.statusSuggested).toMatchObject({
    label: 'Suggested next',
    text: RESTART,
    othersLabel: 'Or',
  })
  expect(snapshot.statusSuggested.steps.map(s => s.title)).toEqual(['Layout saved', 'Layout restored'])
  expect(snapshot.statusSuggested.actions.map(a => [a.label, a.disabled])).toEqual([
    ['Start this', false],
    ['Edit', false],
  ])
  expect(snapshot.statusSuggested.others.map(a => a.label)).toEqual([DIM_ROOM, 'Something else…'])
})

test('a picked suggestion leads, and one alone has no Or', async () => {
  const picked = await project(withNoGoal(2), [suggestionId(DIM_ROOM)])
  expect(picked.snapshot.statusSuggested.text).toBe(DIM_ROOM)
  expect(picked.snapshot.statusSuggested.others[0]?.label).toBe(RESTART)

  const alone = await project(withNoGoal(1))
  expect(alone.snapshot.statusSuggested.othersLabel).toBe('')
  expect(alone.snapshot.statusSuggested.others.map(a => a.label)).toEqual(['Something else…'])
})

test('a picked suggestion can be started and edited by a press that does not name the pick', async () => {
  const picked = await project(withNoGoal(2), [suggestionId(DIM_ROOM)])
  const { allowed } = await project(withNoGoal(2))

  expect(picked.snapshot.statusSuggested.actions.map(a => allowed.get(a.key))).toEqual([
    { press: { action: 'start-goal', id: 'goal', text: DIM_ROOM }, disabled: false },
    { press: { action: 'type', id: 'goal', text: '', from: DIM_ROOM }, disabled: false },
  ])
})

test('a field opened from a suggestion still sets the goal with its steps once another one leads', async () => {
  const editOf = (actions: Awaited<ReturnType<typeof project>>['snapshot']['statusActions'], text: string) =>
    actions.find(a => a.action === 'type-goal' && a.text === text)
  const { snapshot, allowed } = await project(withNoGoal(2), [suggestionId(DIM_ROOM)])

  expect(snapshot.statusSuggested.text).toBe(DIM_ROOM)
  expect(allowed.get(editOf(snapshot.statusActions, RESTART)?.key ?? '')?.press).toEqual({
    action: 'type',
    id: 'goal',
    text: '',
    from: RESTART,
  })
})

test('with no suggestion the goal section stays as it is', async () => {
  const { snapshot } = await project(withNoGoal(0))
  expect(snapshot.statusSuggested).toEqual(NO_SUGGESTED)
  expect(snapshot.statusLabel).toBe('Goal')
  expect(snapshot.statusHeadingActions.map(a => a.label)).toEqual(['Set a goal'])
})

test('Edit sets the goal with the suggestion it came from, and Something else… and an open field set it with none', async () => {
  const { snapshot, allowed } = await project(withNoGoal(2))
  const pressOf = (key: string | undefined) => allowed.get(key ?? '')?.press
  const { actions, others } = snapshot.statusSuggested
  const edit = pressOf(actions.find(a => a.label === 'Edit')?.key)

  expect(edit).toEqual({ action: 'type', id: 'goal', text: '', from: RESTART })
  expect(pressOf(others.at(-1)?.key)).toEqual({ action: 'type', id: 'goal', text: '' })
  expect(snapshot.statusGoalKey).toBe(others.at(-1)?.key ?? '')
  expect(isRemoteCommandPress({ ...edit, text: 'Glances come back' })).toBe(true)
  expect(isMcpPress({ ...edit, text: 'Glances come back' })).toBe(true)
  expect(isRemoteCommandPress({ action: 'type', id: 'i1', text: 'Yes', from: RESTART })).toBe(false)
})

test('Undo of a goal that was started again is a new press', async () => {
  const undoOf = async (startedAt: number) => {
    const state = withNoGoal(1)
    const { overview } = state.ledger
    const suggestion = overview?.suggestions?.[0]
    if (!overview || !suggestion) throw new Error('the fixture session has no suggestion')
    state.ledger.overview = startSuggestion(overview, suggestion, startedAt)
    const { snapshot } = await project(state)
    return snapshot.statusHeadingActions.find(a => a.label === 'Undo')?.key ?? ''
  }

  const first = await undoOf(NOW - 2000)
  expect(first).not.toBe('')
  expect(await undoOf(NOW - 2000)).toBe(first)
  expect(await undoOf(NOW - 1000)).not.toBe(first)
})

test('Remove of a goal that was put back is a new press, and so is its Undo', async () => {
  const state = structuredClone(fixtureSession(NOW))
  const keyAfter = async (action: 'remove-goal' | 'restore-goal', now: number, label: string) => {
    const press = { action, id: GOAL_KEYS_ID }
    const result = applyPress(state.ledger, state.lastActions.goal, press, { ...CTX, now })
    if ('stale' in result || !result.last) throw new Error(`${action} did nothing`)
    state.ledger = result.ledger
    state.lastActions = { ...state.lastActions, [GOAL_KEYS_ID]: result.last }
    const { snapshot } = await project(state)
    const key = snapshot.statusHeadingActions.find(a => a.label === label)?.key
    if (!key) throw new Error(`the page has no ${label}`)
    return key
  }

  const undo = await keyAfter('remove-goal', NOW - 4000, 'Undo')
  const remove = await keyAfter('restore-goal', NOW - 3000, 'Remove')
  const undoAgain = await keyAfter('remove-goal', NOW - 2000, 'Undo')
  const removeAgain = await keyAfter('restore-goal', NOW - 1000, 'Remove')
  expect(new Set([undo, remove, undoAgain, removeAgain]).size).toBe(4)
})
