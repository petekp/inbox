import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finishedResult } from '../../core/runtime/press-effects'
import { localLast, pendingResult } from '../../core/view/pressed'
import type { LastAction } from '../../types'
import { builtTab } from './built-tab'
import { task } from './row-actions-fixtures'

test('the built tab keeps Not sent after a row’s title, and shows a failed open under its buttons while it is open', async () => {
  const now = Date.now()
  const [first] = task().ledger.items
  if (!first) throw new Error('The fixture has no task.')
  const item = { ...first, at: now - 120_000, helps: [{ kind: 'open' as const, path: 'plan.md' }] }
  const unsent: LastAction = {
    kind: 'talk',
    action: 'explain',
    text: 'Explain',
    at: now - 60_000,
    delivery: { state: 'failed', reason: 'The session ended' },
  }
  const effect = { kind: 'open' as const, target: 'plan.md', name: 'plan.md' }
  const failed = finishedResult(pendingResult([effect], now - 30_000), ['no such file'], now - 30_000)
  const last = localLast(unsent, { action: 'step-0', text: 'Open plan.md' }, failed)
  const tab = await builtTab([item], { i1: last })
  const row = () => {
    const shown = tab.rowWith('Check the build')
    if (!shown) throw new Error('The tab draws no task.')
    return shown
  }
  const textAt = (selector: string) => row().querySelector(selector)?.textContent
  try {
    await tab.until(() => textAt('.line .after') !== undefined)
    assert.equal(textAt('.line .after'), 'Not sent: The session ended')
    assert.equal(textAt('.panel'), undefined)
    ;(row().querySelector('button.line') as { click(): void } | null)?.click()
    await tab.until(() => textAt('.panel') !== undefined)
    assert.equal(textAt('.line .after'), 'Not sent: The session ended')
    assert.equal(textAt('.panel [data-part=result]'), 'Could not open plan.md: no such file')
  } finally {
    await tab.close()
  }
})
