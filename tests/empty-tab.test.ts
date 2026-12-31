import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { dialogRowId, withDialogRow } from '../core/view/dialog-row'
import type { OpenDialog } from '../core/view/dialog-row'
import { EMPTY_STATUS_TEXT, emptyTab, prsEmptyHint, readingSessionsText } from '../core/view/empty-tab'
import { waitingCount } from '../core/view/rows'
import { GH_MISSING_TEXT, GH_SIGNED_OUT_TEXT } from '../core/view/pr-rows'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import type { SessionView } from '../core/view/session-view'
import type { GhSync, LedgerSync } from '../core/view/sync-state'
import { goalKeyPlan } from '../core/view/status-keys'
import { question } from './ui-controller-helpers'

const VIEW = sessionView(emptySession(), 1000, 0)
const ASKS = { tab: 'needsYou', agent: 'Claude', drawn: 0, hasBlocker: false } as const
const PRS = { tab: 'prs', place: 'session', drawn: 0, isFetchingPrs: false } as const
const ITEM = question('q1')
const REFRESH = { text: 'PR #4 could not be read.', actions: [], showsPress: false }

const withLedger = (v: SessionView, ledger: LedgerSync): SessionView => ({ ...v, sync: { ...v.sync, ledger } })
const withGh = (v: SessionView, gh: GhSync): SessionView => ({ ...v, prs: { ...v.prs, gh } })

describe('emptyTab', () => {
  test('an Asks tab with nothing drawn reads All caught up, with the agent named in its hint', () => {
    expect(emptyTab(VIEW, ASKS)).toEqual({
      title: 'All caught up',
      hint: "Claude's questions and the tasks only you can do show up here.",
      under: null,
      titleMark: { isRunning: false },
      titleEnd: '',
    })
  })

  test('a Finds tab with nothing drawn reads Nothing spotted yet', () => {
    expect(emptyTab(VIEW, { ...ASKS, tab: 'findings', agent: 'Codex' })).toEqual({
      title: 'Nothing spotted yet',
      hint: 'Codex flags issues and opportunities it spots beyond your task.',
      under: null,
      titleMark: { isRunning: false },
      titleEnd: '',
    })
  })

  test('a tab with sessions not read yet says it is reading them, until it draws a row', () => {
    expect(emptyTab(VIEW, { ...ASKS, unreadSessions: 6 })).toMatchObject({
      title: 'Reading 6 sessions…',
      titleMark: { isRunning: true },
    })
    expect(emptyTab(VIEW, { ...ASKS, tab: 'findings', unreadSessions: 1 })?.title).toBe('Reading 1 session…')
    expect(emptyTab(VIEW, { ...PRS, unreadSessions: 2 })?.title).toBe(readingSessionsText(2))
    expect(emptyTab(VIEW, { ...ASKS, drawn: 1, unreadSessions: 6 })).toBeNull()
    expect(emptyTab(VIEW, { ...ASKS, agent: null })?.hint).toBe(
      "Agents' questions and the tasks only you can do show up here.",
    )
    expect(emptyTab(VIEW, { ...ASKS, tab: 'findings', agent: null })?.hint).toBe(
      'Agents flag issues and opportunities they spot beyond your task.',
    )
  })

  test('a row tab is not empty while it draws a row or a blocker such as a stop', () => {
    expect(emptyTab(VIEW, { ...ASKS, drawn: 1 })).toBeNull()
    expect(emptyTab(VIEW, { ...ASKS, hasBlocker: true })).toBeNull()
    expect(emptyTab(VIEW, { ...ASKS, tab: 'findings', drawn: 2 })).toBeNull()
  })

  test('a tab that lists projects explains nothing, and Asks says that all is caught up here while it lists one', () => {
    const textOf = (empty: ReturnType<typeof emptyTab>) => [empty?.title, empty?.titleEnd, empty?.hint]
    const [one, none] = [{ listedProjects: 1 }, { listedProjects: 0 }]

    expect(textOf(emptyTab(VIEW, { ...ASKS, ...one }))).toEqual(['All caught up', ' here', null])
    expect(textOf(emptyTab(VIEW, { ...ASKS, ...none }))).toEqual(['All caught up', '', null])
    expect(textOf(emptyTab(VIEW, { ...ASKS, tab: 'findings', ...one }))).toEqual(['Nothing spotted yet', '', null])
    expect(textOf(emptyTab(VIEW, { ...PRS, ...one }))).toEqual(['No pull requests yet', '', null])
    expect(textOf(emptyTab(VIEW, { ...ASKS, ...one, unreadSessions: 3 }))).toEqual(['Reading 3 sessions…', '', null])
  })

  test('a row tab that may be missing rows says so in its title and keeps its hint', () => {
    expect(emptyTab(withLedger(VIEW, { is: 'stale', since: null, why: 'failed' }), ASKS)?.title).toBe(
      'May be out of date',
    )
    expect(
      emptyTab(withLedger(VIEW, { is: 'unavailable', why: 'read-failed' }), { ...ASKS, tab: 'findings' }),
    ).toMatchObject({
      title: 'May be out of date',
      hint: 'Claude flags issues and opportunities it spots beyond your task.',
    })
  })

  test('a row tab keeps its title while the inbox checks, with a running mark after it', () => {
    expect(emptyTab(withLedger(VIEW, { is: 'checking' }), ASKS)).toMatchObject({
      title: 'All caught up',
      titleMark: { isRunning: true },
    })
  })

  test('an Asks tab names what waits for the person’s next message, and the Finds tab does not', () => {
    const waiting = (text: string, reply?: string) => ({
      at: 1,
      action: 'answer',
      kind: 'handoff' as const,
      text,
      ...(reply !== undefined && { reply }),
      delivery: { state: 'held', message: text, until: 1, by: null, waitsForMessage: true } as const,
    })
    const one = { ...VIEW, lastActions: { i1: waiting('Yes') } }
    expect(emptyTab(one, ASKS)).toMatchObject({
      title: 'Not sent until you write: Yes',
      titleMark: { isRunning: false },
      titleEnd: '',
    })
    expect(emptyTab({ ...VIEW, lastActions: { f1: waiting('Reply', 'Fix it\nnow') } }, ASKS)?.title).toBe(
      'Not sent until you write: Fix it now',
    )
    expect(emptyTab({ ...one, lastActions: { ...one.lastActions, i2: waiting('No') } }, ASKS)?.title).toBe(
      'Not sent until you write: 2 messages',
    )
    const long = emptyTab({ ...VIEW, lastActions: { f1: waiting('Reply', 'word '.repeat(560)) } }, ASKS)?.title ?? ''
    expect(long).toMatch(/word…$/)
    expect(long.length).toBeLessThan(150)
    expect(emptyTab(one, { ...ASKS, tab: 'findings' })?.title).toBe('Nothing spotted yet')
  })

  test('the host’s own Asks text takes the place of the shared one, and not the Finds tab’s', () => {
    const hostText = { title: 'The inbox starts with your next message.', hint: null }
    expect(emptyTab(VIEW, { ...ASKS, hostText })).toEqual({ ...hostText, under: null, titleMark: null, titleEnd: '' })
    expect(emptyTab(VIEW, { ...ASKS, tab: 'findings', hostText })?.title).toBe('Nothing spotted yet')
  })

  test('a PRs tab with no PR drawn reads No pull requests yet, or Checking for PRs… while a fetch runs, with the host’s word in its hint', () => {
    expect(emptyTab(VIEW, PRS)).toEqual({
      title: 'No pull requests yet',
      hint: prsEmptyHint('session'),
      under: null,
      titleMark: null,
      titleEnd: '',
    })
    expect(emptyTab(VIEW, { ...PRS, place: 'chat', isFetchingPrs: true })).toEqual({
      title: 'Checking for PRs…',
      hint: 'Your PRs show here when this chat opens or links one, or when your branch has one.',
      under: null,
      titleMark: null,
      titleEnd: '',
    })
    expect(emptyTab(VIEW, { ...PRS, drawn: 1 })).toBeNull()
  })

  test('an empty PRs tab gives why gh cannot read the PRs as its hint', () => {
    expect(emptyTab(withGh(VIEW, { is: 'unavailable', why: 'gh-missing' }), PRS)?.hint).toBe(GH_MISSING_TEXT)
    expect(emptyTab(withGh(VIEW, { is: 'unavailable', why: 'gh-signed-out' }), PRS)?.hint).toBe(GH_SIGNED_OUT_TEXT)
  })

  test('an empty PRs tab puts Refresh PRs under its text while a PR could not be read', () => {
    const view = { ...VIEW, prs: { ...VIEW.prs, refresh: REFRESH } }
    expect(emptyTab(view, PRS)?.under).toEqual({ is: 'pr-refresh', refresh: REFRESH })
  })

  test('an empty Status page reads its name and hint, with the goal’s buttons or its open field under them', () => {
    const keys = goalKeyPlan(VIEW.statusPage)
    expect(VIEW.statusPage.isEmpty).toBe(true)
    expect(emptyTab(VIEW, { tab: 'overview', isGoalFieldOpen: false })).toEqual({
      ...EMPTY_STATUS_TEXT,
      under: { is: 'set-goal', keys, isFieldOpen: false },
      titleMark: null,
      titleEnd: '',
    })
    expect(emptyTab(VIEW, { tab: 'overview', isGoalFieldOpen: true })?.under).toEqual({
      is: 'set-goal',
      keys,
      isFieldOpen: true,
    })
    expect(EMPTY_STATUS_TEXT.title).toBe('Status')
  })

  test('a Status page with something on it is not empty', () => {
    const page = { ...VIEW.statusPage, isEmpty: false }
    expect(emptyTab({ ...VIEW, statusPage: page }, { tab: 'overview', isGoalFieldOpen: false })).toBeNull()
  })

  test('a Status page with no goal and no work still says that the agent stopped', () => {
    const stopped = sessionView(
      { ...emptySession(), stop: { kind: 'billing', apiError: null, detail: 'billing_error', resets: null, at: 500 } },
      1000,
      0,
    )
    expect(stopped.statusPage.isEmpty).toBe(true)
    expect(emptyTab(stopped, { tab: 'overview', isGoalFieldOpen: false })).toBeNull()
  })
})

describe('withDialogRow', () => {
  test('while the agent’s own dialog waits, the Asks tab lists it first, uncounted, with where to answer it', () => {
    const asked = sessionView({ ...emptySession(), ledger: { ...emptySession().ledger, items: [ITEM] } }, 1000, 0)
    const view = withDialogRow(asked, { kind: 'permission', text: 'npm test' }, 'Claude')
    const [row, ...rest] = view.needsYou.questions
    expect(row).toMatchObject({
      id: dialogRowId({ kind: 'permission', text: 'npm test' }),
      title: 'Allow npm test?',
      commandLine: null,
      contextLine: "Answer in Claude's dialog.",
      actions: [],
    })
    expect(rest.map(r => r.id)).toEqual([ITEM.id])
    expect(view.needsYou.count).toBe(1)
    expect(waitingCount(view.needsYou.questions)).toBe(1)
    expect(withDialogRow(VIEW, { kind: 'question', text: 'Which port?' }, 'omp').needsYou.questions[0]).toMatchObject({
      title: 'Which port?',
      contextLine: "Answer in omp's dialog.",
    })
    expect(withDialogRow(VIEW, { kind: 'question', text: null }, 'Claude').needsYou.questions[0]?.title).toBe(
      'Claude is waiting for your answer',
    )
    expect(withDialogRow(VIEW, null, 'Claude')).toBe(VIEW)
  })

  test('a permission’s row shows the command under the words that describe it, and words for a tool an older Inbox named', () => {
    const rowOf = (dialog: OpenDialog) => withDialogRow(VIEW, dialog, 'Claude').needsYou.questions[0]
    expect(
      rowOf({ kind: 'permission', text: 'Claude to push main to origin', command: 'git push origin main' }),
    ).toMatchObject({ title: 'Allow Claude to push main to origin?', commandLine: 'git push origin main' })
    expect(rowOf({ kind: 'permission', text: 'EnterWorktree' })).toMatchObject({
      id: dialogRowId({ kind: 'permission', text: 'EnterWorktree' }),
      title: 'Allow Claude to work in a separate copy of the project?',
    })
    expect(rowOf({ kind: 'question', text: 'Allow Edit?' })?.title).toBe('Allow Edit?')
  })

  test('each dialog’s row has its own id, so a fold of one does not carry to the next', () => {
    const first = withDialogRow(VIEW, { kind: 'permission', text: 'npm test' }, 'Claude').needsYou.questions[0]
    const next = withDialogRow(VIEW, { kind: 'permission', text: 'git push' }, 'Claude').needsYou.questions[0]
    if (!first || !next) throw new Error('Missing permission dialog')
    expect(first.id).not.toBe(next.id)
  })
})
