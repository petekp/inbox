import './gpui-stand-in'
import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'

import { rowVersion } from '../../core/domain/preconditions'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import { SessionPage } from '../src/session-page'
import { askForPage } from './whole-work'
import { activePage, paintPage, showEveryOther, toAll } from './agents'
import { steps } from './counted-mod'
import { NOW } from './fixtures'
import { allOf, focusTerminal, openPanel, sessionFiles, setExtraTerminals, typeIn, writtenFiles } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'
import {
  PAGES,
  SHARES_DONE,
  SHARES_OF_PAGE,
  agentAt,
  buttonIn,
  drawn,
  drawnAgain,
  nodeIn,
  openCounted,
  openOn,
  pageWaitingFor,
  pressesSent,
  rowStopped,
  sessionOf,
  stopStep,
  withItem,
} from './stopped-draws'

let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  later(SETTLED_MS)
  writtenFiles.length = 0
})
afterEach(() => {
  steps.stopAt = Infinity
  setExtraTerminals([])
})

test('an answer pressed as the pane hides goes out at the next look at its tab, with no draw', async () => {
  const panel = await openOn('session')
  const row = nodeIn(drawn(panel).root, n => n.id === 'row d11', 'd11')
  if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
  later(1_000)
  const { root } = drawn(panel)
  const click = { click_count: 1, modifiers: {} }
  buttonIn(root, 'd11', 'Flick').click?.(click as never, panel.cx)
  await panel.settle()
  const sentBefore = pressesSent()
  panel.panel.checkTab(panel.panel.steps.contextOf(panel.cx as never))
  await panel.settle()

  expect([sentBefore, pressesSent()]).toMatchObject([[], [{ press: { action: 'answer', option: 'Flick' } }]])
})

test('a click on Merge names the head commit on screen while a page with a newer one waits for its draw', async () => {
  const panel = await openOn('session')
  const withHead = (headSha: string) => {
    const session = sessionOf(panel)
    const pr = session.prViews.views['acme/visor#29']
    if (!pr) throw new Error('the sample has no PR 29')
    const views = { ...session.prViews.views, [pr.ref]: { ...pr, headSha, fetchedAt: clock } }
    return { ...session, prViews: { ...session.prViews, views } }
  }
  await panel.publish(withHead('aaa111'))
  panel.click(nodeIn(panel.paint(), n => n.id === 'tab prs', 'the PRs tab'))
  later(1_000)
  const { root } = drawn(panel)
  await panel.publish(withHead('bbb222'))
  pageWaitingFor(panel)
  panel.click(nodeIn(root, n => n.label === 'Merge', 'Merge'))
  await panel.settle()

  expect(pressesSent()).toMatchObject([{ press: { action: 'pr-merge', ref: 'acme/visor#29' }, head: 'aaa111' }])
})

for (const { name, on, idOf } of PAGES) {
  for (const by of ['click', 'key'] as const) {
    test(`a ${by} on an answer of ${name} sends the answer on screen while a page with new ones waits for its draw`, async () => {
      const panel = await openOn(on)
      const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
      if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
      later(1_000)
      const { root } = drawn(panel)
      const session = sessionOf(panel)
      await panel.publish(withItem(session, 'd11', i => ({ ...i, options: ['Delete them', ...i.options] })))
      pageWaitingFor(panel)
      if (by === 'click') panel.click(buttonIn(root, idOf('d11'), 'Flick'))
      else panel.press('b', root)
      await panel.settle()

      expect(pressesSent()).toMatchObject([
        { press: { action: 'answer', id: 'd11', option: 'Flick' }, version: rowVersion(session, 'd11') },
      ])
    })

    test(`a ${by} on an answer of ${name} sends the answer on screen when the draw of new ones was stopped`, async () => {
      for (const share of SHARES_DONE) {
        writtenFiles.length = 0
        const panel = await openOn(on)
        const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
        if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
        later(1_000)
        const onScreen = drawn(panel)
        const session = sessionOf(panel)
        await panel.publish(withItem(session, 'd11', i => ({ ...i, options: ['Delete them', ...i.options] })))
        stopStep(panel, share, onScreen.count)
        if (by === 'click') panel.click(buttonIn(onScreen.root, idOf('d11'), 'Flick'))
        else panel.press('b', onScreen.root)
        await panel.settle()

        expect(pressesSent()).toMatchObject([
          {
            session: 's1',
            press: { action: 'answer', id: 'd11', option: 'Flick' },
            version: rowVersion(session, 'd11'),
          },
        ])
      }
    })
  }

  test(`a row of ${name} whose own draw was stopped takes a click for what it shows, and no key`, async () => {
    const panel = await openOn(on)
    const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
    if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
    later(1_000)
    const { root } = drawn(panel)
    const session = sessionOf(panel)
    await panel.publish(withItem(session, 'd11', i => ({ ...i, options: ['Delete them', ...i.options] })))
    const stopped = rowStopped(panel, idOf('d11'))
    panel.press('b', stopped.root)
    await panel.settle()
    expect(pressesSent()).toEqual([])
    panel.click(buttonIn(root, idOf('d11'), 'Flick'))
    await panel.settle()

    expect(pressesSent()).toMatchObject([
      { press: { action: 'answer', id: 'd11', option: 'Flick' }, version: rowVersion(session, 'd11') },
    ])
  })

  test(`a reply sent from the field on ${name} names the question on screen when the draw of a new one was stopped`, async () => {
    for (const share of SHARES_DONE) {
      writtenFiles.length = 0
      const panel = await openOn(on)
      const row = nodeIn(drawn(panel).root, n => n.id === `row ${idOf('d11')}`, 'd11')
      if (allOf(row).every(n => n.label !== 'Flick')) panel.click(row)
      later(1_000)
      panel.click(buttonIn(panel.paint(), idOf('d11'), 'Reply'))
      const onScreen = drawn(panel)
      const session = sessionOf(panel)
      await panel.publish(withItem(session, 'd11', i => ({ ...i, ask: 'Delete the old gestures?' })))
      stopStep(panel, share, onScreen.count)
      const field = panel.panel.input?.state
      if (!field) throw new Error('the reply field is not open')
      typeIn(field, 'Yes')
      ;(field as unknown as { submit(): void }).submit()
      await panel.settle()

      expect(pressesSent()).toMatchObject([{ press: { id: 'd11' }, version: rowVersion(session, 'd11') }])
    }
  })

  const onTwoRows = async () => {
    const panel = await openOn(on)
    const session = sessionOf(panel)
    const { overview: status } = session.ledger
    const overview = status ? { ...status, children: [] } : status
    await panel.publish({ ...session, ledger: { ...session.ledger, overview } })
    const { scroll } = nodeIn(panel.paint(), n => n.id === 'inbox-list', 'the list')
    if (scroll) Object.assign(scroll, { viewport: 2_000, content: 2_000 })
    panel.panel.scroll?.read()
    const settled = () => {
      for (let i = 0; i < 4; i += 1) {
        later(SETTLED_MS)
        panel.measure(() => ({ width: 300, height: 20 }))
      }
      return drawn(panel)
    }
    const rowOf = (root: Painted, row: string) => nodeIn(root, n => n.id === `row ${idOf(row)}`, row)
    const select = (row: string) => {
      panel.click(rowOf(panel.paint(), row))
      later(1)
    }
    const answersOf = (root: Painted) => {
      const labels = allOf(root).map(n => n.label)
      return ['Flick', 'Bring it back', 'Yes'].filter(label => labels.includes(label))
    }
    settled()
    select('d13')
    const other = settled()
    select('d11')
    const open = settled()
    return { panel, settled, select, rowOf, answersOf, open, count: Math.min(other.count, open.count) }
  }

  test(`a row of ${name} closes at once in the draw after a stopped one, and the next row to close glides`, async () => {
    for (const share of SHARES_OF_PAGE) {
      const { panel, settled, select, rowOf, answersOf, open, count } = await onTwoRows()
      expect(answersOf(open.root)).toEqual(['Flick'])
      stopStep(panel, share, count, () => panel.click(rowOf(open.root, 'd13')))
      expect(answersOf(drawnAgain(panel, later))).toEqual(['Yes'])
      expect(answersOf(settled().root)).toEqual(['Yes'])
      select('d12')
      expect(answersOf(panel.paint())).toEqual(['Yes'])
      expect(answersOf(settled().root)).toEqual(['Bring it back'])
    }
  })

  test(`an answer pressed on ${name} as the draw after a stopped one shows it goes to its own question`, async () => {
    for (const share of SHARES_OF_PAGE) {
      writtenFiles.length = 0
      const { panel, rowOf, open, count } = await onTwoRows()
      stopStep(panel, share, count, () => panel.click(rowOf(open.root, 'd13')))
      const retried = drawnAgain(panel, later)
      later(1_000)
      panel.click(buttonIn(retried, idOf('d13'), 'Yes'))
      await panel.settle()

      expect(pressesSent()).toMatchObject([{ session: 's1', press: { action: 'answer', id: 'd13', option: 'Yes' } }])
    }
  })

  test(`the titles of ${name} stay in sight after a draw of it was stopped`, async () => {
    const hiddenTexts = (root: Painted): string[] => {
      const isHidden = (n: Painted | null): boolean => n !== null && (n.style.opacity === 0 || isHidden(n.parent))
      return allOf(root).flatMap(n => (n.text !== null && n.text !== '' && isHidden(n) ? [n.text] : []))
    }
    for (const share of SHARES_DONE) {
      const panel = await openOn(on)
      const sizeOf = () => ({ width: 300, height: 20 })
      const settled = () => {
        for (let i = 0; i < 4; i += 1) {
          later(SETTLED_MS)
          panel.measure(sizeOf)
        }
        return drawn(panel)
      }
      const before = settled()
      const work = () => askForPage(panel.panel.steps)
      stopStep(panel, share, drawn(panel, work).count, work)

      expect(hiddenTexts(settled().root)).toEqual(hiddenTexts(before.root))
    }
  })
}

test('an answer pressed while the draw of another session was stopped goes to the session on screen', async () => {
  for (const share of SHARES_DONE) {
    writtenFiles.length = 0
    const panel = await openCounted()
    panel.paint()
    showEveryOther(panel)
    panel.paint()
    later(1_000)
    const onScreen = drawn(panel)
    const session = sessionOf(panel)
    setExtraTerminals([agentAt('t5', { [SESSION_LABEL]: 's-other' })])
    focusTerminal('t5')
    stopStep(panel, share, 10)
    panel.click(buttonIn(onScreen.root, 'd11', 'Flick'))
    await panel.settle()

    expect(pressesSent()).toMatchObject([
      { session: 's1', press: { action: 'answer', id: 'd11', option: 'Flick' }, version: rowVersion(session, 'd11') },
    ])
  }
})

test('w opens the folds on screen, and no other, when the draw of one more fold was stopped', async () => {
  for (const share of SHARES_DONE) {
    const panel = await openOn('all')
    panel.press('w', panel.paint())
    const session = sessionOf(panel)
    await panel.publish({ ...session, ledger: { ...session.ledger, items: [], prs: [] } })
    panel.panel.scopes.all.isOpening = true
    panel.paint()
    later(SETTLED_MS)
    const onScreen = drawn(panel)
    expect(allOf(onScreen.root).some(n => n.id === 'fold press more herdr:local:s1')).toBe(false)
    await panel.publish(session)
    stopStep(panel, share, onScreen.count)
    panel.press('w', onScreen.root)

    expect([...panel.panel.scopes.all.expandedFolds]).toEqual(['left herdr:local:s1'])
  }
})

test('Resume all resumes the sessions its count on screen covers when the draw of one more was stopped', async () => {
  const fileOf = (id: string, isStopped: boolean) => {
    const s = emptySession()
    const stop = { kind: 'api-error' as const, apiError: { cause: 'overloaded' as const, text: null } }
    const session = isStopped ? { ...s, stop: { ...stop, detail: 'overloaded_error', resets: null, at: NOW } } : s
    const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: id, terminal: `t-${id}` }
    return JSON.stringify(herdrEnvelope({ ...from, writtenAt: clock, remoteActions: [...REMOTE_ACTIONS] }, session))
  }
  const put = (id: string, isStopped: boolean) =>
    sessionFiles.set(`here /app/inbox/sessions/${id}.json`, fileOf(id, isStopped))
  for (const share of SHARES_DONE) {
    writtenFiles.length = 0
    const panel = await openCounted()
    setExtraTerminals(
      ['s-a', 's-b', 's-c'].map(id => agentAt(`t-${id}`, { [SESSION_LABEL]: id, [HOME_LABEL]: '/app' })),
    )
    for (const id of ['s-a', 's-b', 's-c']) put(id, id !== 's-c')
    panel.paint()
    await panel.settle()
    toAll(panel)
    panel.paint()
    await panel.settle()
    const onScreen = drawn(panel)
    put('s-c', true)
    later(5_000)
    await panel.panel.scopes.provider.refresh(panel.cx as never, false, clock)
    stopStep(panel, share, onScreen.count)
    panel.click(nodeIn(onScreen.root, n => n.label === 'Resume 2', 'Resume 2'))
    await panel.settle()

    expect(pressesSent().map(p => p.session)).toEqual(['s-a', 's-b'])
  }
})

async function panelWithOtherSession() {
  const panel = await openPanel()
  setExtraTerminals([agentAt('t5', { [SESSION_LABEL]: 's-other', [HOME_LABEL]: '/app' })])
  const from = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's-other', terminal: 't5', writtenAt: NOW }
  sessionFiles.set(
    'here /app/inbox/sessions/s-other.json',
    JSON.stringify(herdrEnvelope(from, demoSession(NOW, 'Claude'))),
  )
  panel.paint()
  await panel.settle()
  await panel.panel.scopes.provider.refresh(panel.cx as never, false, clock)
  panel.paint()
  expect(panel.panel.page.key).toBe('herdr:local:s1')
  return panel
}

test('a session whose first draw was stopped as it came into view shows its inbox in the next draw', async () => {
  const panel = await panelWithOtherSession()
  let interrupted = false
  const enter = spyOn(SessionPage.prototype, 'enter').mockImplementationOnce(() => {
    interrupted = true
    throw new Error('interrupted')
  })
  try {
    focusTerminal('t5')
    panel.paint()
  } finally {
    enter.mockRestore()
  }
  expect(interrupted).toBe(true)
  const root = drawnAgain(panel, later)
  expect(panel.panel.page.key).toBe('herdr:local:s-other')
  expect(allOf(activePage(root)).some(n => n.id === 'row d11')).toBe(true)
})

test('Help gives way to the terminal the person moved to when the draw that saw the move was stopped', async () => {
  const panel = await panelWithOtherSession()
  panel.press('?')
  paintPage(panel)
  expect(panel.panel.pages.isHelpShown).toBe(true)
  let interrupted = false
  const sync = spyOn(panel.panel.scopes, 'syncTerminals').mockImplementationOnce(() => {
    interrupted = true
    throw new Error('interrupted')
  })
  try {
    focusTerminal('t5')
    panel.paint()
  } finally {
    sync.mockRestore()
  }
  expect(interrupted).toBe(true)
  drawnAgain(panel, later)
  expect([panel.panel.page.key, panel.panel.pages.isHelpShown]).toEqual(['herdr:local:s-other', false])
})

test('a Status counts as seen as the last finished draw showed it, not as a stopped draw had it', async () => {
  for (const share of SHARES_DONE.slice(1)) {
    writtenFiles.length = 0
    const panel = await openCounted()
    panel.panel.page.apply([{ type: 'show-tab', tab: 'overview' }], panel.cx as never)
    const onScreen = drawn(panel)
    const read = panel.panel.page.readSession
    if (read === null) throw new Error('the panel read no session')
    const { envelope, session } = read
    await panel.publish(session, { envelope: { ...envelope, writtenAt: envelope.writtenAt + 1_000 } })
    stopStep(panel, share, onScreen.count)
    for (let lookedMs = 0; lookedMs <= LOOK_MIN_MS; lookedMs += 1_000) {
      await panel.panel.checkLook(panel.cx as never)
      later(1_000)
    }
    await panel.panel.checkLook(null)
    const looks = writtenFiles.flatMap(f => {
      const written = pressFile(f.text)
      return written.ok && 'look' in written.file ? [written.file.look.drawnWrittenAt] : []
    })

    expect(looks).toEqual([envelope.writtenAt])
  }
})
