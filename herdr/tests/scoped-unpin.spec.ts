import { expect, test } from 'bun:test'

import { SESSION_LABEL } from '../../core/remote/herdr-labels'
import { focusTerminal, openPanel, setExtraTerminals } from './gpui-stand-in'

test('a Group whose root loses its last running child unpins before the look decides to pause its reads', async () => {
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
  const rootKey = panel.panel.scopes.provider.sessionKeyForTerminal('t1')
  if (rootKey === null) throw new Error('no session on t1')
  panel.panel.scopes.setScope({ kind: 'fleet', rootKey }, panel.cx as never)
  panel.paint()
  expect(panel.panel.isPinned()).toBe(true)
  expect(panel.panel.isReadPaused).toBe(true)

  setExtraTerminals([])
  panel.paint()
  expect(panel.panel.isPinned()).toBe(false)
  expect(panel.panel.isReadPaused).toBe(false)
})
