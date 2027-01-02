import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'
import { TRIMMED_NOTE } from '../../core/view/degraded'
import { demoSession } from '../../core/view/demo'
import { CONTROLS_COPY } from '../../core/view/row-controls'
import {
  HERE,
  LEAD,
  SAME_ID,
  WORKER,
  fileOf,
  goTo,
  later,
  now,
  keyOf,
  openByName,
  openedOn,
  type Panel,
  pathOf,
  reread,
  startedAfresh,
  terminalOf,
  toAll,
  withStepNoRowNames,
  writeAsks,
} from './agents'
import { edgesOf } from './box-edges'
import { HELP_LINES, faultsOn } from './box-faults'
import { allOf, sessionFiles, setExtraTerminals } from './gpui-stand-in'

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

const withQuietSession = async (panel: Panel) => {
  const quiet = { ...WORKER, address: 't9', id: 's-quiet' }
  const { labels, ...terminal } = terminalOf(quiet)
  const alone = { ...terminal, labels: { ...labels, 'fleet.parent': undefined, 'fleet.role': undefined } }
  setExtraTerminals([...[LEAD, WORKER].map(a => terminalOf(a)), alone] as never)
  await writeAsks(panel, quiet, false)
  await goTo(panel, LEAD)
  await reread(panel)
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
  expect(faultsOn(atRest(panel))).toEqual([])
  openByName(panel, WORKER)
  expect(faultsOnTabs(panel)).toEqual([])
})

test('projects with nothing for the person have even space in and around each box', async () => {
  const panel = await openedOn(LEAD)
  await writeAsks(panel, WORKER, false)
  toAll(panel)
  expect(faultsOn(atRest(panel))).toEqual([])
  await writeAsks(panel, SAME_ID, false)
  expect(faultsOn(atRest(panel))).toEqual([])
})

test("the rest of a goal's rows and its steps left have even space in and around each box", async () => {
  const panel = await openedOn(LEAD)
  await withQuietSession(panel)
  await withStepNoRowNames(panel, LEAD, 'Release notes written')
  toAll(panel)
  click(panel, `fold press more ${keyOf(LEAD)}`)
  click(panel, `press goal ${keyOf(LEAD)}`)
  expect(faultsOn(atRest(panel))).toEqual([])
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
  click(panel, CONTROLS_COPY.more)
  atRest(panel)
  click(panel, 'Reply')
  expect(faultsOn(atRest(panel))).toEqual([])
})

test('the note on a session the host trimmed keeps to the lines', async () => {
  const panel = await openedOn(HERE)
  sessionFiles.set(pathOf(HERE), JSON.stringify({ ...JSON.parse(fileOf(HERE, now())), trimmed: true }))
  await reread(panel)
  await goTo(panel, HERE)
  const root = atRest(panel)
  expect(allOf(root).some(n => n.text === TRIMMED_NOTE)).toBe(true)
  expect(faultsOn(root)).toEqual([])
})

test.each([
  { kind: 'sign-in', detail: 'authentication_failed' },
  { kind: 'usage-limit', detail: 'rate_limit', resets: '7:33pm' },
])('a $kind banner has even space in and around each box', async stop => {
  const panel = await openedOn(HERE)
  await stopped(panel, stop)
  expect(faultsOn(atRest(panel))).toEqual([])
})
