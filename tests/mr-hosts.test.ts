import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { NO_PR_SHARED } from '../core/domain/pr-fetch'
import { fetchPrs, rerunRun, untriedPrs } from '../core/runtime/host-prs'
import { emptySession } from '../core/view/session-files'
import type { Ledger, Session } from '../types'

const NOW = Date.parse('2026-12-08T12:00:00Z')
const DEFAULT = 'gitlab.com/group/project!1'
const CONFIGURED = 'Git.example.org:8443/group/project!2'
const ELSEWHERE = 'code.example.net/group/project!3'

const GLAB_CONFIG = 'hosts:\n    gitlab.com:\n    git.example.org:\n'

function hostWith(ledger: Partial<Ledger>, { glab = 'glab' as string | null, hostsCode = 0 } = {}) {
  let state: Session = { ...emptySession(), ledger: { ...emptySession().ledger, ...ledger } }
  const runs: string[][] = []
  const host: Parameters<typeof fetchPrs<Session>>[0] = {
    now: () => NOW,
    read: async () => state,
    update: async change => (state = await change(state)),
    gh: {
      shared: { read: async () => NO_PR_SHARED, write: async () => undefined },
      find: async () => 'gh',
      forget: () => {},
      run: (_s, bin) => async args => {
        if (bin === 'sh') return { exitCode: hostsCode, stdout: hostsCode === 0 ? GLAB_CONFIG : '', stderr: '' }
        runs.push([bin, ...args])
        return { exitCode: 1, stdout: '', stderr: 'HTTP 500' }
      },
      noteMissing: () => {},
    },
    glab: { find: async () => glab, forget: () => {} },
  }
  const askedHosts = () => runs.map(args => args[args.indexOf('--hostname') + 1])
  return { host, state: () => state, runs, askedHosts }
}

test('merge requests are read only on gitlab.com and the hosts glab is set up for, and a link elsewhere leaves the tab', async () => {
  const { host, state, askedHosts } = hostWith({ prs: [DEFAULT, CONFIGURED, ELSEWHERE] })
  await fetchPrs(host, false, true)

  expect(askedHosts()).toEqual(['gitlab.com', 'Git.example.org'])
  expect(state().ledger.prs).toEqual([DEFAULT, CONFIGURED])
})

test('a merge request on another host that the session made or the agent ranked stays, with why it was not read', async () => {
  const ranked = 'code.example.net/group/project!4'
  const { host, state, runs } = hostWith({
    prs: [ELSEWHERE],
    madePrs: [ELSEWHERE],
    prOrder: { refs: [ranked], label: null, why: null, statuses: null, dismissed: [], by: 'Claude', at: 0 },
  })
  await fetchPrs(host, false, true)

  expect(runs).toEqual([])
  expect(state().prViews.unread).toEqual({
    [ELSEWHERE]: 'glab is not set up for code.example.net',
    [ranked]: 'glab is not set up for code.example.net',
  })
  expect(untriedPrs(state())).toEqual([])
})

test('a link to a merge request on another host asks for no glab', async () => {
  const { host, state, runs } = hostWith({ prs: [ELSEWHERE] }, { glab: null })
  await fetchPrs(host, false)

  expect(runs).toEqual([])
  expect(state().prViews.isGlabMissing ?? false).toBe(false)
  expect(state().ledger.prs).toEqual([])
})

test("when glab's hosts cannot be read, a link on another host stays on the tab and is not asked for", async () => {
  const { host, state, runs } = hostWith({ prs: [CONFIGURED] }, { hostsCode: -2 })
  await fetchPrs(host, false)

  expect(runs).toEqual([])
  expect(state().ledger.prs).toEqual([CONFIGURED])
  expect(state().prViews.unread).toEqual({ [CONFIGURED]: "glab's hosts could not be read" })
})

test('Re-run retries a pipeline only on a host glab is set up for', async () => {
  const { host, askedHosts, runs } = hostWith({})
  const rerun = (repo: string) => rerunRun(host, { kind: 'rerun', repo, run: '77', name: 'CI' })

  expect(await rerun('code.example.net/group/project')).toBe('glab is not set up for code.example.net')
  expect(runs).toEqual([])
  await rerun('git.example.org/group/project')
  expect(askedHosts()).toEqual(['git.example.org'])
})
