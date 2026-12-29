import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import { noteOf, said } from '../../tests/away-helpers'
import { demoOverview, HOUR, openStatus, setOverview, waitOut } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('the note on what changed opens by itself, and a press on its title fades its text out before the space closes, then opens the space before the text shows', async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = demoOverview(now)
    setOverview(state, overview)
    const finished = overview.milestones
      .filter(m => m.status === 'done')
      .map(m => said('use-now', [m.id], `You can use ${m.name}.`))
    state.presence = {
      ...state.presence,
      lastReplyAt: now - HOUR,
      lastHere: {
        at: now - 200 * HOUR,
        goalSetAt: overview.goal?.setAt ?? null,
        steps: Object.fromEntries(overview.milestones.map(m => [m.id, 'open' as const])),
      },
      awayNote: noteOf(now - 200 * HOUR, { answer: { sentences: finished, coversTo: now } }),
    }
    await openStatus({}, settle, after)
    const title = () => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(b =>
        b.textContent?.startsWith('Since '),
      )
      if (!found) throw new Error('the Status draws no note')
      return found
    }
    const text = () =>
      [...document.querySelectorAll<HTMLElement>('main [data-motion]')].findLast(
        el => el.querySelector(':scope > .since-sentence') !== null,
      )
    const shut = text()
    assert.deepEqual(
      [...(shut?.querySelectorAll('.since-sentence') ?? [])].map(el => el.textContent).sort(),
      finished.map(x => `✓${x.text}`).sort(),
    )
    assert.equal(title().getAttribute('aria-expanded'), 'true')

    fades.length = 0
    moves.length = 0
    title().click()
    await settle()
    assert.equal(title().getAttribute('aria-expanded'), 'false')
    assert.ok(fades.some(f => f.el === shut && f.to === 0 && f.delay === 0))
    const shrink = moves.find(m => m.key === shut?.dataset.motion && m.heights.at(-1) === 0)
    assert.equal(shrink?.delay, LEAVE_FADE_MS)
    await waitOut(after, ROW_STATE_MS.leaving)
    assert.ok(text() === undefined)

    fades.length = 0
    moves.length = 0
    title().click()
    await settle()
    const opened = text()
    assert.ok(moves.some(m => m.key === opened?.dataset.motion && m.heights[0] === 0))
    const fadeIn = fades.find(f => f.el === opened && f.from === 0 && f.to === 1)
    assert.ok(fadeIn !== undefined && fadeIn.delay > 0)
  }, context)
})
