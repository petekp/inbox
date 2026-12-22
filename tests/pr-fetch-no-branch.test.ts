import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { press } from '../core/runtime/host-press'
import { fetchPrs } from '../core/runtime/host-prs'
import { NO_PR_SHARED } from '../core/domain/pr-fetch'
import { refreshProblem } from '../core/view/pr-refresh'
import { ghNoticeOf, PR_REFRESH_ID } from '../core/view/pr-rows'
import { feedbackOf, feedbackText } from '../core/view/feedback'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import type { Session } from '../types'
import type { SessionHost } from '../core/runtime/session-host'
import { prNodeOf, prsAnswerOf } from './gh-answers'

const NOW = 1_000_000

const NO_BRANCH_ANSWERS = {
  'a detached HEAD': 'could not determine current branch: failed to run git: not on any branch',
  'a folder that is not a Git repository':
    'failed to run git: fatal: not a git repository (or any of the parent directories): .git\n',
  'a repository with no remote': 'no git remotes found',
  'a repository whose remotes are not on GitHub':
    'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`',
  'a branch with no PR': 'no pull requests found for branch "main"',
}

type Lookup = { exitCode: number; stderr: string; stdout?: string }

function hostOf(
  prLookup: Lookup,
  start: Session = emptySession(),
  {
    gitDir = null,
    author = 'me',
    isReadFailing = false,
    noPrs = [],
  }: { gitDir?: string[] | null; author?: string; isReadFailing?: boolean; noPrs?: string[] } = {},
) {
  let state = start
  const git = async () =>
    gitDir ? { exitCode: 0, stdout: '/p/.git\n', stderr: '' } : { exitCode: 128, stdout: '', stderr: 'fatal' }
  const ls = async () => ({ exitCode: 0, stdout: ['.', '..', 'HEAD', ...(gitDir ?? [])].join('\n'), stderr: '' })
  const run = async (args: string[]) => {
    if (args[0] === 'pr' && args[1] === 'view')
      return { exitCode: prLookup.exitCode, stdout: prLookup.stdout ?? '', stderr: prLookup.stderr }
    if (args[1] === 'graphql' && isReadFailing) return { exitCode: 1, stdout: '', stderr: 'gh: HTTP 502: Bad gateway' }
    if (args[1] === 'graphql') {
      const query = args[3]?.slice('query='.length) ?? ''
      const node = (number: string, repo: string) =>
        noPrs.includes(number)
          ? null
          : {
              node: prNodeOf(
                {
                  number: Number(number),
                  title: 'Work',
                  url: `https://github.com/${repo}/pull/${number}`,
                  state: 'OPEN',
                },
                { author: { login: author } },
              ),
            }

      return { exitCode: 0, stdout: prsAnswerOf(query, node, 'me'), stderr: '' }
    }

    return { exitCode: 1, stdout: '', stderr: `unexpected gh run: ${args.join(' ')}` }
  }
  const host: Pick<SessionHost<Session>, 'now' | 'read' | 'update' | 'gh' | 'glab'> = {
    now: () => NOW,
    read: async () => state,
    update: async change => (state = await change(state)),
    gh: {
      shared: { read: async () => NO_PR_SHARED, write: async () => undefined },
      find: async () => 'gh',
      forget: () => {},
      run: (_s, bin) => (bin === 'git' ? git : bin === 'ls' ? ls : run),
      noteMissing: () => {},
    },
    glab: { find: async () => null, forget: () => {} },
  }
  const pressHost = {
    ...host,
    deliver: async () => ({ state: 'accepted' as const, queuedId: null }),
    perform: async () => null,
    refreshPrs: () => fetchPrs(host, true, true),
    fetchPrsInBackground: () => {},
    newId: () => 'id',
    comparePage: '',
    compareInBackground: false,
    settleWindowMs: 1000,
  }

  const refreshFeedback = () => {
    const feedback = feedbackOf(PR_REFRESH_ID, state.lastActions[PR_REFRESH_ID], undefined, state.presence, NOW)
    if (!feedback) throw new Error('Refresh PRs shows no feedback')

    return feedbackText(feedback, 'terminal')
  }

  return { host, pressHost, state: () => state, refreshFeedback }
}

const gh = (s: Session) => sessionView(s, NOW, 0).prs.gh

for (const [place, stderr] of Object.entries(NO_BRANCH_ANSWERS)) {
  test(`a session in ${place} has no branch PR, shows no notice, and Refresh PRs ends as a normal refresh`, async () => {
    const { host, pressHost, state, refreshFeedback } = hostOf({ exitCode: 1, stderr })
    await fetchPrs(host, true)
    expect(state().prViews.failure ?? null).toBeNull()
    expect(state().prViews.branchRef).toBeNull()
    expect(ghNoticeOf(gh(state()))).toBeNull()
    expect(refreshProblem({ ...state().prViews, isGhMissing: false }, state().ledger)).toBeNull()

    await press(pressHost, { action: 'pr-refresh' }, false, NO_HOLDS)
    expect(state().prViews.failure ?? null).toBeNull()
    expect(refreshFeedback()).toBe('✓ Refreshed PRs')
  })
}

test('a failed branch lookup that is a real failure still shows its notice and fails the Refresh PRs press', async () => {
  const { host, pressHost, state, refreshFeedback } = hostOf({
    exitCode: 1,
    stderr: 'gh: HTTP 502: Bad gateway (https://api.github.com/graphql)',
  })
  await fetchPrs(host, true)
  expect(state().prViews.failure).toEqual({ kind: 'error', at: NOW, text: 'HTTP 502: Bad gateway' })
  expect(ghNoticeOf(gh(state()))?.text).toBe('Could not read the PRs: HTTP 502: Bad gateway. They show as last read.')

  await press(pressHost, { action: 'pr-refresh' }, false, NO_HOLDS)
  expect(refreshFeedback()).toBe('Could not refresh PRs: HTTP 502: Bad gateway')
})

const BRANCH_PR = 'acme/app#7'

for (const [place, stderr] of Object.entries(NO_BRANCH_ANSWERS)) {
  const hasNoPr = place === 'a branch with no PR'
  const where = place === 'a detached HEAD' ? 'a detached HEAD git cannot read' : place
  test(`a session in ${where} ${hasNoPr ? 'drops' : 'keeps'} its known branch PR and shows no notice`, async () => {
    const base = emptySession()
    const start: Session = { ...base, prViews: { ...base.prViews, branchRef: BRANCH_PR } }
    const { host, state } = hostOf({ exitCode: 1, stderr }, start)
    await fetchPrs(host, true)
    expect(state().prViews.branchRef).toBe(hasNoPr ? null : BRANCH_PR)
    expect(state().prViews.failure ?? null).toBeNull()
    expect(ghNoticeOf(gh(state()))).toBeNull()
  })
}

const withBranchPr = (): Session => {
  const base = emptySession()
  return { ...base, prViews: { ...base.prViews, branchRef: BRANCH_PR } }
}

test('a detached HEAD keeps the known branch PR only while a rebase or a bisect is in progress', async () => {
  const detached = { exitCode: 1, stderr: NO_BRANCH_ANSWERS['a detached HEAD'] }
  const cases: [string[], string | null][] = [
    [['config', 'index'], null],
    [['rebase-merge'], BRANCH_PR],
    [['rebase-apply'], BRANCH_PR],
    [['BISECT_LOG'], BRANCH_PR],
  ]
  for (const [gitDir, kept] of cases) {
    const { host, state } = hostOf(detached, withBranchPr(), { gitDir })
    await fetchPrs(host, true)
    expect([gitDir, state().prViews.branchRef]).toEqual([gitDir, kept])
    expect(state().prViews.failure ?? null).toBeNull()
  }
})

test('the branch PR is on the PRs tab only when the person wrote it', async () => {
  const found = { exitCode: 0, stderr: '', stdout: JSON.stringify({ url: 'https://github.com/acme/app/pull/7' }) }
  const drawn = (s: Session) => sessionView(s, NOW, 0).prs.drawn.map(d => d.pr.ref)

  const mine = hostOf(found)
  await fetchPrs(mine.host, true)
  expect([mine.state().prViews.branchRef, drawn(mine.state())]).toEqual([BRANCH_PR, [BRANCH_PR]])

  const theirs = hostOf(found, emptySession(), { author: 'pat' })
  await fetchPrs(theirs.host, true)
  expect([theirs.state().prViews.branchRef, drawn(theirs.state())]).toEqual([null, []])
})

const FOUND = { exitCode: 0, stderr: '', stdout: JSON.stringify({ url: 'https://github.com/acme/app/pull/7' }) }

test('a newly found branch PR stays off the tab until a read says who wrote it', async () => {
  const { host, state } = hostOf(FOUND, emptySession(), { author: 'pat', isReadFailing: true })
  await fetchPrs(host, true)
  expect(state().prViews.branchRef).toBeNull()
})

test('a branch PR the session made stays on the tab whoever GitHub says wrote it', async () => {
  const base = emptySession()
  const start: Session = { ...base, ledger: { ...base.ledger, madePrs: [BRANCH_PR] } }
  const { host, state } = hostOf(FOUND, start, { author: 'bot' })
  await fetchPrs(host, true)
  expect(state().prViews.branchRef).toBe(BRANCH_PR)
  expect(sessionView(state(), NOW, 0).prs.drawn.map(d => d.pr.ref)).toEqual([BRANCH_PR])
})

test('a linked number GitHub has no PR for leaves the tab with no unread row, unless the session made it', async () => {
  const base = emptySession()
  const ledger = { ...base.ledger, prs: ['acme/app#4521', 'acme/app#1', 'acme/app#9'], madePrs: ['acme/app#9'] }
  const { host, state } = hostOf(
    { exitCode: 1, stderr: NO_BRANCH_ANSWERS['a branch with no PR'] },
    { ...base, ledger },
    {
      noPrs: ['4521', '9'],
    },
  )
  await fetchPrs(host, true)
  expect(state().ledger.prs).toEqual(['acme/app#1', 'acme/app#9'])
  expect(state().prViews.unread ?? {}).toEqual({ 'acme/app#9': 'not found on GitHub, or no access to acme/app' })
})
