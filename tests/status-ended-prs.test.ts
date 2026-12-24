import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { askAndWriteStatus, readForStatus } from '../core/runtime/status-records'
import { demoSession } from '../core/view/demo'
import { prMarkId } from '../core/view/pr-rows'
import { applyPrPress } from '../core/view/pr-tab'
import { sessionView } from '../core/view/session-view'
import { statusKeyPlan } from '../core/view/status-keys'
import { reduceUi } from '../core/view/ui-controller'
import { freshUi } from '../core/view/ui-controller-types'
import { withChild } from '../core/domain/status-children'
import type { Session, SessionStatus } from '../types'
import { fakeHost } from './session-fake-host'
import { after } from './status-helpers'
import { LOOK } from './ui-controller-helpers'

const NOW = 1_000_000
const REF = 'acme/visor#31'
const TITLE = 'Add pinch-to-dismiss to glances'

const demo = demoSession(NOW, 'Claude')
const pr = demo.prViews.views[REF]
if (!pr) throw new Error('the demo has no PR')

const linkedTo = (ids: string[], text = 'NEW: waits-on-other | Pinch | in review'): SessionStatus => ({
  ...after(null, text, 10),
  prSubjects: { [REF]: ids },
})

const sessionWith = (overview: SessionStatus, state: 'OPEN' | 'MERGED' | 'CLOSED'): Session => ({
  ...demo,
  lastActions: {},
  ledger: { ...demo.ledger, items: [], prOrder: null, overview },
  prViews: { ...demo.prViews, views: { [REF]: { ...pr, state } } },
})

const settledAs = (s: Session, text: string): Session => ({
  ...s,
  prViews: { ...s.prViews, views: {}, branchRef: null },
  ledger: { ...s.ledger, prs: [] },
  lastActions: {
    [prMarkId(REF)]: { kind: 'mark', action: 'pr-dismiss', text, prTitle: TITLE, at: NOW, turnsStarted: 0 },
  },
})

const prLines = (s: Session) => {
  const { statusPage } = sessionView(s, NOW, 0)
  const rows = [...statusPage.rows, ...(statusPage.goal?.milestones.flatMap(m => m.rows) ?? [])]

  return rows.flatMap(r => (r.kind === 'link' && r.to.tab === 'prs' ? [{ row: r, state: r.state?.text ?? null }] : []))
}

async function statusCall(s: Session, answers: string[], duringCall: (s: Session) => Session = x => x) {
  const prompts: string[] = []
  const { host } = fakeHost(async prompt => {
    prompts.push(prompt)
    await host.update(duringCall)
    return answers[prompts.length - 1] ?? null
  })
  await host.update(() => s)
  const exchange = {
    person: 'How do the glances look?',
    trigger: null,
    activity: [],
    reply: 'They look sharp.',
    turn: s.ledger.turn,
    press: null,
    screen: '',
    tasks: [],
  }
  const call = { exchange: { kind: 'reply' as const, exchange }, ask: host.ask }
  await askAndWriteStatus(host, await readForStatus(host), call, [], s.presence.turnsApplied)

  return { prompts, session: await host.read() }
}

const NOTHING_NEW = 'NO CHANGE\nGOAL: -'

describe('a linked PR that merged or closed', () => {
  test('says so on its line under the row, with a button that opens it on the Closed list', () => {
    const merged = sessionWith(linkedTo(['s1']), 'MERGED')
    expect(prLines(merged).map(l => [l.row.text, l.state])).toEqual([[`#31 ${TITLE}`, 'Merged']])
    expect(prLines(settledAs(merged, 'Closed')).map(l => [l.row.text, l.state])).toEqual([[`#31 ${TITLE}`, 'Closed']])
    const settled = settledAs(merged, 'Merged')
    const [line] = prLines(settled)
    if (!line) throw new Error('the merged PR has no line')
    const press = statusKeyPlan(line.row)[0]?.press
    if (press?.action !== 'show-row') throw new Error('the merged PR has no View button')
    const ui = freshUi(LOOK, 'overview')
    const event = { type: 'show-row', tab: press.tab, id: press.id, by: 'click' } as const
    const shown = reduceUi(ui, sessionView(settled, NOW, 0), event, NOW).ui
    expect([shown.tab, shown.unfolded]).toEqual(['prs', ['pr']])
  })

  test('is listed for one Status call, which asks once more for the row its answer leaves out, and then goes', async () => {
    const merged = sessionWith(linkedTo(['s1']), 'MERGED')
    const { prompts, session } = await statusCall(merged, [
      NOTHING_NEW,
      'SET: s1 | working | first part merged, second left\nNEW: working | Snooze | started',
    ])
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain(`${REF} | ${TITLE} | merged | s1`)
    expect(prompts[1]).toContain(`s1 Pinch, since ${REF} merged`)
    const overview = session.ledger.overview
    expect(overview?.subjects.map(s => [s.name, s.status, s.text])).toEqual([
      ['Pinch', 'working', 'first part merged, second left'],
    ])
    expect([overview?.prSubjects, prLines(session)]).toEqual([{}, []])
    const next = await statusCall(session, [NOTHING_NEW])
    expect(next.prompts).toHaveLength(1)
    expect(next.prompts[0]).not.toContain(REF)
  })

  test('is listed again for the next call when the second ask gets no answer', async () => {
    const { prompts, session } = await statusCall(sessionWith(linkedTo(['s1']), 'MERGED'), [NOTHING_NEW])
    expect(prompts).toHaveLength(2)
    expect(session.ledger.overview?.prSubjects).toEqual({ [REF]: ['s1'] })
    const next = await statusCall(session, ['DONE: s1 | merged\nGOAL: -'])
    expect(next.prompts[0]).toContain(`${REF} | ${TITLE} | merged | s1`)
    expect(next.session.ledger.overview?.prSubjects).toEqual({})
  })

  test('leaves its row open when neither answer names the row', async () => {
    const { session } = await statusCall(sessionWith(linkedTo(['s1']), 'CLOSED'), [NOTHING_NEW, 'NO CHANGE'])
    expect(session.ledger.overview?.subjects.map(s => s.status)).toEqual(['waits-on-other'])
  })

  test('asks for no second answer when the first closes the row, or for a milestone whose own work is open', async () => {
    const closed = await statusCall(sessionWith(linkedTo(['s1']), 'MERGED'), ['DONE: s1 | merged\nGOAL: -'])
    expect(closed.prompts).toHaveLength(1)
    const goal =
      'NEW: working | Pinch | built\nGOAL: Pinch ships | working Pinch live; queued Beta out\nSERVES: s1 | m1'
    const milestone = await statusCall(sessionWith(linkedTo(['m1'], goal), 'MERGED'), ['NO CHANGE'])
    expect(milestone.prompts).toHaveLength(1)
    expect(milestone.prompts[0]).toContain('merged | m1')
  })

  test('keeps its link for the next call when it merges while a call runs', async () => {
    const open = sessionWith(linkedTo(['s1']), 'OPEN')
    const merge = (s: Session): Session => ({
      ...s,
      prViews: { ...s.prViews, views: { [REF]: { ...pr, state: 'MERGED' } } },
    })
    const { session } = await statusCall(open, [NOTHING_NEW], merge)
    expect(session.ledger.overview?.prSubjects).toEqual({ [REF]: ['s1'] })
    expect(prLines(session).map(l => l.state)).toEqual(['Merged'])
    const next = await statusCall(session, ['DONE: s1 | merged\nGOAL: -'])
    expect(next.prompts[0]).toContain(`${REF} | ${TITLE} | merged | s1`)
    expect(next.session.ledger.overview?.prSubjects).toEqual({})
  })
  test('that closed without merging is asked about again with no offer to finish its row', async () => {
    const asked = async (state: 'MERGED' | 'CLOSED') =>
      (await statusCall(sessionWith(linkedTo(['s1']), state), [NOTHING_NEW, 'NO CHANGE'])).prompts[1]
        ?.split('</your-answer>')
        .at(-1)
    expect(await asked('MERGED')).toContain('DONE')
    expect(await asked('CLOSED')).toContain('SET')
    expect(await asked('CLOSED')).not.toContain('DONE')
  })

  test('is asked about again when the answer only links other work to its row', async () => {
    const text = 'NEW: waits-on-other | Pinch | in review'
    const running = withChild(
      linkedTo(['s1'], text),
      { ref: 'd1', kind: 'subagent', name: 'docs', startedAt: 20, endedAt: null, lastActivityAt: 20 },
      20,
    )
    const { prompts } = await statusCall(sessionWith({ ...running, prSubjects: { [REF]: ['s1'] } }, 'MERGED'), [
      'LINK: c1 | s1\nGOAL: -',
      'DONE: s1 | merged',
    ])
    expect(prompts).toHaveLength(2)
  })

  test('is read again after a failed second ask only when its row got no line', async () => {
    const other = 'acme/visor#32'
    const s = sessionWith(
      linkedTo(['s1'], 'NEW: waits-on-other | Pinch | in review\nNEW: waits-on-other | Snooze | in review'),
      'MERGED',
    )
    const overview = s.ledger.overview
    if (!overview) throw new Error('the session has no Status')
    const both: Session = {
      ...s,
      ledger: { ...s.ledger, overview: { ...overview, prSubjects: { [REF]: ['s1'], [other]: ['s2'] } } },
      prViews: {
        ...s.prViews,
        views: { ...s.prViews.views, [other]: { ...pr, ref: other, number: 32, state: 'MERGED' } },
      },
    }
    const { session } = await statusCall(both, ['SET: s1 | working | first part merged, second left\nGOAL: -'])
    expect(session.ledger.overview?.prSubjects).toEqual({ [other]: ['s2'] })
  })

  test('leaves a finished delegate for the next call too, when a failed second ask gave its row no line', async () => {
    const two = after(null, 'NEW: working | Pinch | built\nNEW: working | Snooze | built', 10)
    const delegate = (o: SessionStatus, ref: string, endedAt: number) =>
      withChild(
        o,
        { ref, kind: 'delegate', name: ref, startedAt: 20, endedAt, lastActivityAt: 20, delegateState: 'finished' },
        20,
      )
    const linked = after(delegate(delegate(two, 'pinch', 40), 'snooze', 50), 'LINK: c1 | s1\nLINK: c2 | s2', 30)
    const s = sessionWith({ ...linked, lastCallReadAt: 30 }, 'OPEN')
    const { prompts, session } = await statusCall(s, ['SET: s1 | working | checks left\nGOAL: -'])
    expect(prompts).toHaveLength(2)
    const next = await statusCall(session, [NOTHING_NEW, 'NO CHANGE'])
    expect(next.prompts[1]).toContain('s2 Snooze, since c2 snooze finished')
    expect(next.prompts[1]).not.toContain('s1 Pinch, since')
  })

  test('is read again after a call whose first answer, or whose answer to the second question, could not be read', async () => {
    const unread = 'They look sharp.'
    const merged = sessionWith(linkedTo(['s1']), 'MERGED')
    for (const answers of [
      [unread, NOTHING_NEW],
      [NOTHING_NEW, unread],
    ]) {
      const { prompts, session } = await statusCall(merged, answers)
      expect(prompts).toHaveLength(2)
      expect(session.ledger.overview?.prSubjects).toEqual({ [REF]: ['s1'] })
      const next = await statusCall(session, ['DONE: s1 | merged\nGOAL: -'])
      expect(next.prompts[0]).toContain(`${REF} | ${TITLE} | merged | s1`)
      expect(next.session.ledger.overview?.prSubjects).toEqual({})
    }
    const replaced = await statusCall(merged, [unread, 'DONE: s1 | merged\nGOAL: -'])
    expect(replaced.session.ledger.overview?.prSubjects).toEqual({})
  })

  test('is still listed as merged after the person clears it from the PRs tab', () => {
    const merged = sessionWith(linkedTo(['s1']), 'MERGED')
    const tracked: Session = {
      ...merged,
      prViews: { ...merged.prViews, branchRef: null },
      ledger: { ...merged.ledger, prs: [REF] },
    }
    const cleared = (['pr-clear-finished', 'pr-dismiss'] as const).map(action => {
      const press = action === 'pr-dismiss' ? { action, ref: REF } : { action }
      const r = applyPrPress(tracked.ledger, tracked.prViews, {}, press, { now: NOW, turnsStarted: 0 })
      if ('stale' in r) throw new Error('the press is stale')

      return { ...tracked, ledger: r.ledger, lastActions: r.lasts, prViews: { ...tracked.prViews, views: {} } }
    })
    expect(cleared.map(s => prLines(s).map(l => l.state))).toEqual([['Merged'], ['Merged']])
  })
})
