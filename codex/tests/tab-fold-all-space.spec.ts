import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoState } from '../src/demo'
import { inTab } from './tab-harness'

function spacing(): Map<string, string> {
  const out = new Map<string, string>()
  for (const [n, g] of [...document.querySelectorAll<HTMLElement>('.milestone-group')].entries())
    out.set(`milestone ${n} space`, g.style.getPropertyValue('--space-size'))
  for (const list of document.querySelectorAll<HTMLElement>('.status-page .list'))
    out.set(`list ${out.size} first pad`, list.style.getPropertyValue('--first-row-pad'))
  for (const row of document.querySelectorAll<HTMLElement>('[data-motion]')) {
    const pads = ['--status-row-pad', '--status-row-pad-below', '--row-above-pad', '--row-below-pad'].map(p =>
      row.style.getPropertyValue(p),
    )
    if (pads.some(p => p !== '')) out.set(`${row.dataset.motion} pads`, pads.join(' '))
  }

  return out
}

test('after Fold all on the Status tab, the space above each milestone and the padding of each row that stays take their new size as the folded rows start to leave, so they do not change again when those rows are dropped', async context => {
  await inTab(async ({ state, settle, after }) => {
    Object.assign(state, demoState(Date.now()))
    Object.assign(Reflect.get(window, '__inboxKept'), { tab: 'overview', isDemo: false })
    await import('../src/tab')
    const { read } = await import('../src/tab-ui')
    const { foldAllHere } = await import('../src/tab-fold-all')
    await settle()
    await read()
    await settle()
    assert.ok(document.querySelectorAll('.milestone-group').length > 1, 'the Status tab draws no milestones')

    foldAllHere(null)
    await settle()
    const asTheyLeave = spacing()
    await after(2_000)
    await settle()
    const once = spacing()

    assert.ok(once.size < asTheyLeave.size, 'Fold all dropped no rows')
    assert.deepEqual(
      [...once].filter(([k, v]) => asTheyLeave.get(k) !== v),
      [],
    )
  }, context)
})
