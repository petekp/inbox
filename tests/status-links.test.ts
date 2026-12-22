import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { demoSession } from '../core/view/demo'
import { prMarkId } from '../core/view/pr-rows'
import { sessionView } from '../core/view/session-view'
import { statusKeyPlan } from '../core/view/status-keys'
import type { LinkTargets } from '../core/view/status-links'
import { statusPage } from '../core/view/status-page'
import type { StatusRow } from '../core/view/status-page'
import type { Finding, SessionStatus } from '../types'
import { after } from './status-helpers'

const NOW = 1_000_000
const REF = 'acme/visor#31'

const openPr = (ref = REF) => ({ id: prMarkId(ref), ref, number: 31, title: 'Add pinch-to-dismiss to glances' })

const finding = (id: string, title: string): Finding => ({ id, kind: 'issue', title, detail: '', path: null, at: NOW })

const targets = (over: Partial<LinkTargets> = {}): LinkTargets => ({
  prs: [openPr()],
  knownPrs: [REF],
  findings: [],
  repo: null,
  ...over,
})

function pageOf(overview: SessionStatus, over: Partial<LinkTargets> = {}, collapsed: string[] = []) {
  const s = demoSession(NOW, 'Claude')

  return statusPage({ ledger: { overview, items: [] }, presence: s.presence }, NOW, undefined, collapsed, targets(over))
}

const linksIn = (rows: readonly StatusRow[]) =>
  rows.flatMap(r =>
    r.kind === 'link' ? [{ text: r.text, keys: statusKeyPlan(r).map(k => ({ label: k.label, press: k.press })) }] : [],
  )

const PR_LINK = {
  text: '#31 Add pinch-to-dismiss to glances',
  keys: [{ label: 'View PR', press: { action: 'show-row', tab: 'prs', id: prMarkId(REF) } }],
}

describe('a PR that Status work names', () => {
  test('hangs under open work with a button that opens it, and leaves done work alone', () => {
    const open = after(null, 'NEW: waits-on-other | Pinch | #31 is in review', 10)
    expect(linksIn(pageOf(open).rows)).toEqual([PR_LINK])
    const done = after(open, 'NEW: working | Snooze | building it\nDONE: s1 | #31 is merged', 20)
    expect(linksIn(pageOf(done).rows)).toEqual([])
  })

  test('shows only while the PRs tab draws the PR open', () => {
    const open = after(null, 'NEW: waits-on-other | Pinch | #31 is in review', 10)
    expect(linksIn(pageOf(open, { prs: [] }).rows)).toEqual([])
  })

  test('draws once when a milestone and the subject under it both name it', () => {
    const start = after(null, 'NEW: working | Pinch | #31 is in review', 10)
    const goal = after(start, 'GOAL: Pinch ships | working Pinch reviewed; queued Beta out', 20)
    const both = after(goal, 'SERVES: s1 | m1\nMILESTONE: m1 | working | waits on #31', 30)
    const milestones = pageOf(both).goal?.milestones ?? []
    expect(milestones.flatMap(m => linksIn(m.rows))).toEqual([PR_LINK])
  })

  test('reads View merge request on GitLab', () => {
    const ref = 'gitlab.com/acme/visor!31'
    const open = after(null, 'NEW: waits-on-other | Pinch | !31 is in review', 10)
    const links = linksIn(pageOf(open, { prs: [openPr(ref)], knownPrs: [ref] }).rows)
    expect(links.map(l => l.keys.map(k => k.label))).toEqual([['View merge request']])
  })
})

test('a finding hangs under work named alike, and one shared word is not enough', () => {
  const open = after(null, 'NEW: working | Pinned glances drift | anchors re-read\nNEW: working | Glances | sorted', 10)
  const findings = [finding('f1', 'Pinned glances drift in a dim room')]
  expect(linksIn(pageOf(open, { prs: [], findings }).rows)).toEqual([
    {
      text: 'Pinned glances drift in a dim room',
      keys: [{ label: 'View finding', press: { action: 'show-row', tab: 'findings', id: 'f1' } }],
    },
  ])
})

test('the Status of a session with an open PR links to the row its PRs tab draws', () => {
  const v = sessionView(demoSession(NOW, 'Claude'), NOW, 0)
  const rows = [...v.statusPage.rows, ...(v.statusPage.goal?.milestones.flatMap(m => m.rows) ?? [])]
  expect(linksIn(rows)).toEqual([PR_LINK])
  expect(v.prs.drawn.map(d => d.pr.ref)).toContain(REF)
})
