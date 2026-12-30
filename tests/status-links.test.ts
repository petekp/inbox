import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { closeFinding } from '../core/domain/ledger-close'
import { removeGoal, restoreGoal } from '../core/domain/status-goal-ops'
import { applyOps, applyStatus } from '../core/domain/status-ops'
import { statusRetry } from '../core/domain/status-retry'
import { upgradeStatus } from '../core/domain/status-upgrade'
import { appliedStatus } from '../core/runtime/session-status'
import { askAndWriteStatus, readForStatus } from '../core/runtime/status-records'
import { demoSession } from '../core/view/demo'
import { prMarkId } from '../core/view/pr-rows'
import { sessionView } from '../core/view/session-view'
import { statusKeyPlan } from '../core/view/status-keys'
import type { LinkTargets } from '../core/view/status-links'
import { statusPage } from '../core/view/status-page'
import type { StatusRow } from '../core/view/status-page'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { Finding, Item, Session, SessionStatus } from '../types'
import { fakeHost } from './session-fake-host'
import { after, askItem, NO_ASKS, opsOf } from './status-helpers'

const NOW = 1_000_000
const REF = 'acme/visor#31'

const openPr = (ref = REF) => ({
  id: prMarkId(ref),
  ref,
  number: 31,
  title: 'Add pinch-to-dismiss to glances',
  isDraft: false,
  line: {
    ref,
    number: '#31',
    title: 'Add pinch-to-dismiss to glances',
    state: { text: 'Needs approval', tone: 'muted' as const },
    open: null,
    opening: null,
    key: null,
  },
  isReviewSaid: false,
  isOnTab: true,
})

const finding = (id: string, title: string): Finding => ({ id, kind: 'issue', title, detail: '', path: null, at: NOW })

const targets = (over: Partial<LinkTargets> = {}): LinkTargets => ({
  prs: [openPr()],
  endedPrs: [],
  knownPrs: [REF],
  findings: [],
  repo: null,
  ...over,
})

function pageOf(overview: SessionStatus, over: Partial<LinkTargets> = {}, items: Item[] = []) {
  const s = demoSession(NOW, 'Claude')

  return statusPage({ ledger: { overview, items }, presence: s.presence }, NOW, undefined, targets(over))
}

const linksIn = (rows: readonly StatusRow[]) =>
  rows.flatMap(r =>
    r.kind === 'link'
      ? [
          {
            text: r.text,
            state: r.state?.text ?? null,
            keys: statusKeyPlan(r).map(k => ({ label: k.label, press: k.press })),
          },
        ]
      : [],
  )

const PR_LINK = {
  text: '#31 Add pinch-to-dismiss to glances',
  state: 'Needs approval',
  keys: [{ label: 'View PR', press: { action: 'show-row', tab: 'prs', id: prMarkId(REF) } }],
}

describe('a PR that Status work names', () => {
  test('hangs under open work with a button that opens it, and leaves done work alone', () => {
    const open = after(null, 'NEW: waits-on-other | Pinch | #31 is in review', 10)
    expect(linksIn(pageOf(open).rows)).toEqual([PR_LINK])
    const done = after(open, 'NEW: working | Snooze | building it\nDONE: s1 | #31 is merged', 20)
    expect(linksIn(pageOf(done).rows)).toEqual([])
    const goal = after(open, 'GOAL: Snooze ships | working Snooze built; queued Beta out\nSERVES: s1 | none', 30)
    expect(linksIn(pageOf({ ...goal, lastLookAt: 40 }).rows)).toEqual([PR_LINK])
  })

  test('shows only while the PRs tab draws the PR open', () => {
    const open = after(null, 'NEW: waits-on-other | Pinch | #31 is in review', 10)
    expect(linksIn(pageOf(open, { prs: [] }).rows)).toEqual([])
  })

  test('is not guessed from a number that counts something else, or that PRs in two repositories share', () => {
    const counted = after(null, 'NEW: working | Phase #31 | built after Option #31 won', 10)
    expect(linksIn(pageOf(counted).rows)).toEqual([])
    const shared = after(null, 'NEW: working | Pinch | #31 is in review', 10)
    expect(linksIn(pageOf(shared, { knownPrs: [REF, 'acme/site#31'] }).rows)).toEqual([])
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

const prsOf = (open: string[], ended: string[] = []) => ({
  open: open.map(ref => ({ ref, title: 'Add pinch-to-dismiss' })),
  ended: new Set(ended),
})

const afterWith = (last: SessionStatus | null, text: string, now: number, open: string[], ended: string[] = []) =>
  applyOps(last, opsOf(text), now, NO_ASKS, undefined, undefined, prsOf(open, ended))

describe('a PR that the Status call says work waits on', () => {
  const waiting = afterWith(null, 'NEW: waits-on-other | Pinch | in review\nLINK: #31 | Pinch', 10, [REF])

  test('hangs under that work with its state, though no text names it, and before a PR the text names', () => {
    expect(linksIn(pageOf(waiting).rows)).toEqual([PR_LINK])
    const other = { ...openPr('acme/visor#40'), number: 40, title: 'Snooze glances' }
    const both = afterWith(waiting, 'SET: s1 | waits-on-other | after #40', 20, [REF, other.ref])
    const prs = [other, openPr()]
    const shown = linksIn(pageOf(both, { prs, knownPrs: [REF, other.ref] }).rows).map(l => l.text)
    expect(shown).toEqual([PR_LINK.text, '#40 Snooze glances'])
  })

  test('links by its ref in any letter case or its number, and a line for a PR that is not open or for no known work changes nothing', () => {
    const byRef = afterWith(null, 'NEW: working | Pinch | built\nLINK: Acme/Visor#31 | s1', 10, [REF])
    expect([waiting.prSubjects, byRef.prSubjects]).toEqual([{ [REF]: ['s1'] }, { [REF]: ['s1'] }])
    const wrong = afterWith(null, 'NEW: working | Pinch | built\nLINK: #32 | s1\nLINK: #31 | s9', 10, [REF])
    expect(wrong.prSubjects).toEqual({})
  })

  test('leaves the work once the PR ended, also when the answer changes nothing, and stays while it is only untracked', () => {
    expect(afterWith(waiting, 'SET: s1 | working | next part', 20, [], [REF]).prSubjects).toEqual({})
    const unchanged = (ended: string[]) =>
      applyStatus(waiting, { kind: 'unchanged' }, 20, NO_ASKS, undefined, undefined, prsOf([], ended))
    expect([unchanged([REF])?.prSubjects, unchanged([])?.prSubjects]).toEqual([{}, { [REF]: ['s1'] }])
    expect(afterWith(waiting, 'SET: s1 | working | next part', 20, []).prSubjects).toEqual({ [REF]: ['s1'] })
  })

  test('moves with its work when that work merges into other work', () => {
    const merged = afterWith(waiting, 'NEW: working | Gestures | started\nDROP: s1 | one change | INTO Gestures', 20, [
      REF,
    ])
    expect(merged.prSubjects).toEqual({ [REF]: ['s2'] })
  })

  test('stays with a milestone through a revised goal, and through Remove goal and its Undo', () => {
    const goal = 'GOAL: Pinch ships | working Pinch reviewed; queued Beta out\nLINK: #31 | Pinch reviewed'
    const held = afterWith(null, `NEW: working | Pinch | built\n${goal}\nSERVES: s1 | Pinch reviewed`, 10, [REF])
    expect([held.prSubjects, held.askSubjects]).toEqual([{ [REF]: ['m1'] }, {}])
    const revision = 'GOAL: Pinch ships | working Pinch reviewed; queued Beta out; queued Store live'
    const revised = afterWith(held, revision, 20, [REF])
    const reviewed = revised.milestones.find(m => m.name === 'Pinch reviewed')
    expect(revised.prSubjects).toEqual({ [REF]: [reviewed?.id] })
    const intoNext = afterWith(held, 'DROP: m1 | part of the beta | INTO Beta out', 20, [REF])
    expect(intoNext.prSubjects).toEqual({ [REF]: ['m2'] })
    const removed = removeGoal(held, 30)
    expect([removed.prSubjects, restoreGoal(removed).prSubjects]).toEqual([{}, held.prSubjects])
    expect(upgradeStatus(removed)?.goalRemoved?.prSubjects).toEqual(held.prSubjects)
  })

  test('holds its milestone open past the DONE of its last work until the PR ends, and no next goal is asked for or set', () => {
    const start = 'NEW: working | Pinch | built\nGOAL: Pinch ships | done Pinch built; working Pinch reviewed'
    const goal = afterWith(null, `${start}\nSERVES: s1 | Pinch reviewed`, 10, [REF])
    const finish = 'DONE: s1 | pushed\nLINK: #31 | m2'
    const held = afterWith(goal, finish, 20, [REF])
    const reviewed = (o: SessionStatus | null) => o?.milestones.find(m => m.id === 'm2')?.status
    expect([reviewed(held), held.goal?.metAt]).toEqual(['working', null])
    expect(reviewed(afterWith(held, 'DONE: m2 | approved', 30, [REF]))).toBe('working')
    const next = 'NEW: working | Snooze | started\nGOAL: Snooze ships | working Snooze built; queued Snooze out'
    expect(afterWith(goal, `${finish}\n${next}`, 20, [REF]).goal?.text).toBe('Pinch ships')
    const input = { last: goal, asks: [], prs: prsOf([REF]).open, tasks: [], now: 20 }
    expect(statusRetry(input, '', 'reply')({ kind: 'ops', ops: opsOf(finish) }, finish)).toBeNull()
    const ended = applyStatus(held, { kind: 'unchanged' }, 40, NO_ASKS, undefined, undefined, prsOf([], [REF]))
    expect([reviewed(ended), ended?.goal?.metAt]).toEqual(['done', 40])
  })
})

describe('a draft PR', () => {
  const draft = { prs: [{ ...openPr(), isDraft: true }] }
  const linked = (status: string) =>
    afterWith(null, `NEW: ${status} | Pinch | colors left\nLINK: #31 | Pinch`, 10, [REF])

  test('has no line under linked work that waits on nothing, and a ready PR has one', () => {
    const working = linked('working')
    expect(linksIn(pageOf(working, draft).rows)).toEqual([])
    expect(linksIn(pageOf(working).rows)).toEqual([PR_LINK])
  })

  test('has its line under work that goes on when the text names it, linked or not', () => {
    const named = after(null, 'NEW: working | Pinch | pushed to #31', 10)
    const both = afterWith(linked('working'), 'SET: s1 | working | pushed to #31', 20, [REF])
    expect([named, both].map(o => linksIn(pageOf(o, draft).rows))).toEqual([[PR_LINK], [PR_LINK]])
  })

  test('has its line once the work waits on someone else, with no new link', () => {
    expect(linksIn(pageOf(linked('waits-on-other'), draft).rows)).toEqual([PR_LINK])
    const waits = afterWith(linked('working'), 'SET: s1 | waits-on-other | in review', 20, [REF])
    expect(linksIn(pageOf(waits, draft).rows)).toEqual([PR_LINK])
  })

  test('has its line under work an open ask holds up, and loses it once the ask closes', () => {
    const held = { ...linked('working'), askSubjects: { i1: ['s1'] } }
    expect(linksIn(pageOf(held, draft, [askItem('i1')]).rows)).toEqual([PR_LINK])
    expect(linksIn(pageOf(held, draft).rows)).toEqual([])
  })

  test('has its line under a milestone linked to it', () => {
    const goal = 'GOAL: Pinch ships | working Pinch reviewed; queued Beta out\nLINK: #31 | Pinch reviewed'
    const answer = `NEW: working | Pinch | built\n${goal}\nSERVES: s1 | Pinch reviewed`
    const page = pageOf(afterWith(null, answer, 10, [REF]), draft)
    expect((page.goal?.milestones ?? []).flatMap(m => linksIn(m.rows))).toEqual([PR_LINK])
  })
})

describe('a linked PR the session tracks only as the current branch’s', () => {
  const demo = demoSession(NOW, 'Claude')
  const pr = demo.prViews.views[REF]
  if (!pr) throw new Error('the demo has no PR')
  const overview = afterWith(null, 'NEW: working | Pinch | in review\nLINK: #31 | s1', 10, [REF])
  const onBranch: Session = {
    ...demo,
    ledger: { ...demo.ledger, items: [], prs: [], prOrder: null, overview },
    prViews: { ...demo.prViews, views: { [REF]: pr }, branchRef: REF },
  }
  const away: Session = { ...onBranch, prViews: { ...onBranch.prViews, views: {}, branchRef: null } }
  const settled = (text: string) => ({
    [prMarkId(REF)]: { kind: 'mark' as const, action: 'pr-dismiss', text, at: NOW, turnsStarted: 0 },
  })
  const linksAfter = (s: Session) =>
    appliedStatus(s, { kind: 'unchanged' }, s.presence.turnsApplied, NOW).ledger.overview?.prSubjects

  test('keeps its link through a switch to another branch and a Dismiss, and loses it once it merged or closed', () => {
    const kept = { [REF]: ['s1'] }
    const merged = { ...onBranch.prViews, views: { [REF]: { ...pr, state: 'MERGED' } } }
    expect([onBranch, away, { ...away, lastActions: settled('Dismissed') }].map(linksAfter)).toEqual([kept, kept, kept])
    expect(
      [
        { ...onBranch, prViews: merged },
        { ...away, lastActions: settled('Merged') },
        { ...away, lastActions: settled('Closed') },
      ].map(linksAfter),
    ).toEqual([{}, {}, {}])
  })

  test('is in the prompt the Status call sends, with the work that waits on it, until a fetch finds it merged', async () => {
    const exchange = {
      person: 'Go on',
      trigger: null,
      activity: [],
      reply: 'Done.',
      turn: onBranch.ledger.turn,
      press: null,
      screen: '',
      tasks: [],
    }
    const promptFor = async (s: Session) => {
      const prompts: string[] = []
      const { host } = fakeHost(async prompt => {
        prompts.push(prompt)
        return 'NO CHANGE\nGOAL: -'
      })
      await host.update(() => s)
      const call = { exchange: { kind: 'reply' as const, exchange }, ask: host.ask }
      await askAndWriteStatus(host, await readForStatus(host), call, [], s.presence.turnsApplied)
      return prompts.join()
    }
    const line = `${REF} | ${pr.title} | s1`
    const merged = { ...onBranch.prViews, views: { [REF]: { ...pr, state: 'MERGED' } } }
    expect(await promptFor(onBranch)).toContain(line)
    expect(await promptFor({ ...onBranch, prViews: merged })).not.toContain(line)
  })
})

test('a finding hangs under work named alike, and one shared word is not enough', () => {
  const open = after(null, 'NEW: working | Pinned glances drift | anchors re-read\nNEW: working | Glances | sorted', 10)
  const findings = [finding('f1', 'Pinned glances drift in a dim room')]
  expect(linksIn(pageOf(open, { prs: [], findings }).rows)).toEqual([
    {
      text: 'Pinned glances drift in a dim room',
      state: null,
      keys: [{ label: 'View finding', press: { action: 'show-row', tab: 'findings', id: 'f1' } }],
    },
  ])
  const vague = after(null, 'NEW: working | Fix tests | rerunning them', 10)
  const others = [finding('f1', 'Login test fix never landed'), finding('f2', 'Fix the release notes tests in CI')]
  expect(linksIn(pageOf(vague, { prs: [], findings: others }).rows)).toEqual([])
})

test('work that names more than two rows links to the first two, its PR first', () => {
  const open = after(null, 'NEW: working | Pinned glances drift | #31 is in review', 10)
  const findings = ['f1', 'f2', 'f3'].map(id => finding(id, `Pinned glances drift ${id}`))
  const pressed = linksIn(pageOf(open, { findings }).rows).map(l => l.keys[0]?.press)
  expect(pressed).toEqual([
    { action: 'show-row', tab: 'prs', id: prMarkId(REF) },
    { action: 'show-row', tab: 'findings', id: 'f1' },
  ])
})

test('the Status of a session with an open PR links to the row its PRs tab draws', () => {
  const v = sessionView(demoSession(NOW, 'Claude'), NOW, 0)
  const rows = [...v.statusPage.rows, ...(v.statusPage.goal?.milestones.flatMap(m => m.rows) ?? [])]
  expect(linksIn(rows)).toEqual([{ ...PR_LINK, state: 'Conflicts with main' }])
  expect(v.prs.drawn.map(d => d.pr.ref)).toContain(REF)
})

test('the Status of a session links to no merged PR and no closed finding', () => {
  const s = demoSession(NOW, 'Claude')
  const pr = s.prViews.views[REF]
  const [first] = s.ledger.findings
  if (!pr || !first) throw new Error('the demo has no PR or finding')
  const overview = after(null, `NEW: working | ${first.title} | #31 is in review`, 10)
  const linkedTabs = (session: typeof s) =>
    sessionView(session, NOW, SETTLED_MS, { ...NO_HOLDS, shownSince: 1 }).statusPage.rows.flatMap(r =>
      r.kind === 'link' ? [r.to.tab] : [],
    )
  const open = { ...s, ledger: { ...s.ledger, overview } }
  expect(linkedTabs(open)).toEqual(['prs', 'findings'])
  const merged = { ...s.prViews, views: { ...s.prViews.views, [REF]: { ...pr, state: 'MERGED' } } }
  expect(linkedTabs({ ...open, prViews: merged })).toEqual(['findings'])
  const ledger = closeFinding(open.ledger, first.id, { how: 'dismissed', outcome: 'dismissed' }, NOW)
  expect(linkedTabs({ ...open, ledger })).toEqual(['prs'])
})
