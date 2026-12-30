import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { Run } from '../core/domain/gh'
import type { SessionSummary } from '../core/domain/session-tree'
import { herdrTarget } from '../core/remote/herdr'
import { runningSessionReads } from '../core/remote/running-sessions'

const OWN = herdrTarget({ HC_TERMINAL_ID: 't9', HOME: '/home/person' })
const FOLDER = '/state/inbox/summaries'

const BILLING: SessionSummary = {
  ...{ format: 1, sessionKey: 'local:local:s1', sessionId: 's1', provider: 'local', client: 'claude-code' },
  ...{ host: 'local', name: 'shop', project: null, agent: 'Claude', role: 'standalone', explicitParentKey: null },
  ...{ nativeParentKey: null, state: 'running', writtenAt: 1, pid: 1, goal: null, head: null, isTurnRunning: true },
  ...{ isStopped: false, stopReason: null, counts: { needsYou: 0, findings: 0, prs: 0 }, asks: [], findings: [] },
  ...{ prs: [], delegates: [], unreachableSince: null, unreachableWhy: null },
  settled: ['q1'],
  capabilities: { canFocus: false, remoteActions: [] },
}

const answered = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: '' })

const reading = (elsewhere: object[] | null) => {
  const labelled = [
    { address: 't9', labels: {} },
    { address: 't1', labels: { 'inbox.session': 's1', 'inbox.title': 'Billing' } },
  ]
  const run: Run = async argv => {
    if (argv[0] === '/bin/sh' && argv[3] === 'hc') return answered({ result: { terminals: labelled } })
    if (argv.join(' ') === 'hc ls --json' && elsewhere) return answered({ terminals: elsewhere })
    return { code: 1, stdout: '', stderr: '' }
  }
  const files = {
    list: async () => ['claude-code-s1.json'],
    read: async (path: string) => (path === `${FOLDER}/claude-code-s1.json` ? JSON.stringify(BILLING) : null),
    livePids: async (pids: number[]) => new Set(pids),
  }

  return runningSessionReads(OWN, run, files, '/state/inbox')()
}

describe('the running sessions a row can name', () => {
  test('hold their tab, what was settled there, and the names on connected machines', async () => {
    const read = await reading([
      { address: 't1', where: 'Shop / Billing' },
      { address: 'studio/t4', where: 'Shop / Billing' },
    ])
    expect(read.map(({ key, names, settled }) => ({ key, name: names[0], settled }))).toEqual([
      { key: 's1', name: 'Billing', settled: ['q1'] },
      { key: 'studio/t4', name: 'Billing', settled: [] },
    ])
  })

  test('are none when nothing can list the connected machines', async () => {
    expect(await reading(null)).toEqual([])
  })
})
