import { beforeEach, expect, test } from 'bun:test'

import { demoSession } from '../../core/view/demo'
import type { Session } from '../../types'
import { found, startedAfresh } from './agents'
import { NOW } from './fixtures'
import { allOf, openPanel } from './gpui-stand-in'

type Panel = Awaited<ReturnType<typeof openPanel>>

const UNDER = 's3'

beforeEach(startedAfresh)

function namedInStatus(name: string): Session {
  const s = demoSession(NOW, 'Claude')
  const { overview } = s.ledger
  if (!overview) throw new Error('the demo has no Status')
  const subjects = overview.subjects.map(x => (x.id === UNDER ? { ...x, name } : x))

  return { ...s, ledger: { ...s.ledger, overview: { ...overview, subjects } } }
}

async function onStatusNaming(name: string): Promise<Panel> {
  const panel = await openPanel()
  await panel.publish(namedInStatus(name))
  panel.click(found(panel.paint(), 'tab overview'))
  await panel.settle()
  return panel
}

function press(panel: Panel, label: string) {
  const under = allOf(panel.paint()).filter(n => n.id?.startsWith(`box ${UNDER}`))
  const button = under.flatMap(allOf).find(n => n.label === label && n.click !== null)
  if (!button) throw new Error(`no ${label} is drawn under ${UNDER}`)
  panel.click(button)
}

async function broughtIntoView(panel: Panel) {
  const list = found(panel.paint(), 'inbox-list')
  if (!list.scroll) throw new Error('the list tracks no scroll position')
  const already = list.scroll.scrolledTo.length
  for (let draws = 0; draws < 3; draws += 1) {
    await panel.settle()
    panel.paint()
  }

  const asked = list.scroll.scrolledTo.slice(already - 1)
  const [pastEnd, beforeTop] = asked
  if (asked.length !== 2 || pastEnd === undefined || beforeTop === undefined)
    throw new Error(`the list scrolled ${asked.length} times`)

  return { top: list.kids[beforeTop + 1]?.id, pastEnd: list.kids[pastEnd]?.id }
}

const tabOf = (panel: Panel) => panel.panel.page.ui.tab

test('View PR brings the PR below another into view, with its rows, and later draws leave the list where the person scrolls it', async () => {
  const panel = await onStatusNaming('Land #29')
  press(panel, 'View PR')
  expect(await broughtIntoView(panel)).toEqual({ top: 'box pr:acme/visor#29', pastEnd: 'box rule acme/visor#33' })
  expect(tabOf(panel)).toBe('prs')
})

test('View PR on a PR with threads and checks brings in its last row, then its top', async () => {
  const panel = await onStatusNaming('Land #31')
  press(panel, 'View PR')
  expect(await broughtIntoView(panel)).toEqual({ top: 'box pr:acme/visor#31', pastEnd: 'box rule acme/visor#29' })
})

test('View finding brings the finding into view, open', async () => {
  const finding = demoSession(NOW, 'Claude').ledger.findings.at(-1)
  if (!finding) throw new Error('the demo has no finding')
  const panel = await onStatusNaming(finding.title)
  press(panel, 'View finding')
  expect((await broughtIntoView(panel)).top).toBe(`box ${finding.id}`)
  expect(tabOf(panel)).toBe('findings')
  expect(panel.panel.blocks.find(b => b.id === finding.id)).toMatchObject({ isSelected: true })
})

test('View question brings the question into view, open', async () => {
  const panel = await onStatusNaming('Land it')
  press(panel, 'View question')
  const { top } = await broughtIntoView(panel)
  const open = panel.panel.blocks.find(b => b.kind === 'row' && b.isSelected)
  expect(tabOf(panel)).toBe('needsYou')
  expect(top).toBe(`box ${open?.id}`)
})
