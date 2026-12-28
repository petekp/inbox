import { expect, test } from 'bun:test'

import { seenByLine } from '../../core/view/steps-rows'
import { drawPanel } from '../src/panel'
import { NOW, onPage, screenOf, style } from './panel-harness'

test('the panel reports as shown the steps and work whose first line is in its window', () => {
  const screen = screenOf()
  const everyId = [...seenByLine(screen.view.steps).values()].flat()
  const ui = { ...onPage, statusUnfolded: ['steps-done', 'also-running'] }
  const drawnAt = (pageTop: number) => drawPanel(screen, { ...ui, pageTop }, 80, NOW, style, 14)
  const last = drawnAt(1000).pageTop
  const everShown = new Set<string>()
  for (let top = 0; top <= last; top++) for (const id of drawnAt(top).shownSubjects) everShown.add(id)

  expect(drawnAt(0).shownSubjects.length).toBeLessThan(everyId.length)
  expect([...everShown].sort()).toEqual([...new Set(everyId)].sort())
  expect(drawPanel(screen, { ...ui, isHelpShown: true }, 80, NOW, style, 14).shownSubjects).toEqual([])
})
