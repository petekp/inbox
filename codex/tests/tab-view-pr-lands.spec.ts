import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMPTY_SESSION_STATUS } from '../../core/domain/status-limits'
import { demoSession } from '../../core/view/demo'
import { SCROLL_FADE_PT } from '../../core/view/scroll-fades'
import { inTab } from './tab-harness'

test('View PR on a Status row in the Codex tab scrolls the whole block of the PR it names into view', async context => {
  await inTab(async ({ window, state, settle, reduceMotion }) => {
    const demo = demoSession(Date.now(), 'Codex')
    const step = {
      id: 'm1',
      name: 'Pinch',
      status: 'waits-on-other' as const,
      text: '#31 is in review',
      was: null,
      changedAt: 1,
      closedAt: null,
    }
    const goal = {
      text: 'Pinch to zoom',
      setAt: 1,
      metAt: null,
      was: null,
      isAwaitingMilestones: false,
      source: 'inferred' as const,
    }
    const named = demo.prViews.views['acme/visor#31']
    if (!named) throw new Error('the demo has no PR #31')
    const above = { ...named, ref: 'acme/visor#40', number: 40, threads: [], checks: [] }
    state.prViews = { ...demo.prViews, views: { [above.ref]: above, [named.ref]: named } }
    state.ledger = {
      ...state.ledger,
      items: [],
      prs: [above.ref, named.ref],
      overview: { ...EMPTY_SESSION_STATUS, goal, milestones: [step] },
    }
    const blockOf = (ref: string) => document.querySelector<HTMLElement>(`.pr-entry[data-id="pr:${ref}"]`)
    const page = window.document.documentElement
    const block = { top: 900, height: 200 }
    const height = 500
    Object.defineProperties(page, { clientHeight: { get: () => height }, scrollHeight: { get: () => 2_000 } })
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      const el = this as unknown as HTMLElement
      const top = (el === blockOf(named.ref) ? block.top : 0) - page.scrollTop
      return new window.DOMRect(0, top, 100, el === blockOf(named.ref) ? block.height : 20)
    }
    reduceMotion()
    await import('../src/tab')
    await settle()
    const press = async (label: string) => {
      const button = Array.from(document.querySelectorAll('button')).find(
        b => b.textContent?.includes(label) || b.title === label,
      )
      if (!button) throw new Error(`${label} is not drawn`)
      button.click()
      await settle()
    }
    await press('Status')
    await press('View PR')
    assert.equal(page.scrollTop, block.top + block.height + SCROLL_FADE_PT.bottom - height)
  }, context)
})
