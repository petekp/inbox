import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAINT_OPACITY, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { closeAgainAfter, shape } from './tab-close-again'
import { inTab } from './tab-harness'

test('a row closed again while its turned-back panel still shows faint fades the panel out from faint as its space shuts at once', async context => {
  await inTab(async harness => {
    const { panelFades, fadesOut, shrinks } = await closeAgainAfter(FRAME_MS * 2, harness)
    assert.ok(
      fadesOut.length > 0 &&
        fadesOut.every(f => f.from <= FAINT_OPACITY + 0.01 && f.delay === 0 && f.duration === LEAVE_FADE_MS),
      `the faint panel does not fade out at once from faint: ${shape(panelFades)}`,
    )
    for (const m of shrinks) assert.equal(m.delay, 0, `${m.key} waits ${m.delay} ms for the faint panel to fade`)
  }, context)
})
