import { expect, test } from 'bun:test'

import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { buildScopedView } from '../../core/view/scoped-view'
import { drawAllScreen } from '../src/draw-all'
import { RowClock } from '../src/row-clock'

const PAGE = 'https://github.com/acme/app/pull/7'

function sessionWithPr(url: string): SessionSummary {
  return {
    ...{ format: 1, sessionKey: sessionKeyOf('herdr', 'local', 's1'), sessionId: 's1', provider: 'herdr' },
    ...{ client: 'herdr', host: 'local', name: 's1', project: '/repo/app', agent: 'Claude', role: 'standalone' },
    ...{ explicitParentKey: null, nativeParentKey: null, state: 'waiting', writtenAt: 1_000, pid: 1 },
    ...{ goal: null, head: null, isTurnRunning: false, isStopped: false, stopReason: null },
    ...{ counts: { needsYou: 0, findings: 0, prs: 1 }, asks: [], findings: [] },
    prs: [
      {
        ...{ ref: 'acme/app#7', url, number: 7, title: 'Name the release', status: 'Needs review' },
        ...{ tone: 'notice', isBranchOwner: true, updatedAt: 150, actions: [], headSha: 'a1', needsYou: true },
      },
    ],
    ...{ delegates: [], unreachableSince: null, unreachableWhy: null },
    capabilities: { canFocus: false, remoteActions: [] },
  }
}

const openedBy = (url: string) =>
  [
    ...drawAllScreen({
      view: buildScopedView({ summaries: [sessionWithPr(url)], scope: { kind: 'all' } }),
      selectedKey: null,
      expandedFolds: new Set(),
      clock: new RowClock(10_000),
      lookup: () => undefined,
    }).actions.values(),
  ].flatMap(a => (a.opens ?? []).flatMap(e => (e.kind === 'open' ? [e.target] : [])))

test("Open PR on the All page opens a page on the PR's own host, else the PR's own page", () => {
  expect(openedBy(`${PAGE}/files`)).toEqual([`${PAGE}/files`])
  for (const url of ['https://other.example.com/x', 'notes://open', '/work/notes.md', ''])
    expect(openedBy(url)).toEqual([PAGE])
})
