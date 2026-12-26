import { expect, test } from 'bun:test'

import { PANEL_LABEL } from '../../core/remote/herdr-labels'
import { OwnTab } from '../src/own-tab'
import { copyPlace, focusTerminal, hostTasks, openPanel, setExtraTerminals } from './gpui-stand-in'
import { askForPage } from './whole-work'

test('a copy that starts in a hidden tab shows no session until Herdr draws it, then its own tab’s', async () => {
  const { panel, cx } = await openPanel()
  copyPlace.props = null
  copyPlace.panes = [
    { pane: 'p-agent', tab: 'tab1', terminal: 't1' },
    { pane: 'p-inbox', tab: 'tab1', terminal: null, mod: 'inbox' },
    { pane: 'p-other', tab: 'tab2', terminal: 't2' },
    { pane: 'p-inbox-2', tab: 'tab2', terminal: null, mod: 'inbox' },
  ]
  setExtraTerminals([])
  focusTerminal('t2', 'tab2')
  const Inbox = panel.constructor as new () => typeof panel
  const reloaded = new Inbox()
  reloaded.init(undefined, cx as never)
  hostTasks().runNext()
  expect(reloaded.steps.page).toBeNull()

  focusTerminal('t1', 'tab1')
  reloaded.render(cx as never)
  hostTasks().runNext()
  expect(reloaded.atTerminal).toMatchObject({ is: 'session', terminal: 't1' })

  focusTerminal('t2', 'tab2')
  askForPage(reloaded.steps)
  hostTasks().runNext()
  expect(reloaded.atTerminal).toMatchObject({ is: 'session', terminal: 't1' })
})

test('a look whose beside terminal shares its address with one on another machine is not taken for that one’s panel', () => {
  const panes = [
    { pane: 'p1', tab: 'tab1', terminal: 't1' },
    { pane: 'p2', tab: 'tab1', mod: 'inbox' },
    { pane: 'm2/p1', tab: 'm2/tab1', terminal: 'm2/t1' },
    { pane: 'm2/p2', tab: 'm2/tab1', mod: 'inbox' },
  ]
  const terminals = [
    { address: 't1', labels: { [PANEL_LABEL]: 'p2' } },
    { address: 'm2/t1', labels: { [PANEL_LABEL]: 'p2' } },
  ]
  const drawnIn = (tab: string) => {
    const look = new OwnTab({ props: () => ({ beside: 't1' }), focused: () => ({ tab }) })
    look.drew()
    return look.placeIn(panes, terminals)
  }
  expect(drawnIn('m2/tab1')).toMatchObject({ tab: 'm2/tab1', isBeside: false, ownPane: undefined })
  expect(drawnIn('tab1')).toMatchObject({ tab: 'tab1', isBeside: true, ownPane: 'p2' })
})
