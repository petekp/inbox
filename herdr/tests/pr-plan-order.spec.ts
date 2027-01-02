import { expect, test } from 'bun:test'

import { prCheckId, prMarkId, prSyncOf, prThreadId, splitFollowUps, threadSentIn } from '../../core/view/pr-rows'
import { checkActions, prBlockActions, threadActions } from '../../core/view/pr-tab'
import type { PrPlan } from '../../core/view/pr-press'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import type { Block, RowBlock } from '../src/blocks'
import { tabBlocks } from '../src/draw'
import { outsideOf } from '../src/draw-prs'
import { NOW, demoScreen, uiOn } from './fixtures'

const rowsOf = (blocks: Block[]) => blocks.filter((b): b is RowBlock => b.kind === 'row')

const planLabels = (p: PrPlan) => [...(p.sessionKey ? [p.sessionKey.label] : []), ...p.actions.map(a => a.label)]

test('the PRs tab draws each PR’s and each selected row’s buttons in the shared plans’ order', () => {
  const screen = demoScreen()
  const { view } = screen
  const presses = { lastActions: view.lastActions, turns: view.turns, now: NOW }
  const isSent = threadSentIn(view.lastActions)
  const open = view.prs.drawn.filter(d => d.state.is === 'open').map(d => d.pr)
  const blocks = tabBlocks(screen, uiOn('prs'))
  for (const pr of open) {
    const drawn = blocks.find(b => b.kind === 'pr' && b.id === prMarkId(pr.ref))
    const planned = planLabels(
      prBlockActions(pr, isSent, view.prs.branchRef, presses, prSyncOf(view.sync, pr.ref), outsideOf(screen)),
    )
    expect(drawn?.kind === 'pr' && drawn.buttons.map(b => b.label)).toEqual(planned)
  }
  const selectable = rowsOf(blocks).filter(r => r.isSelectable)
  expect(selectable.length).toBeGreaterThan(0)
  for (const row of selectable) {
    const selected = rowsOf(tabBlocks(screen, uiOn('prs', { selected: row.id }))).find(r => r.id === row.id)
    if (!selected) throw new Error(`row ${row.id} was not drawn once selected`)
    const planned = open.flatMap(pr => [
      ...pr.threads
        .filter(t => prThreadId(pr, t) === row.id)
        .map(t => threadActions(pr, t, presses, outsideOf(screen)))
        .map(p =>
          planLabels({ ...p, actions: [...splitFollowUps(p.actions).keys, ...splitFollowUps(p.actions).more] }),
        ),
      ...pr.checks
        .filter(c => prCheckId(pr, c) === row.id)
        .map(c => planLabels(checkActions(pr, c, presses, outsideOf(screen)))),
    ])
    expect(planned.map(labels => [...labels, CONTROLS_COPY.later])).toEqual([selected.buttons.map(b => b.label)])
  }
})
