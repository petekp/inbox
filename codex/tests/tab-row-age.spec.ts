import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finishedResult } from '../../core/runtime/press-effects'
import { pendingResult } from '../../core/view/pressed'
import { shortAgo } from '../../core/view/rows'
import type { LastAction } from '../../types'
import { builtTab } from './built-tab'
import { task } from './row-actions-fixtures'

test('the built tab keeps a collapsed row’s age beside a status that has no age of its own, as Not sent', async () => {
  const now = Date.now()
  const askedAt = now - 2 * 60 * 60 * 1000
  const first = { ...task().ledger.items[0]!, at: askedAt }
  const failed = { ...first, id: 'i2', ask: 'Tag the release', helps: [] }
  const notSent: LastAction = {
    kind: 'talk',
    action: 'explain',
    text: 'Explain',
    at: now - 60_000,
    delivery: { state: 'failed', reason: 'The session ended', id: 'd1' },
  }
  const tab = await builtTab([first, failed], { i2: notSent })
  try {
    await tab.until(() => /Not sent/.test(tab.rowWith('Tag the release')?.textContent ?? ''))
    const row = tab.rowWith('Tag the release')
    assert.match(row?.textContent ?? '', /Not sent: The session ended/)
    assert.equal(row?.classList.contains('selected'), false, 'the failed row is open')
    assert.equal(row?.querySelector('.side')?.textContent?.trim(), shortAgo(now - askedAt))
  } finally {
    await tab.close()
  }
})

test('the built tab draws a handed-off task’s result from before the tab opened, and its ✓, in their resting color', async () => {
  const now = Date.now()
  const handedOff: LastAction = {
    kind: 'handoff',
    action: 'step-0',
    text: 'Run tests',
    at: now - 60_000,
    turnsStarted: 1,
  }
  const tab = await builtTab([{ ...task().ledger.items[0]!, at: now - 120_000 }], { i1: handedOff })
  try {
    await tab.until(() => /Run tests/.test(tab.rowWith('Check the build')?.textContent ?? ''))
    const row = tab.rowWith('Check the build')
    assert.equal(row?.querySelector('.mark')?.textContent, '✓')
    assert.equal(row?.querySelector('.mark')?.className, 'mark')
    assert.equal(row?.querySelector('.line .after')?.className, 'after')
    assert.equal(row?.querySelector('.line .after')?.textContent, 'Run tests')
    assert.equal(row?.querySelector('.line .after .title-tint')?.getAnimations().length, 0)
  } finally {
    await tab.close()
  }
})

test('the built tab draws an open row’s pending open muted, not in the error color of the failed open before it', async () => {
  const now = Date.now()
  const item = { ...task().ledger.items[0]!, at: now - 120_000, helps: [{ kind: 'open' as const, path: 'plan.md' }] }
  const effect = { kind: 'open' as const, target: 'plan.md', name: 'plan.md' }
  const failed = finishedResult(pendingResult([effect], now - 60_000), ['no such file'], now - 60_000)
  const last: LastAction = {
    kind: 'local',
    action: 'step-0',
    text: 'Open plan.md',
    at: now - 60_000,
    result: { ...failed, action: 'step-0' },
  }
  const tab = await builtTab([item], { i1: last }, { isPressHeld: true })
  const pressLine = () =>
    [...tab.document.querySelectorAll('.panel div')].find(d => d.textContent?.trim() === 'Opening plan.md…')
  try {
    await tab.until(() => /Could not open plan\.md/.test(tab.rowWith('Check the build')?.textContent ?? ''))
    assert.ok(tab.rowWith('Check the build')?.classList.contains('selected'), 'the waiting row is not open')
    const open = () => [...tab.document.querySelectorAll('.panel button')].find(b => /^Open/.test(b.textContent ?? ''))
    await tab.until(() => open() !== undefined)
    ;(open() as { click(): void } | undefined)!.click()
    await tab.until(() => pressLine() !== undefined)
    assert.equal(pressLine()?.className, 'muted')
  } finally {
    await tab.close()
  }
})

test('the built tab keeps an open row’s ✓ Explained after its title while Explain again is out', async () => {
  const now = Date.now()
  const explained: LastAction = { kind: 'talk', action: 'explain', text: 'Explain', at: now - 60_000, turnsStarted: 0 }
  const tab = await builtTab(
    task().ledger.items.map(item => ({ ...item, at: now - 120_000 })),
    { i1: explained },
  )
  const row = () => tab.rowWith('Check the build')
  const explain = () =>
    [...(row()?.querySelectorAll('.panel button') ?? [])].find(b => /^Explain/.test(b.textContent ?? ''))
  const pressLine = () => row()?.querySelector('.panel [data-motion^="press-"]')?.textContent ?? null
  try {
    await tab.until(() => row() !== undefined)
    ;(row()?.querySelector('button.line') as { click(): void } | null | undefined)?.click()
    await tab.until(() => explain() !== undefined && /✓ Explained/.test(row()?.textContent ?? ''))
    const button = explain() as { click(): void } | undefined
    if (!button) throw new Error('the open row has no Explain button')
    button.click()
    await tab.until(() => row()?.querySelector('.side')?.textContent?.trim() === 'Sending…')
    assert.equal(row()?.querySelector('.line .after')?.textContent, '✓ Explained')
    await tab.until(() => pressLine() !== null)
    assert.match(pressLine() ?? '', /^(Explaining…|Not confirmed: Explain)$/)
    assert.equal(row()?.querySelector('.line .after')?.textContent, '✓ Explained')
    assert.equal(row()?.querySelector('.line .after')?.className, 'after')
    assert.equal(row()?.querySelector('.line .held-hidden') === null, true)
  } finally {
    await tab.close()
  }
})

test('the built tab draws an open row’s failed open under its buttons in the error color, and Open again replaces it there with nothing after the title', async () => {
  const now = Date.now()
  const first = task().ledger.items[0]
  if (!first) throw new Error('the task fixture has no ledger item')
  const item = { ...first, at: now - 120_000, helps: [{ kind: 'open' as const, path: 'plan.md' }] }
  const effect = { kind: 'open' as const, target: 'plan.md', name: 'plan.md' }
  const failed = finishedResult(pendingResult([effect], now - 60_000), ['no such file'], now - 60_000)
  const last: LastAction = {
    kind: 'local',
    action: 'step-0',
    text: 'Open plan.md',
    at: now - 60_000,
    result: { ...failed, action: 'step-0' },
  }
  const tab = await builtTab([item], { i1: last }, { isPressHeld: true })
  const row = () => tab.rowWith('Check the build')
  const open = () => [...(row()?.querySelectorAll('.panel button') ?? [])].find(b => /^Open/.test(b.textContent ?? ''))
  const pressLine = () => row()?.querySelector('.panel [data-motion^="press-"]')
  try {
    await tab.until(() => open() !== undefined && /Could not open plan\.md/.test(pressLine()?.textContent ?? ''))
    assert.equal(pressLine()?.className, 'tone-error')
    assert.equal(row()?.querySelector('.line .after') === null, true)
    const button = open() as { click(): void } | undefined
    if (!button) throw new Error('the open row has no Open button')
    button.click()
    await tab.until(() => pressLine()?.textContent?.trim() === 'Opening plan.md…')
    assert.equal(row()?.querySelector('.line .after') === null, true)
    assert.equal(row()?.querySelector('.line .held-hidden') === null, true)
  } finally {
    await tab.close()
  }
})
