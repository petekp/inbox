import './gpui-stand-in'
import { beforeEach, expect, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import {
  AT_SHELL,
  LEAD,
  WORKER,
  found,
  goTo,
  keyOf,
  later,
  openedOn,
  paintPage,
  startedAfresh,
  terminalOf,
  toAll,
} from './agents'
import type { Panel } from './agents'
import { allOf, setExtraTerminals } from './gpui-stand-in'
import type { Painted } from './gpui-stand-in'

beforeEach(startedAfresh)

const textOf = (n: Painted): string => (n.text ?? '') + n.kids.map(textOf).join('')
const titleOf = (panel: Panel) => textOf(found(paintPage(panel), 'page-title'))
const wordsOn = (panel: Panel) => allOf(paintPage(panel)).flatMap(n => n.text ?? [])

const labels = { [SESSION_LABEL]: WORKER.id, [HOME_LABEL]: WORKER.home, 'herdr.tab': 'tab1', where: 'visor / 3' }
const untitled = { ...terminalOf(WORKER), labels, report: { app: 'antigravity' } }
const FOLDER = '/Users/you/code/visor'

test.each([
  ['its folder', { cwd: FOLDER }, 'visor'],
  ['its folder on Windows', { cwd: 'C:\\Users\\you\\code\\visor' }, 'visor'],
  ['its agent in the home folder', { cwd: '/Users/you' }, 'Antigravity'],
  ['its agent in the home folder on Windows', { cwd: 'C:\\Users\\you' }, 'Antigravity'],
  ['its agent with no folder', {}, 'Antigravity'],
  ['its title over its folder', { cwd: FOLDER, title: 'Pinch to zoom' }, 'Pinch to zoom'],
  ['its terminal name over its folder', { cwd: FOLDER, name: 'pinch' }, 'pinch'],
])('a session in a tab that has only a number goes by %s, on its page and on All', async (_what, facts, name) => {
  const panel = await openedOn(LEAD)
  setExtraTerminals([terminalOf(LEAD), { ...untitled, ...facts }])
  await goTo(panel, WORKER)
  expect(titleOf(panel)).toBe(name)
  toAll(panel)
  expect(wordsOn(panel)).toContain(name)
  expect(wordsOn(panel).join(' ')).not.toContain(WORKER.id)
})

test('a helper with no tab of its own goes by its own title, not by the tab of the session that started it', async () => {
  const panel = await openedOn(LEAD)
  const inTabOfLead = { [SESSION_LABEL]: WORKER.id, [HOME_LABEL]: WORKER.home, where: 'visor / lead' }
  const helper = { ...untitled, parent: LEAD.address, labels: inTabOfLead, title: 'Pinch to zoom' }
  setExtraTerminals([terminalOf(LEAD), helper])
  await goTo(panel, WORKER)
  expect(titleOf(panel)).toBe('Pinch to zoom')
  toAll(panel)
  expect(wordsOn(panel)).toContain('Pinch to zoom')
})

test("a session with no name goes by its folder on its coordinator's page", async () => {
  const panel = await openedOn(LEAD)
  const under = { ...labels, 'fleet.role': 'coordinator', 'fleet.parent': keyOf(LEAD) }
  setExtraTerminals([terminalOf(LEAD), { ...untitled, cwd: FOLDER, labels: under }])
  await goTo(panel, LEAD)
  panel.run([{ type: 'show-tab', tab: 'overview' }])
  later(5_000)
  expect(wordsOn(panel)).toContain('visor')
  expect(wordsOn(panel).join(' ')).not.toContain(WORKER.id)
})

test("a session named by its agent keeps that name once the agent's terminal is back at its shell", async () => {
  const panel = await openedOn(LEAD)
  setExtraTerminals([terminalOf(LEAD), untitled])
  await goTo(panel, WORKER)
  setExtraTerminals([terminalOf(LEAD), { ...untitled, program: AT_SHELL, report: null }])
  await goTo(panel, WORKER)
  expect(titleOf(panel)).toBe('Antigravity')
})
