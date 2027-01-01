import assert from 'node:assert/strict'
import { test } from 'node:test'
import { choiceId } from '../../core/domain/choices'
import { LOOK_MIN_MS } from '../../core/domain/status-children'
import { DECIDED_ID } from '../../core/view/decided-line'
import { CHOICE_ATTRIBUTE } from '../src/tab-shown'
import { demoOverview, openStatus, setOverview } from './status-tab-fixture'
import { inTab } from './tab-harness'

test('the tab sends as read only the choices whose own line was between its edges for long enough, also after a scroll', async context => {
  await inTab(async ({ window, state, settle, after }) => {
    const now = Date.now()
    const high = { at: now - 2, what: 'Photos stay out', why: '' }
    const low = { at: now - 1, what: 'Sync runs hourly', why: '' }
    setOverview(state, { ...demoOverview(now), decided: [high, low] })
    const top = new Map([
      [choiceId(high), 400],
      [choiceId(low), 5_000],
    ])
    const rectOf = window.HTMLElement.prototype.getBoundingClientRect
    window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const at = top.get(this.getAttribute(CHOICE_ATTRIBUTE) ?? '')
      return at === undefined ? rectOf.call(this) : new window.DOMRect(0, at, 100, 20)
    }
    Object.defineProperty(window.document.documentElement, 'clientHeight', { value: 800, configurable: true })
    await openStatus({ statusUnfolded: [DECIDED_ID] }, settle, after)
    const { takeShownRows } = await import('../src/tab-shown')
    const sentChoices = () => Object.keys(takeShownRows()).filter(id => top.has(id))
    sentChoices()
    if (!document.querySelector(`[${CHOICE_ATTRIBUTE}]`)) {
      const line = Array.from(document.querySelectorAll<HTMLButtonElement>('main button')).find(b =>
        b.textContent?.startsWith('2 decided without you'),
      )
      line?.click()
      await settle()
    }
    assert.equal(document.querySelectorAll(`[${CHOICE_ATTRIBUTE}]`).length, 2)

    const sent: string[] = []
    const lookFor = async (ms: number) => {
      for (let t = 0; t < ms; t += 500) {
        await after(500)
        sent.push(...sentChoices())
      }
    }
    await lookFor(LOOK_MIN_MS + 1_000)
    assert.deepEqual(sent, [choiceId(high)])

    top.set(choiceId(high), -500).set(choiceId(low), 400)
    window.dispatchEvent(new window.Event('scroll'))
    await lookFor(LOOK_MIN_MS + 1_000)
    assert.deepEqual(sent, [choiceId(high), choiceId(low)])
  }, context)
})
