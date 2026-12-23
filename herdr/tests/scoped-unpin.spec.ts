import { expect, test } from 'bun:test'

import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import { allOf, focusTerminal, openPanel, setExtraTerminals } from './gpui-stand-in'

test('a Group tab whose session loses its last running child gives way to the session’s own tabs', async () => {
  const panel = await openPanel()
  focusTerminal('t1')
  const child = {
    address: 't-child',
    parent: 't1',
    labels: { [SESSION_LABEL]: 's-child', 'fleet.role': 'coordinator' },
  }
  setExtraTerminals([{ ...child, program: { name: 'Claude Code', shell: false } }])
  panel.paint()
  await panel.settle()
  const groupTab = allOf(panel.paint()).find(n => n.id === 'tab group')
  if (groupTab === undefined) throw new Error('no Group tab')
  panel.click(groupTab)
  panel.paint()
  expect(panel.panel.pages.isInboxShown).toBe(false)

  setExtraTerminals([])
  panel.paint()
  expect(allOf(panel.paint()).some(n => n.id === 'tab group')).toBe(false)
  expect(panel.panel.pages.isInboxShown).toBe(true)
})
