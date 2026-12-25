import { expect, test } from 'bun:test'

import { statusListRows } from '../../core/view/status-folds'
import { seenMilestoneIds, seenWorkIds } from '../../core/view/status-page'
import { drawPanel } from '../src/panel'
import { NOW, onPage, screenOf, strip, style } from './panel-harness'

test('the panel reports as shown the Status rows of work whose first line is in its window, at every scroll', () => {
  const screen = screenOf()
  const milestones = screen.view.statusPage.goal?.milestones ?? []
  const inPlace = new Set(milestones.flatMap(m => (m.subject ? [m.subject.id] : [])))
  const listed = statusListRows(screen.view.statusPage).flatMap(r =>
    (r.kind === 'subject' || r.kind === 'child') && seenWorkIds(r).length > 0 && !inPlace.has(r.id)
      ? [{ name: r.name, ids: seenWorkIds(r) }]
      : [],
  )
  const work = [...milestones.map(m => ({ name: m.name, ids: seenMilestoneIds(m) })), ...listed]
  const everyId = work.flatMap(w => w.ids)
  const drawnAt = (pageTop: number) => drawPanel(screen, { ...onPage, pageTop }, 80, NOW, style, 14)
  const last = drawnAt(1000).pageTop
  expect(last).toBeGreaterThan(0)

  const everShown = new Set<string>()
  for (let top = 0; top <= last; top++) {
    const drawn = drawnAt(top)
    const lines = drawn.lines.map(strip)
    const visible = work.filter(w => lines.some(l => l.includes(w.name.split(' ').slice(0, 2).join(' '))))
    expect(drawn.shownSubjects.toSorted()).toEqual(visible.flatMap(w => w.ids).toSorted())
    for (const id of drawn.shownSubjects) everShown.add(id)
  }
  expect(drawnAt(0).shownSubjects.length).toBeLessThan(everyId.length)
  expect([...everShown].sort()).toEqual(everyId.toSorted())
  expect(drawPanel(screen, { ...onPage, isHelpShown: true }, 80, NOW, style, 14).shownSubjects).toEqual([])
})
