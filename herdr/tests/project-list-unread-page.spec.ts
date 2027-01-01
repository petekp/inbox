import { beforeEach, expect, test } from 'bun:test'

import { HERE, WORKER, buttonOf, later, pathOf, reread, scopedRow, sentOnlyTo, startedAfresh, toTab } from './agents'
import { sessionFiles, typeIn } from './gpui-stand-in'
import { onEmptyPage, openRow, rowOn, save, settled, shown } from './project-pages'

beforeEach(startedAfresh)

test('a reply on a project’s question stays open while the page’s own file can’t be read', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  buttonOf(panel, row, 'Flick')
  panel.press('t')
  panel.paint()
  const { input } = panel.panel
  if (!input) throw new Error('no reply is open')
  typeIn(input.state, 'Ship it')

  sessionFiles.set(pathOf(HERE), '{broken')
  await reread(panel)
  settled(panel)
  expect(shown(panel)).toContain(row)
  expect(panel.panel.input?.state).toBe(input.state)
  panel.click(buttonOf(panel, row, 'Send'))
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')
})

test('a project’s question the person puts off leaves once it has settled, while the page’s own file can’t be read', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  openRow(panel, row)
  sessionFiles.set(pathOf(HERE), '{broken')
  await reread(panel)
  settled(panel)
  panel.click(buttonOf(panel, row, 'Not now'))
  await panel.settle()
  panel.paint()
  expect(shown(panel)).toContain(row)
  later(60_000)
  await reread(panel)
  settled(panel)
  expect(shown(panel)).not.toContain(row)
})

test('a project’s open question stays within reach on every tab, and once closed, while the page’s own file can’t be read', async () => {
  const panel = await onEmptyPage([[WORKER, { asks: ['d11'] }]])
  const row = scopedRow(WORKER, 'd11')
  openRow(panel, row)
  sessionFiles.set(pathOf(HERE), '{broken')
  await reread(panel)
  settled(panel)

  toTab(panel, 'findings')
  settled(panel)
  expect(shown(panel)).toContain(row)
  toTab(panel, 'needsYou')
  settled(panel)
  expect(shown(panel)).toContain(row)
  expect(rowOn(panel, row).isSelected).toBe(false)
  panel.click(buttonOf(panel, row, 'Flick'))
  await panel.settle()
  sentOnlyTo(WORKER, 'd11')

  save(HERE)
  save(WORKER)
  await reread(panel)
  settled(panel)
  expect(shown(panel)).not.toContain(row)
})
