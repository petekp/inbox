import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noteShown, personHere } from '../../core/runtime/session-presence'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import { FOLD_QUIET_MS } from '../../core/view/timing'
import { noteOf, said } from '../../tests/away-helpers'
import { demoOverview, HOUR, openStatus, setOverview, waitOut } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('the note on what changed opens by itself, and a press on its title fades its text out before the space closes, then opens the space before the text shows, and it leaves after a typed message once the pointer is off it', async context => {
  await inTab(async ({ window, state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = demoOverview(now)
    setOverview(state, overview)
    const finished = overview.milestones
      .filter(m => m.status === 'done')
      .map(m => said('use-now', [m.id], `You can use ${m.name}.`))
    state.presence = {
      ...state.presence,
      lastReplyAt: now - HOUR,
      lastHere: { at: now - 200 * HOUR },
      awayNote: noteOf(now - 200 * HOUR, { answer: { sentences: finished, coversTo: now } }),
    }
    const reread = await openStatus({}, settle, after)
    const title = () => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(b =>
        b.textContent?.startsWith('While you were away'),
      )
      if (!found) throw new Error('the Status draws no note')
      return found
    }
    const text = () =>
      [...document.querySelectorAll<HTMLElement>('main [data-motion]')].findLast(
        el => el.querySelector(':scope > .since-sentences') !== null,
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

    await waitOut(after, LOOK_MIN_MS)
    const box = () => document.querySelector<HTMLElement>('main .since-box')
    const movePointerOver = (el: Element | null) =>
      el?.dispatchEvent(new window.PointerEvent('pointermove', { bubbles: true }) as unknown as Event)
    movePointerOver(box())
    const type = async () => {
      const typedAt = Date.now() + 1
      await after(1)
      Object.assign(state, personHere(noteShown(state, now, typedAt), typedAt))
      await reread()
    }
    await type()
    moves.length = 0
    await waitOut(after, 20 * FOLD_QUIET_MS)
    await type()
    await waitOut(after, 20 * FOLD_QUIET_MS)
    assert.equal(title().getAttribute('aria-expanded'), 'true')
    assert.equal(text()?.querySelectorAll('.since-sentence').length, finished.length)
    assert.ok(!moves.some(m => m.heights.at(-1) === 0))

    fades.length = 0
    movePointerOver(document.querySelector('main .status-head'))
    await waitOut(after, FOLD_QUIET_MS / 2)
    assert.ok(box() !== null)
    await waitOut(after, 2 * FOLD_QUIET_MS + ROW_STATE_MS.leaving)
    assert.ok(fades.some(f => f.to === 0))
    assert.ok(box() === null)
  }, context)
})
