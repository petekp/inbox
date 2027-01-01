import { expect, test } from 'bun:test'
import { EMPTY_SESSION_STATUS } from '../../core/domain/status-limits'
import type { OtherMachine } from '../../core/domain/other-machine'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS } from '../../core/view/timing'
import type { GoalResult, Session } from '../../types'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { finalizeSessionSnapshot, projectInbox } from '../bridge/inbox-projection'

const NOW = 1_700_000_000_000
const PICTURE = { path: '/made/postcard.png', width: 1520, height: 856 }
const LOCAL_PAGE = 'http://localhost:5173/?scene=paint'
const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 'fixture',
  terminal: 't1',
}

function metGoal(given: Partial<GoalResult>, metAt: number | null = NOW - 2_000): Session {
  const state = emptySession()
  const result = { open: LOCAL_PAGE, picture: PICTURE, at: NOW - 3_000, ...given }
  const goal = {
    text: 'The postcard maker draws in paint',
    setAt: NOW - 9_000,
    was: null,
    metAt,
    isAwaitingMilestones: false,
    source: 'agent' as const,
    result,
  }

  return { ...state, ledger: { ...state.ledger, overview: { ...EMPTY_SESSION_STATUS, goal } } }
}

const project = (state: Session, otherMachine: OtherMachine | null = null) =>
  projectInbox(
    binding,
    state,
    {
      sessionId: binding.session,
      published: state,
      agent: 'Claude',
      signInHost: 'claude-code',
      name: 'Fixture',
      connected: true,
      waiting: false,
      writtenAt: NOW,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: RESUMING_REMOTE_ACTIONS,
      otherMachine,
    },
    NOW,
    NO_HOLDS,
    NO_VIEW_PREFERENCES,
  )

async function shown(state: Session, otherMachine: OtherMachine | null = null) {
  const { snapshot, allowed, pointFiles } = await project(state, otherMachine)
  const [result] = snapshot.statusResult
  const targets = allowed.get(result?.key ?? '')?.localEffects?.map(e => (e.kind === 'open' ? e.target : e.kind))

  return { result, targets, files: [...pointFiles.values()], snapshot, allowed }
}

test('a page on the session’s computer opens there, and a device opens its picture', async () => {
  const { result, targets, files, allowed } = await shown(metGoal({}))

  expect(result).toMatchObject({ hostLabel: 'Open', label: 'Open picture', viewerFile: 'postcard.png' })
  expect(targets).toEqual([PICTURE.path])
  expect(files).toEqual([PICTURE.path])
  expect(allowed.get(result?.hostKey ?? '')).toMatchObject({ press: { action: 'open-result' }, disabled: false })
  expect(result?.picture).toMatch(/^\/[a-f0-9]{64}\.png$/)
})

test('a public address opens as it is on every device', async () => {
  const { result, targets } = await shown(metGoal({ open: 'https://postcards.example.com/new', picture: null }))

  expect(result).toMatchObject({ hostKey: '', label: 'Open', picture: '' })
  expect(targets).toEqual(['https://postcards.example.com/new'])
})

test('a page on another machine offers only its picture, and nothing without one', async () => {
  const there: OtherMachine = { name: 'studio', projectFolder: '/made', recordsLookCopies: false, canOpenFiles: true }

  expect((await shown(metGoal({}), there)).result).toMatchObject({ hostKey: '', label: 'Open picture' })
  expect((await shown(metGoal({ picture: null }), there)).result).toBeUndefined()
})

test('a folder opens only on the session’s computer', async () => {
  const { result } = await shown(metGoal({ open: '/made/Postcards.app', picture: null }))

  expect(result?.key).toBe('')
  expect(result?.hostKey).toMatch(/^[a-f0-9]{64}$/)
})

test('a read-only page keeps what the device opens itself', async () => {
  const withPicture = (await shown(metGoal({}))).snapshot
  const alone = (await shown(metGoal({ picture: null }))).snapshot

  expect(finalizeSessionSnapshot(withPicture, 'k', 'stale', true).statusResult).toMatchObject([{ hostKey: '' }])
  expect(finalizeSessionSnapshot(alone, 'k', 'stale', true).statusResult).toEqual([])
})

test('a goal that is not met yet shows nothing it made', async () => {
  expect((await shown(metGoal({}, null))).result).toBeUndefined()
})
