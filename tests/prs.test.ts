import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { inPrOrder, commentLine, prNeedsYou, prompts, readableComment, readiness } from '../core/domain/prs'
import { namedPrs, prRefs } from '../core/domain/pr-refs'
import { githubRepoOf, gitPlaceIn } from '../core/domain/gh'
import { readPrNode } from '../core/domain/pr-query'
import { prNodeOf } from './gh-answers'
import { checkActions } from '../core/view/pr-tab'
import { checkRowText } from '../core/view/pr-rows'
import { endTurn } from '../core/runtime/session-turns'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { emptySession } from '../core/view/session-files'

const VIEW = JSON.stringify({
  number: 12,
  title: 'Add a greeting CLI',
  url: 'https://github.com/acme/greet/pull/12',
  isDraft: false,
  state: 'OPEN',
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  reviewDecision: 'CHANGES_REQUESTED',
  statusCheckRollup: [
    {
      __typename: 'CheckRun',
      name: 'lint',
      status: 'COMPLETED',
      conclusion: 'FAILURE',
      detailsUrl: 'https://github.com/acme/greet/runs/1',
      workflowName: 'CI',
      startedAt: '2026-10-08T09:00:00Z',
      completedAt: '2026-10-08T09:00:41Z',
    },
    { __typename: 'CheckRun', name: 'test', status: 'IN_PROGRESS', conclusion: '' },
    {
      __typename: 'StatusContext',
      context: 'deploy/preview',
      state: 'SUCCESS',
      targetUrl: 'https://preview.example.com',
    },
  ],
})

const THREADS = JSON.stringify({
  data: {
    viewer: { login: 'pat' },
    repository: {
      pullRequest: {
        reviewThreads: {
          nodes: [
            {
              id: 'T1',
              isResolved: false,
              isOutdated: false,
              path: 'bin/greet',
              line: 4,
              originalLine: 4,
              comments: {
                totalCount: 2,
                nodes: [
                  {
                    author: { login: 'pat' },
                    body: 'Names are not quoted on purpose.',
                    url: 'https://github.com/acme/greet/pull/12#r1',
                    createdAt: '2026-10-08T09:30:00Z',
                  },
                ],
              },
              last: {
                nodes: [
                  {
                    author: { login: 'sam' },
                    body: 'Quote the name.',
                    url: 'https://github.com/acme/greet/pull/12#r2',
                    createdAt: '2026-10-08T10:00:00Z',
                  },
                ],
              },
            },
            {
              id: 'T2',
              isResolved: true,
              isOutdated: false,
              path: 'README.md',
              line: 1,
              originalLine: 1,
              comments: { totalCount: 1, nodes: [{ author: { login: 'sam' }, body: 'Typo.', url: '' }] },
              last: { nodes: [{ author: { login: 'sam' }, body: '', url: '' }] },
            },
            {
              id: 'T4',
              isResolved: false,
              isOutdated: false,
              path: 'bin/greet',
              line: 2,
              originalLine: 2,
              comments: {
                totalCount: 1,
                nodes: [{ author: { login: 'pat' }, body: 'Why this reads argv first.', url: '' }],
              },
              last: { nodes: [{ author: { login: 'pat' }, body: '', url: '' }] },
            },
            {
              id: 'T3',
              isResolved: false,
              isOutdated: true,
              path: 'bin/greet',
              line: null,
              originalLine: 9,
              comments: {
                totalCount: 1,
                nodes: [{ author: { login: 'review-bot' }, body: 'Unused variable.', url: '' }],
              },
              last: { nodes: [{ author: { login: 'review-bot' }, body: '', url: '' }] },
            },
          ],
        },
      },
    },
  },
})

type ThreadsAnswer = {
  data: { viewer?: { login: string }; repository: { pullRequest: Parameters<typeof prNodeOf>[1] } }
}

/** The PR's view from `view`, as `gh pr view --json` prints it, and `threads`, as the one-PR threads query answered. */
function readPr(view: string, threads = THREADS) {
  const { data } = JSON.parse(threads) as ThreadsAnswer

  return readPrNode(
    'acme/greet#12',
    prNodeOf(JSON.parse(view), data.repository.pullRequest),
    data.viewer?.login,
    undefined,
    null,
  )
}

describe('prs', () => {
  test('a review comment reads without the HTML and badges review bots add', () => {
    const body =
      '**<sub><sub>![P1 Badge](https://img.shields.io/badge/P1-orange?style=flat)</sub></sub>  Guard the empty list**\n\n' +
      'An empty `Array<string>` reaches [the parser](https://example.com/parser).<!-- review state -->'
    expect(readableComment(body)).toBe(
      '**P1  Guard the empty list**\n\nAn empty `Array<string>` reaches [the parser](https://example.com/parser).',
    )
    expect(commentLine(body)).toBe('P1 Guard the empty list An empty Array<string> reaches the parser.')
    expect(commentLine('\x1b[31mred\x1b[0m text [link](https://example.com)')).toBe('red text link')
  })

  test('a PR press quotes each review comment line and clips a long comment', () => {
    const view = readPr(VIEW)
    const [thread] = readPr(VIEW).threads
    const long = { ...thread!, body: `First line\nSecond line ${'x'.repeat(3000)}`, reply: null }
    const message = prompts.address({ ...view, threads: [], isYours: true, wasSeenOpen: true, error: null }, [long])
    expect(message).toContain('> First line\n> Second line')
    expect(message).toContain('…[cut]')
    expect(message).not.toContain('x'.repeat(2100))
  })

  test('finds PR links once each', () => {
    expect(
      prRefs('see https://github.com/acme/greet/pull/12 and https://github.com/acme/greet/pull/12#r1, not /issues/3'),
    ).toEqual(['acme/greet#12'])
  })

  test('names PRs by link, by owner/repo#n and by a bare #n, which a known PR claims before the session repo', () => {
    const text = 'Merge #45 after acme/lib#7 and https://github.com/acme/web/pull/9, then #12; not C#3 or pull/5#r1'
    expect(namedPrs(text, ['other/greet#12'], 'acme/greet')).toEqual([
      'acme/greet#45',
      'acme/lib#7',
      'acme/web#9',
      'other/greet#12',
    ])
    expect(namedPrs('Merge #45?', [], null)).toEqual([])
    expect(namedPrs('Merge #12?', ['a/x#12', 'b/y#12'], 'acme/greet')).toEqual([])
  })

  test('names an untracked bare #n only after a PR word or in a list after one, and takes a PR link’s ref over its number', () => {
    expect(namedPrs('Use #333 or #000000 for the border? Option #1 or #2?', [], 'acme/greet')).toEqual([])
    expect(namedPrs('Review PR #12, #13 and #14', [], 'acme/greet')).toEqual([
      'acme/greet#12',
      'acme/greet#13',
      'acme/greet#14',
    ])
    expect(namedPrs('Merge [#12](https://github.com/other/x/pull/12)?', [], 'acme/greet')).toEqual(['other/x#12'])
  })

  test('a reply links a bare PR number in the session repo, but not one in code, a quote, an issue or another repo', () => {
    const reply = [
      'Opened PR #41 and merged #40, then https://github.com/other/lib/pull/3.',
      'Issue #39 stays open, and acme/greet#38 tracks it. The log named `PR #37` and printed:',
      '```',
      'PR #36',
      '```',
      '> PR #35 was the old one',
    ].join('\n')
    const linked = (repo: string | null) => {
      const s = { ...emptySession(), place: { folder: '/p', branch: 'main', repo } }
      return endTurn(CLAUDE_CODE, s, reply, false, 1).ledger.prs
    }
    expect(linked('acme/greet')).toEqual(['acme/greet#41', 'acme/greet#40'])
    expect(linked(null)).toEqual(['other/lib#3'])
  })

  test('a reply links a bare number after emphasis, a bracket, a colon or a PR verb, and in an indented fence links none', () => {
    const reply = [
      'Opened #44. See PR **#45** and the PR (#46).',
      'PRs: #47, #48. Pushed #49, updated #50, closed #51, created #52.',
      '- Logs:',
      '    ```',
      '    PR #36 failed',
      '    ```',
    ].join('\n')
    const s = { ...emptySession(), place: { folder: '/p', branch: 'main', repo: 'acme/greet' } }
    const numbers = endTurn(CLAUDE_CODE, s, reply, false, 1).ledger.prs.map(ref => ref.split('#')[1])
    expect(numbers).toEqual(['44', '45', '46', '47', '48', '49', '50', '51', '52'])
  })

  test('a bare number one tracked PR has names that PR, in any repo or casing, and links nothing new', () => {
    const base = emptySession()
    const s = {
      ...base,
      ledger: { ...base.ledger, prs: ['other/lib#57', 'acme/app#41'] },
      place: { folder: '/p', branch: 'main', repo: 'Acme/App' },
    }
    expect(endTurn(CLAUDE_CODE, s, 'PR #57 is green, and PR #41 too.', false, 1).ledger.prs).toEqual([
      'other/lib#57',
      'acme/app#41',
    ])
  })

  test('reads the repository of a GitHub remote in each URL form git takes, and none of another host', () => {
    for (const url of [
      'git@github.com:acme/greet.git',
      'https://github.com/acme/greet',
      'https://token@github.com/acme/greet.git',
      'ssh://git@github.com/acme/greet.git',
    ])
      expect(githubRepoOf(url)).toBe('acme/greet')
    expect(githubRepoOf('git@gitlab.com:acme/greet.git')).toBeNull()
  })

  test('takes the remote gh would pick, upstream before origin, and leaves the repository unknown when git cannot list them', async () => {
    const listed = 'origin\tgit@github.com:me/greet.git (fetch)\nupstream\thttps://github.com/acme/greet (fetch)\n'
    const ok = async (args: string[]) => ({ code: 0, stdout: args.includes('-v') ? listed : 'main\n', stderr: '' })
    expect(await gitPlaceIn(ok, '/p')).toEqual({
      branch: 'main',
      repo: 'acme/greet',
      remotePaths: ['me/greet', 'acme/greet'],
    })
    const failed = async () => ({ code: -2, stdout: '', stderr: '' })
    expect(await gitPlaceIn(failed, '/p')).toEqual({ branch: null, repo: undefined })
  })

  test('reads checks and open threads; threads where someone else spoke last block the merge', () => {
    const view = readPr(VIEW)
    expect(view.checks.map(c => [c.name, c.bucket])).toEqual([
      ['lint', 'fail'],
      ['test', 'pending'],
      ['deploy/preview', 'pass'],
    ])
    expect(view.checks.map(c => [c.workflow, c.startedAt, c.finishedAt])).toEqual([
      ['CI', Date.parse('2026-10-08T09:00:00Z'), Date.parse('2026-10-08T09:00:41Z')],
      [undefined, undefined, undefined],
      [undefined, undefined, undefined],
    ])
    const threads = readPr(VIEW).threads
    expect(threads[0]?.reply?.body).toBe('Quote the name.')
    expect(threads.map(t => t.at)).toEqual([Date.parse('2026-10-08T09:30:00Z'), null, null])
    expect(threads[0]?.reply?.at).toBe(Date.parse('2026-10-08T10:00:00Z'))
    expect(threads.map(t => [t.id, t.isWaiting, t.isLinesChanged, t.line])).toEqual([
      ['T1', true, false, 4],
      ['T4', false, false, 2],
      ['T3', true, true, 9],
    ])
    expect(readiness({ ...view, threads, isYours: true, wasSeenOpen: true, error: null }).text).toBe(
      'Blocked: 1 failing check, changes requested, 1 thread waiting on you',
    )
  })

  test('a check run again on the same commit reads as its latest run, so a passing re-run clears an earlier failure and a failing re-run keeps it', () => {
    const run = (name: string, conclusion: string, startedAt?: string, workflowName = 'CI') => ({
      __typename: 'CheckRun',
      name,
      workflowName,
      status: conclusion === '' ? 'QUEUED' : 'COMPLETED',
      conclusion,
      ...(startedAt ? { startedAt, completedAt: startedAt } : {}),
      detailsUrl: `https://github.com/acme/greet/actions/runs/${name}-${conclusion}`,
    })
    const viewWith = (rollup: object[]) => readPr(JSON.stringify({ ...JSON.parse(VIEW), statusCheckRollup: rollup }))
    const checks = (rollup: object[]) => viewWith(rollup).checks.map(c => [c.workflow, c.name, c.bucket])

    expect(
      checks([
        run('lint', 'CANCELLED', '2026-10-08T09:00:00Z'),
        run('lint', 'SUCCESS', '2026-10-08T09:05:00Z'),
        run('test', 'SUCCESS', '2026-10-08T09:01:00Z'),
        run('test', 'FAILURE', '2026-10-08T09:06:00Z'),
        run('lint', 'FAILURE', '2026-10-08T09:02:00Z', 'Nightly'),
      ]),
    ).toEqual([
      ['CI', 'lint', 'pass'],
      ['CI', 'test', 'fail'],
      ['Nightly', 'lint', 'fail'],
    ])
    expect(checks([run('lint', 'FAILURE', '2026-10-08T09:00:00Z'), run('lint', '')])).toEqual([
      ['CI', 'lint', 'pending'],
    ])
    const rerunPassed = viewWith([
      run('lint', 'FAILURE', '2026-10-08T09:00:00Z'),
      run('lint', 'SUCCESS', '2026-10-08T09:05:00Z'),
    ])
    expect(readiness({ ...rerunPassed, threads: [], isYours: true, wasSeenOpen: true, error: null }).text).toBe(
      'Waiting on the reviewer: changes requested',
    )
  })

  test('a cancelled check reads as cancelled, still blocks the merge, and offers Re-run in place of Fix only when GitHub Actions ran it and no failing check shares its run; one a failing check cancelled folds under it and waits on its Fix', () => {
    const run = (name: string, conclusion: string, detailsUrl: string) => ({
      __typename: 'CheckRun',
      name,
      workflowName: 'CI',
      status: 'COMPLETED',
      conclusion,
      startedAt: '2026-10-08T09:00:00Z',
      completedAt: '2026-10-08T09:03:02Z',
      detailsUrl,
    })
    const view = readPr(
      JSON.stringify({
        ...JSON.parse(VIEW),
        reviewDecision: '',
        statusCheckRollup: [
          run('lint', 'FAILURE', 'https://github.com/acme/greet/actions/runs/5/job/50'),
          run('unit', 'CANCELLED', 'https://github.com/acme/greet/actions/runs/5/job/51'),
          run('e2e', 'CANCELLED', 'https://github.com/acme/greet/actions/runs/6/job/60'),
          run('deploy', 'CANCELLED', 'https://ci.example.com/builds/7'),
        ],
      }),
    )
    const pr = { ...view, threads: [], isYours: true, wasSeenOpen: true, error: null }
    const presses = { lastActions: {}, turns: { turnsStarted: 0, turnsApplied: 0 }, now: 0 }
    const buttons = (name: string) =>
      checkActions(
        pr,
        pr.checks.find(c => c.name === name)!,
        presses,
      ).actions.map(a => [a.label, a.kind, a.hotkey ?? null])

    expect(pr.checks.map(c => [c.name, c.bucket])).toEqual([
      ['lint', 'fail'],
      ['unit', 'cancelled'],
      ['e2e', 'cancelled'],
      ['deploy', 'cancelled'],
    ])
    expect(readiness(pr).text).toBe('Blocked: 1 failing check, 2 cancelled checks')
    expect(checkRowText(pr, pr.checks[2]!, [])).toMatchObject({ meta: 'Cancelled after 3m 2s', fold: null })
    expect(checkRowText(pr, pr.checks[1]!, []).fold).toEqual({
      note: 'Stopped when CI / lint failed. Fixing that one runs this again.',
    })
    expect(buttons('lint')).toEqual([
      ['Fix', 'handoff', 'a'],
      ['Open log', 'local', 'o'],
    ])
    expect(buttons('e2e')).toEqual([
      ['Re-run', 'local', 'a'],
      ['Open log', 'local', 'o'],
    ])
    expect(buttons('unit')).toEqual([['Open log', 'local', 'o']])
    expect(buttons('deploy')).toEqual([['Open log', 'local', 'o']])
  })

  test('an outdated thread waits again when someone replies after the latest commit', () => {
    const outdated = (replyAt: string) =>
      JSON.stringify({
        data: {
          viewer: { login: 'pat' },
          repository: {
            pullRequest: {
              commits: { nodes: [{ commit: { committedDate: '2026-10-08T12:00:00Z' } }] },
              reviewThreads: {
                nodes: [
                  {
                    id: 'T5',
                    isResolved: false,
                    isOutdated: true,
                    path: 'bin/greet',
                    line: null,
                    originalLine: 3,
                    comments: {
                      totalCount: 2,
                      nodes: [{ author: { login: 'sam' }, body: 'Quote the name.', url: '' }],
                    },
                    last: {
                      nodes: [{ author: { login: 'sam' }, body: 'Still unquoted.', url: '', createdAt: replyAt }],
                    },
                  },
                ],
              },
            },
          },
        },
      })
    expect(readPr(VIEW, outdated('2026-10-08T11:00:00Z')).threads[0]?.isLinesChanged).toBe(true)
    expect(readPr(VIEW, outdated('2026-10-08T13:00:00Z')).threads[0]?.isLinesChanged).toBe(false)
  })

  test('a thread sent to Claude stops waiting on the person and waits on others; a failing check always waits', () => {
    const view = readPr(VIEW)
    const pr = {
      ...view,
      threads: readPr(VIEW).threads.slice(0, 1),
      isYours: true,
      wasSeenOpen: true,
      error: null,
    }
    const sent = () => true
    expect(prNeedsYou(pr, sent)).toBe(true)
    expect(readiness(pr, sent).text).toBe('Blocked: 1 failing check, changes requested')
    const onOthers = { ...pr, checks: pr.checks.filter(c => c.bucket !== 'fail'), reviewDecision: 'APPROVED' }
    expect(readiness(onOthers, sent)).toMatchObject({
      status: 'waiting',
      text: 'Waiting: 1 thread sent to Claude, 1 check running',
    })
    expect(readiness({ ...onOthers, checks: [], reviewDecision: 'REVIEW_REQUIRED' }, sent)).toMatchObject({
      status: 'waiting',
      text: 'Waiting: 1 thread sent to Claude, needs approval',
    })
    expect(readiness({ ...onOthers, checks: [], threads: [] }, sent)).toMatchObject({
      status: 'ready',
      text: 'Ready to merge: approved, no checks ran, no threads waiting on you',
      summary: 'Ready to merge',
    })
    const passed = onOthers.checks.map(c => ({ ...c, bucket: 'pass' as const }))
    expect(readiness({ ...onOthers, checks: passed, threads: [] }, sent).text).toBe(
      'Ready to merge: approved, checks pass, no threads waiting on you',
    )
    expect(readiness({ ...onOthers, checks: passed, threads: [], mergeable: 'UNKNOWN' }, sent)).toMatchObject({
      status: 'waiting',
      text: 'Waiting: GitHub is still checking for conflicts',
    })
  })

  test('PRs that wait on the person come first, then those waiting on others, then finished ones, newest first within each, and an order puts its open PRs first', () => {
    const view = readPr(VIEW)
    const base = {
      ...view,
      checks: [],
      threads: [],
      reviewDecision: 'APPROVED',
      isYours: true,
      wasSeenOpen: true,
      error: null,
    }
    const pr = (number: number, changes: Partial<typeof base>) => ({
      ...base,
      ...changes,
      number,
      ref: `acme/greet#${number}`,
    })
    const prs = [
      pr(9, { state: 'MERGED' }),
      pr(20, { reviewDecision: 'REVIEW_REQUIRED' }),
      pr(11, {}),
      pr(14, { mergeable: 'CONFLICTING' }),
      pr(15, {}),
      pr(13, { isDraft: true }),
    ]
    expect(inPrOrder(prs).map(p => p.number)).toEqual([14, 15, 11, 13, 20, 9])
    const ranked = ['acme/greet#9', 'acme/greet#20', 'acme/greet#13', 'acme/greet#11']
    expect(inPrOrder(prs, ranked).map(p => p.number)).toEqual([20, 13, 11, 14, 15, 9])
  })
})
