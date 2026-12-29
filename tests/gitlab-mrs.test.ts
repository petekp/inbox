import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { gitPlaceIn, type Run } from '../core/domain/gh'
import { fetchFailureWords, fetchTracked, NO_PR_SHARED, type PrShared } from '../core/domain/pr-fetch'
import { namedPrs, prRefs } from '../core/domain/pr-refs'
import { readiness } from '../core/domain/prs'
import { runOf } from '../core/domain/pr-checks'
import { fetchPrs } from '../core/runtime/host-prs'
import { rerunArgs } from '../core/view/pr-press'
import { refreshProblem } from '../core/view/pr-refresh'
import { ghNoticeOf } from '../core/view/pr-rows'
import { checkActions } from '../core/view/pr-tab'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import type { Session } from '../types'

const NOW = Date.parse('2026-12-08T12:00:00Z')
const REF = 'gitlab.com/group/sub/project!12'
const HEAD = 'b2'

const note = (author: string, body: string, at: string, position: object | null = null) => ({
  author: { username: author },
  body,
  url: `https://gitlab.com/group/sub/project/-/merge_requests/12#note_${at}`,
  createdAt: at,
  system: false,
  position,
})

const discussion = (id: string, notes: ReturnType<typeof note>[], resolved = false) => ({
  id,
  resolvable: true,
  resolved,
  notes: { count: notes.length, nodes: notes.slice(0, 1) },
  last: { nodes: notes.slice(-1) },
})

const job = (name: string, status: string, allowFailure = false) => ({
  name,
  status,
  allowFailure,
  startedAt: '2026-12-08T11:00:00Z',
  finishedAt: '2026-12-08T11:05:00Z',
  webPath: `/group/sub/project/-/jobs/${name.length}`,
})

const mrNode = (more: object = {}) => ({
  iid: '12',
  title: 'Add the export',
  webUrl: 'https://gitlab.com/group/sub/project/-/merge_requests/12',
  draft: false,
  state: 'opened',
  targetBranch: 'main',
  conflicts: true,
  detailedMergeStatus: 'NOT_APPROVED',
  diffHeadSha: HEAD,
  mergeable: false,
  approvedBy: { nodes: [] },
  author: { username: 'me' },
  commits: { nodes: [{ committedDate: '2026-12-08T10:00:00Z' }] },
  headPipeline: {
    id: 'gid://gitlab/Ci::Pipeline/77',
    jobs: {
      nodes: [job('lint', 'FAILED'), job('docs', 'FAILED', true), job('deploy', 'CANCELED'), job('unit', 'SUCCESS')],
    },
  },
  discussions: {
    nodes: [
      discussion('d1', [
        note('rev', 'Rename this.', '2026-12-08T09:00:00Z', {
          filePath: 'a.go',
          newLine: 4,
          oldLine: null,
          diffRefs: { headSha: 'b1' },
        }),
      ]),
      discussion('d2', [
        note('rev', 'Why the new flag?', '2026-12-08T10:30:00Z'),
        note('me', 'For the export.', '2026-12-08T10:40:00Z'),
      ]),
      discussion('d3', [note('rev', 'Fixed already.', '2026-12-08T09:00:00Z')], true),
    ],
  },
  ...more,
})

const answer = (nodes: Record<string, object | null>, viewer: string | null = 'me') => ({
  exitCode: 0,
  stdout: JSON.stringify({ data: { viewer: viewer ? { username: viewer } : null, r0: nodes } }),
  stderr: '',
})

function glabStandIn(answers: { graphql?: ReturnType<typeof answer>; branch?: object[] } = {}) {
  const runs: string[][] = []
  const run = async (args: string[]) => {
    runs.push(args)
    if (args[1] === 'graphql') return answers.graphql ?? answer({ p0: mrNode() })
    if (args.includes('projects/:fullpath/merge_requests'))
      return { exitCode: 0, stdout: JSON.stringify(answers.branch ?? []), stderr: '' }
    return { exitCode: 1, stdout: '', stderr: `glab: unexpected run ${args.join(' ')}` }
  }
  return { run, runs }
}

const ask = { findsBranchPr: false, isPress: false }
const prState = { views: {}, branchRef: null, isFetching: false }

test('a GitLab merge request reads as a PR: its jobs are checks, its open discussions are threads, and its conflicts block it', async () => {
  const glab = glabStandIn()
  const fetched = await fetchTracked(
    { gh: null, glab: glab.run },
    prState,
    { prs: [REF], prOrder: null },
    ask,
    () => NOW,
  )
  const view = fetched.views[REF]

  expect(glab.runs[0]?.slice(0, 4)).toEqual(['api', 'graphql', '--hostname', 'gitlab.com'])
  expect(view).toMatchObject({
    number: 12,
    state: 'OPEN',
    mergeable: 'CONFLICTING',
    reviewDecision: 'REVIEW_REQUIRED',
    isYours: true,
  })
  expect(view?.checks.map(c => [c.name, c.bucket])).toEqual([
    ['lint', 'fail'],
    ['docs', 'pass'],
    ['deploy', 'cancelled'],
    ['unit', 'pass'],
  ])
  expect(view?.checks[0]).toMatchObject({ url: 'https://gitlab.com/group/sub/project/-/jobs/4', run: '77' })
  expect(view?.threads.map(t => [t.id, t.path, t.isOutdated, t.isWaiting])).toEqual([
    ['d1', 'a.go', true, true],
    ['d2', '', false, false],
  ])
})

test('a merge request GitLab does not return keeps a reason, and a glab with no sign-in is noted', async () => {
  const glab = glabStandIn({ graphql: answer({ p0: null }, null) })
  const fetched = await fetchTracked(
    { gh: null, glab: glab.run },
    prState,
    { prs: [REF], prOrder: null },
    ask,
    () => NOW,
  )

  expect(fetched.unread[REF]).toBe('not found on GitLab, or no access to group/sub/project')
  expect(fetched.isGlabSignedOut).toBe(true)
})

function hostOf(
  start: Session,
  tools: { gh: string | null; glab: string | null },
  glab = glabStandIn(),
  limit: PrShared['limit'] = null,
) {
  let state = start
  const ghMissing: boolean[] = []
  const written: PrShared[] = []
  const host: Parameters<typeof fetchPrs<Session>>[0] = {
    now: () => NOW,
    read: async () => state,
    update: async change => (state = await change(state)),
    gh: {
      shared: {
        read: async () => ({ ...NO_PR_SHARED, limit }),
        write: async change => void written.push(change({ ...NO_PR_SHARED, limit })),
      },
      find: async () => tools.gh,
      forget: () => {},
      run: (_s, bin) =>
        bin === 'glab' ? glab.run : async () => ({ exitCode: 1, stdout: '', stderr: 'gh: not expected' }),
      noteMissing: isMissing => ghMissing.push(isMissing),
    },
    glab: { find: async () => tools.glab, forget: () => {} },
  }
  return { host, state: () => state, ghMissing, glab, written }
}

const inGitlab = (s: Session = emptySession()): Session => ({
  ...s,
  place: { folder: '/p', branch: 'feature', repo: 'gitlab.com/group/sub/project' },
})

test('in a GitLab repository with no glab, the PRs tab says glab is missing, never gh', async () => {
  const { host, state, ghMissing } = hostOf(inGitlab(), { gh: null, glab: null })
  await fetchPrs(host, true)
  const view = sessionView(state(), NOW, 0)

  expect(ghMissing).toEqual([false])
  expect(ghNoticeOf(view.prs.gh)?.text).toBe(
    'The inbox could not find glab. It needs glab to read your merge requests.',
  )
  expect(refreshProblem({ ...state().prViews, isGhMissing: false }, state().ledger)).toBe('glab was not found')
})

test("in a GitLab repository, the branch's merge request is found through glab and read", async () => {
  const glab = glabStandIn({ branch: [{ web_url: 'https://gitlab.com/group/sub/project/-/merge_requests/12' }] })
  const { host, state } = hostOf(inGitlab(), { gh: null, glab: 'glab' }, glab)
  await fetchPrs(host, true)

  expect(state().prViews.branchRef).toBe(REF)
  expect(state().prViews.views[REF]?.title).toBe('Add the export')
  expect(state().prViews.isGlabMissing).toBeUndefined()
})

test("GitHub's limit stops GitHub reads but not GitLab ones", async () => {
  const limit = { kind: 'limit' as const, at: NOW - 1000, resetsAt: NOW + 60_000 }
  const s = { ...emptySession(), ledger: { ...emptySession().ledger, prs: ['acme/app#3', REF] } }
  const { host, state, glab, written } = hostOf(s, { gh: 'gh', glab: 'glab' }, glabStandIn(), limit)
  await fetchPrs(host, false)

  expect(glab.runs).toHaveLength(1)
  expect(written.at(-1)?.limit).toEqual(limit)
  expect(state().prViews.views[REF]?.number).toBe(12)
  expect(state().prViews.failure).toEqual(limit)
  expect(state().prViews.unread?.['acme/app#3']).toBe(fetchFailureWords(limit))
})

test('GitLab links and mentions name merge requests, with nested groups, beside GitHub PRs', () => {
  const text = 'See https://gitlab.example.com:8443/a/b/c/-/merge_requests/7 and https://github.com/acme/app/pull/3.'
  expect(prRefs(text)).toEqual(['gitlab.example.com:8443/a/b/c!7', 'acme/app#3'])
  expect(namedPrs('Review group/sub/project!12 next', [], 'gitlab.com/group/sub/project')).toEqual([REF])
  expect(namedPrs('The merge request !12 is ready, and #3 too', [], 'gitlab.com/group/sub/project')).toEqual([REF])
  expect(namedPrs('merge gitlab.com/group/sub/project!12', [], null)).toEqual([REF])
  expect(namedPrs('MR #12 is ready, and Mr #4 won', [], 'acme/app')).toEqual([])
  expect(namedPrs('MR !12 is ready', [], 'gitlab.com/group/sub/project')).toEqual([REF])
  expect(namedPrs('Built 1.2.3/build/output!4 and a.b/c/d!7', [], 'acme/app')).toEqual([])
  expect(namedPrs('Review git.example.org/grp/app!3', ['git.example.org:8443/grp/lib!1'], null)).toEqual([
    'git.example.org:8443/grp/app!3',
  ])
})

const GLAB_CONFIG = [
  'hosts:',
  '    gitlab.com:',
  '    git.example.org:',
  '        ssh_host: ssh.example.org',
  'aliases:',
].join('\n')

const gitIn =
  (listed: string): Run =>
  async args => ({
    code: 0,
    stdout:
      args[0] === 'sh'
        ? GLAB_CONFIG
        : args[0] === 'ssh'
          ? `user git\nhostname ${args[2] === 'gitlab-work' ? 'gitlab.com' : args[2]}\nport 22\n`
          : args.includes('-v')
            ? listed
            : 'main\n',
    stderr: '',
  })

test('the folder takes the GitLab remote glab would pick, with a nested group path', async () => {
  const listed = 'origin\tgit@gitlab.com:group/sub/project.git (fetch)\nother\thttps://example.com/x/y.git (fetch)\n'
  expect(await gitPlaceIn(gitIn(listed), '/p')).toMatchObject({ branch: 'main', repo: 'gitlab.com/group/sub/project' })
})

test('a GitHub remote comes before a GitLab one, and another host counts only when glab or ssh puts it on a known one', async () => {
  const both = 'origin\tgit@github.com:me/app.git (fetch)\nupstream\thttps://gitlab.com/grp/app.git (fetch)\n'
  const configured = 'origin\thttps://git.example.org:8443/grp/app.git (fetch)\n'
  const bySsh = 'origin\tgit@ssh.example.org:grp/app.git (fetch)\n'
  const unknown = 'origin\thttps://code.example.net/grp/app.git (fetch)\n'
  const sshAlias = 'origin\tgit@gitlab-work:team/app.git (fetch)\n'
  const unknownSsh = 'origin\tgit@work-box:team/app.git (fetch)\n'

  expect((await gitPlaceIn(gitIn(both), '/p')).repo).toBe('me/app')
  expect((await gitPlaceIn(gitIn(configured), '/p')).repo).toBe('git.example.org:8443/grp/app')
  expect((await gitPlaceIn(gitIn(bySsh), '/p')).repo).toBe('git.example.org/grp/app')
  expect((await gitPlaceIn(gitIn(unknown), '/p')).repo).toBeNull()
  expect((await gitPlaceIn(gitIn(sshAlias), '/p')).repo).toBe('gitlab.com/team/app')
  expect((await gitPlaceIn(gitIn(unknownSsh), '/p')).repo).toBeNull()
})

test('a merge request reads every page of its discussions, and a merge status nothing else shows blocks it on whoever clears it', async () => {
  const later = discussion('d9', [note('rev', 'One more thing.', '2026-12-08T10:50:00Z')])
  const first = mrNode({
    conflicts: false,
    detailedMergeStatus: 'NEED_REBASE',
    headPipeline: null,
    discussions: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, nodes: [] },
  })
  const runs: string[][] = []
  const run = async (args: string[]) => {
    runs.push(args)
    const isLaterPage = args.some(a => a.includes('after: "c1"'))
    const page = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [later] }
    return isLaterPage
      ? {
          exitCode: 0,
          stdout: JSON.stringify({ data: { project: { mergeRequest: { discussions: page } } } }),
          stderr: '',
        }
      : answer({ p0: first })
  }
  const fetched = await fetchTracked({ gh: null, glab: run }, prState, { prs: [REF], prOrder: null }, ask, () => NOW)
  const view = fetched.views[REF]
  if (!view) throw new Error('the merge request has no view')

  expect(runs).toHaveLength(2)
  expect(view.threads.map(t => t.id)).toEqual(['d9'])
  expect(view.mergeBlocker).toEqual({ text: 'needs a rebase', isOnPerson: true })
  expect(readiness({ ...view, threads: [], reviewDecision: '' }).text).toBe('Blocked: needs a rebase')
  const locked = {
    ...view,
    threads: [],
    reviewDecision: '',
    mergeBlocker: { text: 'changes locked paths', isOnPerson: false },
  }
  expect(readiness(locked).text).toBe('Waiting: changes locked paths')
})

const readOne = async (run: (args: string[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>) => {
  const fetched = await fetchTracked({ gh: null, glab: run }, prState, { prs: [REF], prOrder: null }, ask, () => NOW)
  const view = fetched.views[REF]
  if (!view) throw new Error('the merge request has no view')
  return view
}

const quiet = { conflicts: false, detailedMergeStatus: 'MERGEABLE', mergeable: true, discussions: { nodes: [] } }

test('a merge request reads every page of its pipeline jobs, so a failing job past the first page blocks it and offers Fix', async () => {
  const pipeline = 'gid://gitlab/Ci::Pipeline/77'
  const passing = Array.from({ length: 100 }, (_, n) => job(`unit ${n}`, 'SUCCESS'))
  const first = mrNode({
    ...quiet,
    headPipeline: { id: pipeline, jobs: { pageInfo: { hasNextPage: true, endCursor: 'j1' }, nodes: passing } },
  })
  const laterPageFrom = (id: string) => async (args: string[]) => {
    if (!args.some(a => a.includes('after: "j1"'))) return answer({ p0: first })
    const jobs = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [job('e2e', 'FAILED')] }
    const data = { project: { mergeRequest: { headPipeline: { id, jobs } } } }
    return { exitCode: 0, stdout: JSON.stringify({ data }), stderr: '' }
  }
  const view = await readOne(laterPageFrom(pipeline))
  const failing = view.checks.find(c => c.bucket === 'fail')
  if (!failing) throw new Error('the failing job is not a check')
  const presses = { lastActions: {}, turns: { turnsStarted: 0, turnsApplied: 0 }, now: 0 }

  expect(view.checks).toHaveLength(101)
  expect(failing.name).toBe('e2e')
  expect(readiness(view).text).toBe('Blocked: 1 failing check')
  expect(checkActions(view, failing, presses).actions.map(a => a.press.action)).toContain('check-fix')
  expect((await readOne(laterPageFrom('gid://gitlab/Ci::Pipeline/78'))).checks).toHaveLength(100)
})

test('while GitLab has not checked the merge status, requested changes count and a merge request GitLab cannot merge is not ready', async () => {
  const unchecked = (more: object) =>
    readOne(
      glabStandIn({
        graphql: answer({ p0: mrNode({ ...quiet, headPipeline: null, detailedMergeStatus: 'UNCHECKED', ...more }) }),
      }).run,
    )
  const reviewer = (reviewState: string) => ({ mergeRequestInteraction: { reviewState } })
  const approvedByAnn = { approvedBy: { nodes: [{ username: 'ann' }] } }

  const changes = await unchecked({
    ...approvedByAnn,
    reviewers: { nodes: [reviewer('APPROVED'), reviewer('REQUESTED_CHANGES')] },
  })
  expect(changes.reviewDecision).toBe('CHANGES_REQUESTED')
  expect(readiness(changes).status).toBe('waiting')
  expect(readiness(await unchecked({})).status).toBe('ready')
  expect(readiness(await unchecked({ ...approvedByAnn })).text).toBe(
    'Ready to merge: approved, no checks ran, no threads waiting on you',
  )
  expect(readiness(await unchecked({ mergeable: false })).text).toBe(
    'Waiting: GitLab is still checking whether it can merge',
  )
  expect(readiness(await unchecked({ ...approvedByAnn, mergeable: false })).status).toBe('waiting')
  expect(readiness(await unchecked({ mergeable: false, draft: true })).text).toBe('Draft')
  expect(readiness(await unchecked({ detailedMergeStatus: 'NOT_APPROVED', mergeable: false })).text).toBe(
    'Waiting: needs approval',
  )
})

test('on GitLab Free, a mergeable merge request nobody approved reads Ready to merge', async () => {
  const free = mrNode({
    ...quiet,
    headPipeline: null,
    approvedBy: { nodes: [] },
    reviewers: { nodes: [] },
  })
  const view = await readOne(glabStandIn({ graphql: answer({ p0: free }) }).run)

  expect(view.reviewDecision).toBe('')
  expect(readiness(view).text).toBe('Ready to merge, no checks ran, no threads waiting on you')
})

test('Re-run on a GitLab job retries its pipeline through glab, in the project that ran it', () => {
  const run = runOf({
    name: 'deploy',
    bucket: 'cancelled',
    url: 'https://gitlab.com/forks/project/-/jobs/9',
    run: '77',
  })
  expect(run).toEqual({ repo: 'gitlab.com/forks/project', run: '77' })
  expect(rerunArgs({ kind: 'rerun', repo: 'gitlab.com/forks/project', run: '77', name: 'CI' })).toEqual([
    'api',
    '--hostname',
    'gitlab.com',
    '-X',
    'POST',
    'projects/forks%2Fproject/pipelines/77/retry',
  ])
  expect(rerunArgs({ kind: 'rerun', repo: 'gitlab.example.com:8443/a/b', run: '5', name: 'CI' }).slice(0, 3)).toEqual([
    'api',
    '--hostname',
    'gitlab.example.com',
  ])
})
