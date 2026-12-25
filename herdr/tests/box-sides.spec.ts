import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'
import { demoSession } from '../../core/view/demo'
import { HERE, LEAD, WORKER, later, now, openByName, openedOn, type Panel, startedAfresh, toAll } from './agents'
import { edgesOf } from './box-edges'
import { CARD_LINES, HELP_LINES, faultsOn } from './box-faults'
import { allOf } from './gpui-stand-in'

const { LINE_HEIGHT } = await import('../src/paint-theme')
const PANE_W = 368
const UNKNOWN_W = 200

beforeEach(startedAfresh)

const atRest = (panel: Panel) => {
  for (let i = 0; i < 4; i++) {
    const root = panel.paint()
    const drawn = new Map(edgesOf(root, LINE_HEIGHT).map(d => [d.node, d]))
    panel.measure(n => {
      const { left = null, right = null, top = null, bottom = null } = drawn.get(n) ?? {}
      return {
        width: left === null || right === null ? UNKNOWN_W : PANE_W - left - right,
        height: top === null || bottom === null ? LINE_HEIGHT : bottom - top,
      }
    }, root)
    later(1_000)
  }

  return panel.paint()
}

const click = (panel: Panel, name: string) => {
  const target = allOf(panel.paint()).find(n => n.click && (n.id === name || n.label === name))
  if (!target) throw new Error(`no ${name} to press`)
  panel.click(target)
}

const faultsOnTabs = (panel: Panel) => {
  const tabs = allOf(panel.paint()).flatMap(n => (n.id?.startsWith('tab ') && n.click ? [n.id] : []))

  return tabs.flatMap(tab => {
    click(panel, tab)
    return faultsOn(atRest(panel)).map(f => ({ tab, ...f }))
  })
}

const stopped = (panel: Panel, stop: object) =>
  panel.publish({
    ...demoSession(now(), 'Claude Code'),
    stop: { apiError: null, resets: null, at: now(), ...stop },
  } as never)

test('every tab of a session has even space in and around each box', async () => {
  expect(faultsOnTabs(await openedOn(HERE))).toEqual([])
})

test("every tab of a coordinator's page has even space in and around each box", async () => {
  expect(faultsOnTabs(await openedOn(LEAD))).toEqual([])
})

test("All and another terminal's page have even space in and around each box", async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  expect(faultsOn(atRest(panel), CARD_LINES)).toEqual([])
  openByName(panel, WORKER)
  expect(faultsOnTabs(panel)).toEqual([])
})

test('the sections under the cards on All have even space in and around each box when open', async () => {
  const panel = await openedOn(LEAD)
  toAll(panel)
  click(panel, 'button all-prs-toggle')
  click(panel, 'button all-finds-toggle')
  expect(faultsOn(atRest(panel), CARD_LINES)).toEqual([])
})

test('the goal field has even space in and around each box', async () => {
  const panel = await openedOn(HERE)
  click(panel, 'tab overview')
  atRest(panel)
  click(panel, 'button goal 0')
  expect(faultsOn(atRest(panel))).toEqual([])
})

test('Help has even space in and around each box', async () => {
  const panel = await openedOn(HERE)
  click(panel, 'help')
  expect(faultsOn(atRest(panel), HELP_LINES)).toEqual([])
})

test('a row with a reply field has even space in and around each box', async () => {
  const panel = await openedOn(HERE)
  click(panel, 'tab needsYou')
  atRest(panel)
  click(panel, 'Reply')
  expect(faultsOn(atRest(panel))).toEqual([])
})

test.each([
  { kind: 'sign-in', detail: 'authentication_failed' },
  { kind: 'usage-limit', detail: 'rate_limit', resets: '7:33pm' },
])('a $kind banner has even space in and around each box', async stop => {
  const panel = await openedOn(HERE)
  await stopped(panel, stop)
  expect(faultsOn(atRest(panel))).toEqual([])
})
