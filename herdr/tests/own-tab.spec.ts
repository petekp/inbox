import { expect, test } from 'bun:test'

import { copyPlace, focusTerminal, hostTasks, openPanel, setExtraTerminals } from './gpui-stand-in'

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
  reloaded.steps.sized(true)
  hostTasks().runNext()
  expect(reloaded.atTerminal).toMatchObject({ is: 'session', terminal: 't1' })
})
