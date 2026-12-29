import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { askItem } from './status-helpers'

import { cellWidth } from '../core/domain/text'
import { leastNameRoom } from '../core/view/steps-owner'
import { wrapped } from '../hooks/pane/terminal-text'
import type { Milestone, Subject } from '../types'
import { LEFT, sessionOf, START, statusOf, stepsOf, withWork } from './steps-helpers'

describe('a step with a current STEP line', () => {
  const lined = (status: Milestone['status'], who: string[], at = LEFT) => {
    const o = statusOf([['Upgrade tested', status]])
    const step = { who, work: 'Test the upgrade', next: 'Large libraries are left', at }
    const s = sessionOf({ ...o, milestones: o.milestones.map(m => ({ ...m, step })) })
    const isTurnRunning = status === 'working'
    const turnsStarted = isTurnRunning ? 3 : 2
    return stepsOf({ ...s, presence: { ...s.presence, isTurnRunning, turnsStarted } }).steps[0]
  }

  test('shows the work to do, what happens next and whom it waits on now', () => {
    expect(lined('queued', ['person', 'agent'])).toMatchObject({
      name: 'Test the upgrade',
      text: 'Large libraries are left',
      owner: { text: 'Needs you', tone: null },
    })
    expect(lined('waits-on-other', ['Harbor Audio', 'agent'])?.owner?.text).toBe('Waits on Harbor Audio')
    expect(lined('queued', ['agent', 'person'])?.owner).toBeNull()
    expect(lined('queued', [])?.owner).toBeNull()
  })

  test('says whom it waits on only once no unfinished step comes before it, or while an ask hangs under it', () => {
    const o = statusOf([
      ['Upgrade tested', 'working'],
      ['Release out', 'queued'],
    ])
    const last = (who: string[], first: Milestone['status'] = 'working', askSubjects = {}) => {
      const step = { who, work: 'Approve the release', next: '', at: LEFT }
      const milestones = o.milestones.map(m => (m.id === 'm1' ? { ...m, status: first } : { ...m, step }))
      const s = sessionOf({ ...o, milestones, askSubjects })
      const items = Object.keys(askSubjects).map(askItem)
      return stepsOf({ ...s, ledger: { ...s.ledger, items } }).steps.at(-1)?.owner ?? null
    }

    expect(last(['person'])).toBeNull()
    expect(last(['Harbor Audio'])).toBeNull()
    expect(last(['person'], 'waits-on-other')).toBeNull()
    expect(last(['person'], 'done')?.text).toBe('Needs you')
    expect(last(['Harbor Audio'], 'dropped')?.text).toBe('Waits on Harbor Audio')
    expect(last(['person'], 'working', { q1: ['m2'] })).toEqual({ text: 'Needs you', tone: 'needsYou' })
  })

  test('waits on nobody while the agent works on it, whoever the line names first', () => {
    expect(lined('working', ['person', 'agent'])?.owner).toBeNull()
    expect(lined('working', ['Harbor Audio'])?.owner).toBeNull()
  })

  test('leaves the person out once what held it up is answered', () => {
    const o = statusOf([['Upgrade tested', 'queued']])
    const step = { who: ['person', 'agent'], work: 'Test the upgrade', next: '', at: LEFT }
    const held = { ...o, milestones: o.milestones.map(m => ({ ...m, step })), askSubjects: { q1: ['m1'] } }

    expect(stepsOf(sessionOf(held)).steps[0]?.owner).toBeNull()
  })

  test('shows its outcome again once it moved after the line was written', () => {
    expect(lined('queued', ['person'], LEFT - 5000)).toMatchObject({ name: 'Upgrade tested', owner: null })
  })
})

test('the word beside a step goes under its name once the name would wrap to more than two lines beside it', () => {
  const names = [
    'Publish',
    'Approve the release',
    'Correct the agenda view so that shared calendars open on the right day',
  ]

  for (const name of names) {
    const least = leastNameRoom(name, cellWidth)
    expect(wrapped(name, least).length).toBeLessThanOrEqual(2)
    expect(name === 'Publish' || wrapped(name, least - 1).length > 2).toBe(true)
  }
})

test('finished work the person does not have yet is listed once, with what must still happen', () => {
  const o = statusOf(START)
  const milestones = o.milestones.map(m => (m.id === 'm1' ? { ...m, stillNeeds: 'It goes in with 2.4' } : m))
  const s = withWork(sessionOf({ ...o, milestones }), { name: 'Fix sync', status: 'done', text: '' })
  const held = s.ledger.overview?.subjects.map(x => ({ ...x, stillNeeds: 'It goes in with 2.4' })) ?? []
  const listed = (subjects: Subject[]) => {
    const { overview } = s.ledger
    return stepsOf({ ...s, ledger: { ...s.ledger, overview: overview && { ...overview, subjects } } }).notIn
  }

  expect(listed(held)?.rows.map(r => (r.kind === 'subject' ? [r.name, r.text] : null))).toEqual([
    ['Fix sync', 'It goes in with 2.4'],
  ])
  expect(listed(held.map(x => ({ ...x, name: 'New sidebar' })))?.rows).toHaveLength(1)
  expect(stepsOf(sessionOf(o)).notIn).toBeNull()
})

test('the note gives each choice the agent made alone in the absence with its reason, also when nothing else changed', () => {
  const decided = [
    { at: LEFT - 1000, what: 'Icons stay flat', why: '' },
    { at: LEFT + 1000, what: 'Photo import is out', why: 'It still crashed.' },
    { at: LEFT + 2000, what: 'Help comes later', why: '' },
  ]
  const o = statusOf(START)
  const { note } = stepsOf(sessionOf({ ...o, decided, decidedSeenAt: LEFT - 500 }, o))

  expect(note?.sentences).toEqual([])
  expect(note?.decided).toEqual([
    expect.objectContaining({ text: 'Help comes later.', why: null }),
    expect.objectContaining({ text: 'Photo import is out.', why: 'It still crashed.' }),
  ])
})
