import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FAINT_OPACITY, LEAVE_FADE_MS } from '../../core/view/row-motion'
import { FRAME_MS } from '../../core/view/springs'
import { closeAgainAfter, shape } from './tab-close-again'
import { inTab } from './tab-harness'

test('a row closed again while its turned-back panel fades in fades the panel out from what it shows while its space holds', async context => {
  await inTab(async harness => {
    const { panelFades, fadesOut, shrinks } = await closeAgainAfter(FRAME_MS * 10, harness)
    assert.ok(
      fadesOut.length > 0 &&
        panelFades.every(f => f.to === 0) &&
        fadesOut.some(f => f.from > FAINT_OPACITY) &&
        fadesOut.every(f => f.delay === 0 && f.duration === LEAVE_FADE_MS),
      `the panel does not fade out at once from what it shows: ${shape(panelFades)}`,
    )
    for (const m of shrinks) assert.equal(m.delay, LEAVE_FADE_MS, `${m.key} shrinks before the panel has faded`)
  }, context)
})
