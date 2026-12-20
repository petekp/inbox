import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS, ROW_STATE_MS } from '../../core/view/row-motion'
import { viewOf } from '../src/core'
import { demoState } from '../src/demo'
import { inTab } from './tab-harness'

const HOUR = 60 * 60_000

test("folding a milestone fades its open done fold's rows with the fold's line and closes their space after, and unfolding opens the space before they fade in", async context => {
  await inTab(async ({ state, settle, after, fades, moves }) => {
    const now = Date.now()
    const overview = demoState(now).ledger.overview
    if (!overview) throw new Error('the demo has no Status')
    const done = (id: string, name: string, hoursAgo: number) => ({
      id,
      name,
      status: 'done' as const,
      text: 'finished',
      was: null,
      merged: null,
      createdAt: now - hoursAgo * HOUR,
      changedAt: now - hoursAgo * HOUR,
      closedAt: now - hoursAgo * HOUR,
      into: null,
    })
    state.ledger = {
      ...state.ledger,
      overview: {
        ...overview,
        subjects: [...overview.subjects, done('s9', 'Pressure curve', 2), done('s10', 'Pinch sound', 3)],
        serves: { ...overview.serves, s9: 'm2', s10: 'm2' },
      },
    }
    const milestone = viewOf(state, now).statusPage.goal?.milestones.find(m => m.id === 'm2')
    const fold = milestone?.rows.find(r => r.kind === 'done-fold')
    if (!milestone || !fold) throw new Error('the milestone has no done fold')
    Object.assign(Reflect.get(window, '__inboxKept'), { tab: 'overview', statusUnfolded: [fold.id] })
    await import('../src/tab')
    const { read } = await import('../src/tab-ui')
    const { SUBJECTS_ATTRIBUTE } = await import('../src/tab-shown')
    await settle()
    await read()
    await settle()
    await after(1_000)
    const finished = () => document.querySelector<HTMLElement>(`[${SUBJECTS_ATTRIBUTE}="s9"]`)
    const name = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.parent-name')).find(el =>
        el.textContent?.includes(milestone.name),
      )
    const holdsFinished = (el: HTMLElement | null) => {
      const row = finished()
      return el !== null && row !== null && el.contains(row)
    }
    const movedEl = (key: string) => document.querySelector<HTMLElement>(`[data-motion="${key}"]`)
    assert.ok(finished() !== null, 'the open done fold does not list its rows')

    fades.length = 0
    moves.length = 0
    name()?.click()
    await settle()
    assert.ok(
      fades.some(f => f.to === 0 && f.delay === 0 && holdsFinished(f.el)),
      "the done fold's rows do not fade out with the milestone's rows",
    )
    const shrink = moves.find(m => m.heights.at(-1) === 0 && holdsFinished(movedEl(m.key)))
    assert.equal(shrink?.delay, LEAVE_FADE_MS, "the done fold's space does not close once its rows have faded")
    for (let t = 0; t <= ROW_STATE_MS.leaving; t += 100) await after(100)
    assert.equal(finished() === null, true, "the done fold's rows stay drawn after the fold's line has left")

    fades.length = 0
    moves.length = 0
    name()?.click()
    await settle()
    const grow = moves.find(m => m.heights[0] === 0 && holdsFinished(movedEl(m.key)))
    assert.ok(grow !== undefined, "the done fold's rows show before their space opens")
    const fadeIn = fades.find(f => f.from === 0 && f.to === 1 && holdsFinished(f.el))
    assert.ok(fadeIn !== undefined, "the done fold's rows do not fade in")
    assert.ok(fadeIn.delay > 0, "the done fold's rows fade in before their space has opened")
  }, context)
})
