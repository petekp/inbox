import { expect, test } from 'bun:test'

import type { SummaryPrMove } from '../../core/domain/pr-ask'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { buildScopedView } from '../../core/view/scoped-view'
import { drawAllScreen } from '../src/draw-all'
import { RowClock } from '../src/row-clock'

const PAGE = 'https://github.com/acme/app/pull/7'

const MERGE: SummaryPrMove = {
  press: { action: 'pr-merge', ref: 'acme/app#7' },
  label: 'Merge',
  emphasis: 'primary',
  hotkey: 'm',
}

function sessionWithPr(url: string): SessionSummary {
  return {
    ...{ format: 1, sessionKey: sessionKeyOf('herdr', 'local', 's1'), sessionId: 's1', provider: 'herdr' },
    ...{ client: 'herdr', host: 'local', name: 's1', project: '/repo/app', agent: 'Claude', role: 'standalone' },
    ...{ explicitParentKey: null, nativeParentKey: null, state: 'waiting', writtenAt: 1_000, pid: 1 },
    ...{ goal: null, head: null, isTurnRunning: false, isStopped: false, stopReason: null },
    ...{ counts: { needsYou: 1, findings: 0, prs: 0 }, findings: [], prs: [] },
    asks: [
      {
        ...{ id: 'pr:acme/app#7', kind: 'pr', title: 'Name the release', context: '#7 · 1 comment', at: 150 },
        ...{ options: [], rec: null, recReason: null, isDesignChoice: false, desktopOnly: false, holdsUp: [] },
        ...{ actions: [], pr: { refs: ['acme/app#7'], url, headSha: 'abc123', moves: [MERGE] } },
      },
    ],
    ...{ delegates: [], unreachableSince: null, unreachableWhy: null },
    capabilities: { canFocus: false, remoteActions: [] },
  }
}

const actionsOf = (url: string) => [
  ...drawAllScreen({
    view: buildScopedView({ summaries: [sessionWithPr(url)], scope: { kind: 'all' } }),
    selectedKey: null,
    expandedFolds: new Set(),
    clock: new RowClock(10_000),
    lookup: () => undefined,
  }).actions.values(),
]

const openedBy = (url: string) =>
  actionsOf(url).flatMap(a => (a.opens ?? []).flatMap(e => (e.kind === 'open' ? [e.target] : [])))

test("Open PR on the All page opens a page on the PR's own host, else the PR's own page", () => {
  expect(openedBy(`${PAGE}/files`)).toEqual([`${PAGE}/files`])
  for (const url of ['https://other.example.com/x', 'notes://open', '/work/notes.md', ''])
    expect(openedBy(url)).toEqual([PAGE])
})

test('Merge on the All page names the commit it was drawn for, as its host asks', () => {
  const merge = actionsOf(PAGE).find(a => a.press?.action === 'pr-merge')
  expect(merge?.preconditions).toContainEqual({ kind: 'pr-head-sha', ref: 'acme/app#7', sha: 'abc123' })
})
