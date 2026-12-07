import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { modCommandStore } from '../hooks/mod/mod-command-log'
import { w, world } from './hooks-world'

const PR_12_VIEW = JSON.stringify({
  number: 12,
  title: 'Linked work',
  url: 'https://github.com/acme/greet/pull/12',
  isDraft: false,
  state: 'OPEN',
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  statusCheckRollup: [],
})

for (const [label, reply] of [
  ['undefined', () => undefined],
  ['empty object', () => ({})],
  ['empty base string', () => ({ base: '', version: '2.1.333' })],
  [
    'throwing engine call',
    () => {
      throw new Error('unsupported')
    },
  ],
] as const) {
  test(`storeVersions shares PR views safely when session.version returns ${label}`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.engineVersion = reply
    w.ghAnswers.push(
      { match: argv => argv.includes('view') && argv.includes('12'), stdout: PR_12_VIEW },
      {
        match: argv => argv.includes('graphql'),
        stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } }),
      },
    )

    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await $.prompt.submit({ text: 'open the PR', wait: false, origin: { kind: 'composer' } })
    await $.turn.complete({
      answer: 'Opened https://github.com/acme/greet/pull/12.',
      durationMs: 5,
      isAborted: false,
      turnId: 't1',
      reason: 'answer',
    })
    await clock.settle()

    const refs = Object.keys(JSON.parse(w.stored.get('gh:shared') ?? '{"views":{}}').views)
    expect(refs).toEqual(['acme/greet#12'])
  })
}

test('modCommandStore cleans up its temp file with rm -f when mv fails', async () => {
  const calls: string[][] = []
  const store = modCommandStore(
    {
      stateEnv: async () => ({ XDG_STATE_HOME: '/tmp/state-test', HOME: '/tmp/home-test' }),
      exists: async () => false,
      read: async () => {
        throw new Error('missing')
      },
      write: async () => undefined,
      run: async argv => {
        calls.push(argv)
        if (argv[0] === 'mv') return { code: 1, stderr: 'disk full' }
        return { code: 0, stderr: '' }
      },
      now: async () => 1234,
      log: () => undefined,
    },
    'session-1',
  )

  await expect(store.update(log => ({ ...log, floor: 1234 }))).rejects.toThrow('mv exited 1: disk full')
  expect(calls.some(argv => argv[0] === 'rm' && argv[1] === '-f' && argv[3]?.endsWith('.tmp'))).toBe(true)
})
