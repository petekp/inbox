import { expect, test } from 'bun:test'

import { rowKeyPlan } from '../../core/view/action-plan'
import { CLEAR_FINISHED_ID, prMarkId, prThreadId, RANK_AGAIN_ID } from '../../core/view/pr-rows'
import { rankAgainPlan } from '../../core/view/pr-order'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import { STOPPED_REASON } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import { demoSession } from '../../core/view/demo'
import { closeItem } from '../../core/domain/ledger-close'
import { reopenRefusedDone } from '../../core/view/press-reducer'
import { sessionView } from '../../core/view/session-view'
import { goalKeyPlan, statusKeyPlan } from '../../core/view/status-keys'
import { rowsOutsideFolds, stepsFolds } from '../../core/view/steps-rows'
import { shownTabs } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import type { Block, RowBlock } from '../src/blocks'
import { reasonsId } from '../src/control-lines'
import { tabBlocks, tabCells } from '../src/draw'
import { outsideOf } from '../src/draw-prs'
import { readSession } from '../../core/remote/herdr-read'
import { helpBlocks } from '../src/draw-help'
import { keyMove } from '../src/keys'
import { helpVersionOf } from '../src/screen'
import { freshUi } from '../../core/view/ui-controller-types'
import { HERDR_LOOK, lookUiOf } from '../src/controller'
import { AGENT, NOW, demoEnvelopeText, demoScreen, finishedScreen, uiOn } from './fixtures'
import { plannedLabels } from './planned-labels'

const rowsOf = (blocks: Block[]) => blocks.filter((b): b is RowBlock => b.kind === 'row')

test('a selected row has every button of the shared key plan once, and the ones that wait keep their place in it', () => {
  const screen = demoScreen()
  const { view } = screen
  const rows = [...view.needsYou.questions, ...view.needsYou.tasks, ...view.findings.rows].filter(
    r => r.state.is === 'open',
  )
  expect(rows.length).toBeGreaterThan(5)
  for (const row of rows)
    for (const isAllShown of [false, true]) {
      const ui = uiOn(row.type === 'finding' ? 'findings' : 'needsYou', {
        selected: row.id,
        optionsShown: isAllShown ? [row.id] : [],
      })
      const drawn = rowsOf(tabBlocks(screen, ui)).find(b => b.id === row.id)!
      const planned = plannedLabels(ui, view, row)
      const added = Object.values(CONTROLS_COPY)
      const labels = drawn.buttons.map(b => (b.label === CONTROLS_COPY.explainMore ? 'Explain' : b.label))
      const quiet = ['Reply', 'Explain', 'Dismiss']
      expect(labels.filter(l => !added.includes(l)).sort()).toEqual([...planned].sort())
      expect(labels.filter(l => quiet.includes(l))).toEqual(planned.filter(l => quiet.includes(l)))
    }
})

test('a row whose message was not sent because the person stopped the session offers Go there, which focuses its terminal, and Try again only once Claude Code takes messages again', () => {
  const s = demoSession(NOW, AGENT)
  const question = demoScreen().view.needsYou.questions.find(r => r.state.is === 'open')
  if (!question) throw new Error('the demo has no open question')
  const refused = (reason: string) => {
    const last = { kind: 'talk' as const, action: 'discuss', text: 'Discuss', at: NOW - 1000 }
    const delivery = { state: 'failed' as const, reason }
    const session = { ...s, lastActions: { ...s.lastActions, [question.id]: { ...last, delivery } } }
    const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
    const screen = { ...demoScreen(), view: sessionView(session, NOW, SETTLED_MS, holds) }
    const drawn = rowsOf(tabBlocks(screen, uiOn('needsYou', { selected: question.id }))).find(b => b.id === question.id)
    if (!drawn) throw new Error('the question was not drawn')
    return drawn
  }

  const stopped = refused(STOPPED_REASON)
  expect(stopped.feedback?.text).toBe(
    'Not sent: you stopped this session. It takes inbox messages again after you write to it.',
  )
  expect(stopped.buttons.find(b => b.label === 'Go there')?.does).toEqual({ is: 'focusTerminal' })
  expect(refused('a hook refused it').buttons.map(b => b.label)).not.toContain('Go there')

  const retry = { action: 'discuss' as const, id: question.id }
  const hasRetry = (reason: string, isSendHeld: boolean) =>
    rowKeyPlan({ ...question, feedback: { is: 'notSent', reason, retry } }, false, { isSendHeld }).keys.some(
      k => k.slot === 'retry',
    )
  expect([
    hasRetry(STOPPED_REASON, false),
    hasRetry(STOPPED_REASON, true),
    hasRetry('a hook refused it', true),
  ]).toEqual([true, false, true])
})

test('a PR block, its thread row, Rank again and a task reopened by an unsent Done whose message was not sent because the person stopped the session offer Go there first', () => {
  const s = demoSession(NOW, AGENT)
  const pr = demoScreen()
    .view.prs.drawn.map(d => d.pr)
    .find(p => p.threads.some(t => t.isWaiting))
  const thread = pr?.threads.find(t => t.isWaiting)
  if (!pr || !thread) throw new Error('the demo has no waiting thread')
  const refused = (action: string, text: string) => ({
    kind: 'handoff' as const,
    action,
    text,
    at: NOW - 1000,
    delivery: { state: 'failed' as const, reason: STOPPED_REASON },
  })
  const lastActions = {
    ...s.lastActions,
    [prMarkId(pr.ref)]: refused('pr-address-all', 'Address all'),
    [prThreadId(pr, thread)]: refused('thread-address', 'Address'),
  }
  const session = { ...s, lastActions }
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const screen = { ...demoScreen(), view: sessionView(session, NOW, SETTLED_MS, holds) }
  const firstLabels = (b: Block | undefined) =>
    (b?.kind === 'pr' || b?.kind === 'row' ? b.buttons : []).map(x => x.label)

  const prs = tabBlocks(screen, uiOn('prs', { selected: prThreadId(pr, thread) }))
  expect(firstLabels(prs.find(b => b.kind === 'pr' && b.id === prMarkId(pr.ref))).slice(0, 2)).toEqual([
    'Go there',
    'Try again',
  ])
  expect(firstLabels(prs.find(b => b.id === prThreadId(pr, thread))).slice(0, 2)).toEqual(['Go there', 'Try again'])

  const task = s.ledger.items.find(i => i.kind === 'task')
  if (!task) throw new Error('the demo has no open task')
  const closing = closeItem(s.ledger, task.id, { how: 'done', outcome: 'done' }, NOW - 1000)
  const unsent = closing.closed.map(d => (d.id === task.id ? { ...d, doneNotification: { id: 'n1' } } : d))
  const reopened = {
    ...session,
    ledger: reopenRefusedDone({ ...closing, closed: unsent }, 'n1'),
    lastActions: { ...lastActions, [task.id]: refused('done', 'Done') },
  }
  const taskScreen = { ...demoScreen(), view: sessionView(reopened, NOW, SETTLED_MS, holds) }
  const open = tabBlocks(taskScreen, uiOn('needsYou', { selected: task.id })).find(b => b.id === task.id)
  expect(firstLabels(open)[0]).toBe('Go there')
  expect(open?.kind === 'row' && open.feedback?.text).toStartWith('Not sent')

  const rankAgain = { [RANK_AGAIN_ID]: refused('pr-rank-again', 'Rank again') }
  const plan = rankAgainPlan([], { lastActions: rankAgain, turns: screen.view.turns, now: NOW }, outsideOf(screen))
  expect(plan.sessionKey?.label).toBe('Go to session')
})

test('only the selected row shows buttons, and with no row picked the first waiting row opens', () => {
  const screen = demoScreen()
  const rows = rowsOf(tabBlocks(screen, lookUiOf(freshUi(HERDR_LOOK), screen.view)))
  const opened = rows.filter(r => r.isSelected)
  expect(opened.map(r => r.id)).toEqual([rows.find(r => r.isSelectable)!.id])
  expect(rows.filter(r => !r.isSelected && r.depth === 0).every(r => r.buttons.length === 0)).toBe(true)
})

test('a selected question draws why it came up under its title, and a collapsed one draws none', () => {
  const screen = demoScreen()
  const question = screen.view.needsYou.questions.find(r => r.contextLine)!
  const selected = rowsOf(tabBlocks(screen, uiOn('needsYou', { selected: question.id }))).find(
    b => b.id === question.id,
  )!
  const first = question.noteLine ? 1 : 0
  expect(selected.body[first]).toMatchObject({ text: question.contextLine!, tone: 'muted' })
  const other = screen.view.needsYou.questions.find(r => r.id !== question.id && r.state.is === 'open')!
  const collapsed = rowsOf(tabBlocks(screen, uiOn('needsYou', { selected: other.id }))).find(b => b.id === question.id)!
  expect(collapsed.body.some(l => l.text === question.contextLine)).toBe(false)
})

test('a selected question draws its context over its recommended answer, and what the agent wrote about its answers only once Explain shows it', () => {
  const screen = demoScreen()
  const question = screen.view.needsYou.questions.find(r => r.id === 'd11')!
  const bodyOf = (optionsShown: string[]) =>
    rowsOf(tabBlocks(screen, uiOn('needsYou', { selected: question.id, optionsShown }))).find(
      b => b.id === question.id,
    )!
  const folded = bodyOf([])
  const pinch = folded.buttons.find(b => b.label === 'Pinch')!
  expect(folded.body[0]?.text).toBe(question.noteLine ?? question.contextLine ?? undefined)
  expect(folded.body.findLast(l => l.optionIds)?.optionIds).toContain(pinch.id)
  const reasons = (body: RowBlock['body']) => body.filter(l => l.part === 'reason').map(l => [l.lead, l.text, l.tone])
  expect(reasons(folded.body)).toEqual([])
  expect(reasons(bodyOf([question.id]).body)).toEqual([])
  const [first] = reasons(bodyOf([question.id, reasonsId(question.id)]).body)
  expect(first).toEqual(['Pinch', expect.stringContaining('a flick fires by accident while walking'), 'muted'])
})

test('the tabs follow the shared tab plan, with their counts', () => {
  const cells = tabCells(demoScreen().view, null, 'needsYou')
  expect(cells.map(c => c.label)).toEqual(shownTabs().map(t => t.label))
  expect(cells.filter(c => c.isSelected).map(c => c.id)).toEqual(['needsYou'])
})

test('the Status page draws the goal’s and each row’s buttons in their plans’ order', () => {
  const screen = demoScreen()
  const { steps, statusPage } = screen.view
  const blocks = tabBlocks(screen, uiOn('overview', { statusUnfolded: stepsFolds(steps).map(f => f.id) }))
  const heading = blocks.find(b => b.kind === 'heading' && b.id === 'goal heading')
  expect(heading?.kind === 'heading' && heading.buttons.map(b => b.label)).toEqual(
    goalKeyPlan(statusPage).map(k => k.label),
  )
  const rows = [...rowsOutsideFolds(steps), ...stepsFolds(steps).flatMap(f => f.rows)]
  expect(rows.some(r => statusKeyPlan(r).length > 0)).toBe(true)
  for (const row of rows) {
    const drawn = blocks.find(b => b.kind === 'status' && b.id === row.id)
    expect(drawn?.kind === 'status' && drawn.buttons.map(b => b.label)).toEqual(statusKeyPlan(row).map(k => k.label))
  }
})

test('a met goal draws a ✓ in the success tone beside its Goal met label, its lines, its field and the headings below at the text column, and no steps', () => {
  const s = demoSession(NOW, AGENT)
  const o = s.ledger.overview
  if (!o?.goal) throw new Error('the demo has no goal')
  const met = {
    ...o,
    goal: { ...o.goal, metAt: NOW },
    milestones: o.milestones.map(m => ({ ...m, status: 'done' as const })),
    children: [],
  }
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const view = sessionView({ ...s, ledger: { ...s.ledger, items: [], overview: met } }, NOW, SETTLED_MS, holds)
  const screen = { ...demoScreen(), view }
  const drawn = tabBlocks(screen, uiOn('overview'))
  const milestoneIds = met.milestones.map(m => m.id)

  expect(drawn.find(b => b.id === 'goal heading')).toMatchObject({
    text: 'Goal met',
    mark: { text: '✓', tone: 'success' },
  })
  expect(drawn.find(b => b.id === 'goal text')).toMatchObject({ isAtEdge: false })
  expect(drawn.find(b => b.id === 'steps summary')).toMatchObject({ isAtEdge: false })
  expect(drawn.find(b => b.kind === 'rule' && b.text === 'Under way')).toMatchObject({ isAtText: true })
  expect(drawn.some(b => milestoneIds.includes(b.id) || b.id === 'steps-done')).toBe(false)
  expect(tabBlocks(screen, uiOn('overview', { typing: 'goal' })).find(b => b.id === 'goal field')).toMatchObject({
    isAtEdge: false,
  })
})

test('the Status page draws each step with whom it waits on, and a connector from it down to an elbow at its last row, also for the work behind a fold', () => {
  const screen = demoScreen()
  const blocks = tabBlocks(screen, uiOn('overview', { statusUnfolded: ['also-running'] }))
  const statusOf = (id: string) => {
    const b = blocks.find(x => x.id === id)
    if (b?.kind !== 'status') throw new Error(`no ${id} is drawn`)
    return b
  }
  const steps = ['m2', 'm5', 'm3'].map(statusOf)

  expect(steps.map(b => b.owner)).toEqual([
    { text: 'Needs you', tone: 'needsYou' },
    undefined,
    { text: 'Needs you', tone: 'needsYou' },
  ])
  expect(steps.map(b => b.tree)).toEqual(steps.map(() => [{ depth: 0, is: 'down' }]))
  expect(['c3', 's5', 'm3-d11'].map(id => statusOf(id).tree)).toEqual([
    [{ depth: 0, is: 'last' }],
    [{ depth: 0, is: 'last' }],
    [{ depth: 0, is: 'last' }],
  ])
})

test('the PRs tab draws Clear merged and closed above the first PR, m presses it from any row, and it does not draw for the branch’s own PR alone', () => {
  const tabs = [{ id: 'prs' as const, label: 'PRs', symbol: '', badge: null, isSelected: true }]
  const blocks = tabBlocks(finishedScreen({ 'acme/visor#29': 'MERGED', 'acme/visor#33': 'CLOSED' }), uiOn('prs'))
  const at = blocks.findIndex(b => b.id === CLEAR_FINISHED_ID)
  const line = blocks[at]
  if (line?.kind !== 'line') throw new Error('no Clear merged and closed line')
  expect(at).toBeLessThan(blocks.findIndex(b => b.kind === 'pr'))
  expect(line.buttons.map(b => [b.label, b.hotkey, b.does])).toEqual([
    [
      'Clear merged and closed',
      'm',
      { is: 'press', press: { action: 'pr-clear-finished' }, effects: [], kind: 'mark' },
    ],
  ])
  const thread = blocks.find(b => b.kind === 'row' && b.isSelectable)
  if (thread?.kind !== 'row') throw new Error('no thread row')
  const onThread = tabBlocks(
    finishedScreen({ 'acme/visor#29': 'MERGED', 'acme/visor#33': 'CLOSED' }),
    uiOn('prs', { selected: thread.id }),
  )
  expect(onThread.some(b => b.kind === 'row' && b.id === thread.id && b.isSelected)).toBe(true)
  expect(keyMove('m', tabs, onThread, null)).toEqual({ is: 'press', button: line.buttons[0]!, rowId: null })
  const branchOnly = tabBlocks(finishedScreen({ 'acme/visor#31': 'MERGED' }), uiOn('prs'))
  expect(branchOnly.some(b => b.id === CLEAR_FINISHED_ID)).toBe(false)
})

test('an ask hangs under the step it holds up, with its words in its tone, or draws apart with its mark alone in tone, and both offer View', () => {
  const { steps, needsYou } = demoScreen().view.steps
  const blocks = tabBlocks(demoScreen(), uiOn('overview'))
  const drawnOf = (id: string) => {
    const b = blocks.find(x => x.id === id)
    if (b?.kind !== 'status') throw new Error(`no ${id} is drawn`)
    return b
  }
  const hanging = steps.flatMap(s => s.rows.filter(r => r.kind === 'ask')).map(r => drawnOf(r.id))
  const apart = (needsYou?.asks ?? []).map(a => drawnOf(a.id))

  expect(hanging.length).toBeGreaterThan(0)
  expect(apart.length).toBeGreaterThan(0)
  for (const ask of [...hanging, ...apart]) {
    const isQuestion = ask.mark?.text === '?'
    expect(isQuestion || ask.mark?.text === '□').toBe(true)
    expect(ask.buttons.map(b => b.label)).toEqual([isQuestion ? 'View question' : 'View task'])
  }
  for (const ask of hanging) {
    expect(ask.mark?.tone).toBe(ask.nameTone ?? null)
    expect(ask.tree).toHaveLength(1)
  }
  for (const ask of apart) {
    expect(ask.nameTone).toBeUndefined()
    expect(ask.tree).toBeUndefined()
  }
})

test('Help names the build the host published, with the next-build mark, and names none for a file without one', () => {
  const versionIn = (overrides: Record<string, unknown>) => {
    const read = readSession(demoEnvelopeText(overrides))
    if (read.is !== 'read') throw new Error('the file did not read')
    return helpVersionOf(read)
  }
  expect(versionIn({ version: '1.2.3' })).toBe('Inbox v1.2.3')
  expect(versionIn({ version: '1.2.3', isNextBuild: true })).toBe('Inbox v1.2.3 · next')
  expect(versionIn({})).toBeNull()
  expect(helpBlocks('Inbox v1.2.3')[0]).toMatchObject({ kind: 'heading', text: 'Keys', aside: 'Inbox v1.2.3' })
  const [keys] = helpBlocks(null)
  expect(keys).toMatchObject({ kind: 'heading', text: 'Keys' })
  expect(keys).not.toHaveProperty('aside')
})

test('Asks and Finds draw a heading only for a section with rows, and a rule only between two of them', () => {
  const screen = demoScreen()
  const { needsYou, findings } = screen.view
  const headingsOn = (tab: 'needsYou' | 'findings', view: Partial<typeof screen.view>) => {
    const blocks = tabBlocks({ ...screen, view: { ...screen.view, ...view } }, uiOn(tab))
    return blocks.flatMap(b =>
      b.kind === 'heading' || b.kind === 'rule' || b.kind === 'note' ? [b.text ?? 'rule'] : [],
    )
  }
  const isIssue = (r: RowView) => r.finding?.kind === 'issue'

  expect(headingsOn('needsYou', {})).toEqual(['Questions', 'rule', 'Tasks', 'rule', 'PRs'])
  expect(headingsOn('needsYou', { needsYou: { ...needsYou, tasks: [], prs: [] } })).toEqual(['Questions'])
  expect(headingsOn('needsYou', { needsYou: { ...needsYou, questions: [], prs: [] } })).toEqual(['Tasks'])
  expect(headingsOn('findings', { findings: { ...findings, rows: findings.rows.filter(isIssue) } })).toEqual(['Issues'])
  expect(headingsOn('findings', { findings: { ...findings, rows: findings.rows.filter(r => !isIssue(r)) } })).toEqual([
    'Opportunities',
  ])
})
