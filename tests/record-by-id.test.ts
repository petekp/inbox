import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import type { AskBelow } from '../core/domain/ask-match'
import { EMPTY } from '../core/domain/ledger'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { toolAnswer } from '../core/runtime/tools'
import type { Ledger } from '../types'

const NO_PR_VIEWS = { views: {}, branchRef: null }
const NO_PRESSES = { lastActions: {}, turnStartedAt: null }
const record = (ledger: Ledger, input: Record<string, unknown>, below: readonly AskBelow[] = []) =>
  toolAnswer(CLAUDE_CODE, ledger, NO_PR_VIEWS, 'record', input, 1000, NO_PRESSES, TOOL_FIELDS, null, [], below)

const deploy = {
  kind: 'question',
  ask: 'Deploy to production now?',
  context: 'The build passed',
  options: ['Yes', 'No'],
  option_notes: ['Ships it', 'Waits'],
  rec: 'Yes',
  why: 'the build passed',
}

function opened(...inputs: Record<string, unknown>[]): Ledger {
  return inputs.reduce<Ledger>((ledger, input) => record(ledger, input).ledger, { ...EMPTY, turn: 1 })
}

describe('a record by id', () => {
  test('keeps the ask and options of a question linked to a dialog, and takes its other fields', () => {
    const ledger = opened(deploy)
    const linked: Ledger = {
      ...ledger,
      items: ledger.items.map(i => ({ ...i, dialog: { callId: 'call-1', index: 0, question: i.ask } })),
    }
    const reasked = record(linked, { id: 'i1', ask: 'Deploy to staging only?' })
    expect(reasked.ledger).toBe(linked)
    expect(reasked.result).toStartWith('Not recorded: i1 copies a question in your open dialog')
    expect(record(linked, { id: 'i1', options: ['Yes', 'Later'] }).ledger).toBe(linked)

    const reordered = record(linked, { id: 'i1', options: ['No', 'Yes'], context: 'The build and smoke tests passed' })
    expect(reordered.ledger.items[0]).toMatchObject({
      ask: 'Deploy to production now?',
      context: 'The build and smoke tests passed',
      dialog: { callId: 'call-1', question: 'Deploy to production now?' },
    })
  })

  test('refuses an ask that another open question, a closed one or a session below already asks', () => {
    const notes = { kind: 'question', ask: 'Publish the release notes?', options: ['Yes', 'No'] }
    const cache = { kind: 'question', ask: 'Delete the build cache folder?', options: ['Yes', 'No'] }
    const ledger = opened(deploy, notes, cache)
    const dismissed = record(ledger, { kind: 'question', ask: 'Rename the release branch?', options: ['Yes', 'No'] })
    const closed: Ledger = {
      ...dismissed.ledger,
      items: dismissed.ledger.items.filter(i => i.id !== 'i4'),
      closed: [
        {
          id: 'i4',
          kind: 'question',
          ask: 'Rename the release branch?',
          outcome: 'Dismissed',
          how: 'dismissed',
          at: 1000,
        },
      ],
    }

    const open = record(closed, { id: 'i1', ask: 'Publish the release notes?' })
    expect(open.ledger).toBe(closed)
    expect(open.result).toBe('Not recorded: the open question i2, "Publish the release notes?", asks this.')
    expect(record(closed, { id: 'i1', ask: 'Rename the release branch?' }).result).toBe(
      'Not recorded: the user dismissed it. If they ask for it back, record it again with id i4.',
    )
    const below = [{ kind: 'question' as const, ask: 'Tag the release build?', tab: 'Release', terminal: 'claude' }]
    expect(record(closed, { id: 'i1', ask: 'Tag the release build?' }, below).result).toBe(
      'Not recorded: Release (claude) already has this open: "Tag the release build?". Name that tab in your reply.',
    )

    const reworded = record(closed, { id: 'i2', ask: 'Publish the release notes today?' })
    expect(reworded.ledger.items.find(i => i.id === 'i2')?.ask).toBe('Publish the release notes today?')
  })

  test('of a closed question says to ask it in the reply exactly when a new record of it would be refused', () => {
    const ledger = opened(deploy)
    const item = ledger.items[0]
    if (!item) throw new Error('the deploy question was not recorded')
    const closedAs = (how: 'update' | 'answered' | 'expired', outcome: string): Ledger => ({
      ...ledger,
      items: [],
      closed: [{ id: 'i1', kind: 'question', ask: item.ask, outcome, how, at: 1000, item }],
    })
    const settledInReply = 'Do not record it again. If they bring it up, ask it in your reply.'
    const recordedAnew = 'Leave out id to record a new one.'

    for (const [ledgerClosed, advice] of [
      [closedAs('update', 'Yes'), settledInReply],
      [closedAs('answered', 'List the choices'), recordedAnew],
      [closedAs('expired', 'Expired'), recordedAnew],
    ] as const) {
      expect(record(ledgerClosed, { id: 'i1', context: 'The build passed again' }).result).toEndWith(advice)
      const isRecordedAnew = !record(ledgerClosed, deploy).result.startsWith('Not recorded')
      expect(isRecordedAnew).toBe(advice === recordedAnew)
    }
  })

  test('replaces every note and preview when it gives option_notes or previews', () => {
    const ledger = opened({ ...deploy, previews: ['/a.png', '/b.png'] })
    const r = record(ledger, { id: 'i1', option_notes: ['', 'Waits a day'], previews: ['', '/b2.png'] })
    expect(r.ledger.items[0]?.optionDescriptions).toEqual({ No: 'Waits a day' })
    expect(r.ledger.items[0]?.optionPreviews).toEqual({ No: '/b2.png' })
    expect(record(ledger, { id: 'i1', context: 'Smoke tests passed' }).ledger.items[0]).toMatchObject({
      optionDescriptions: { Yes: 'Ships it', No: 'Waits' },
      optionPreviews: { Yes: '/a.png', No: '/b.png' },
    })
  })

  test('marks a question a design choice once it gives a preview for each option', () => {
    const r = record(opened(deploy), { id: 'i1', previews: ['/a.png', '/b.png'] })
    expect(r.ledger.items[0]?.isDesignChoice).toBe(true)
    expect(r.result).toStartWith('Updated i1, "Deploy to production now?": changed its previews and design_choice.')
  })

  test('holds a new why to its limit when the question keeps its recommendation', () => {
    const ledger = opened(deploy)
    const r = record(ledger, { id: 'i1', why: 'x'.repeat(121) })
    expect(r.ledger).toBe(ledger)
    expect(r.result).toBe("Not recorded: why has 121 characters, more than the 120 the user's row shows.")
    expect(record(ledger, { id: 'i1', options: ['Ship', 'Wait'], why: 'x'.repeat(121) }).result).toStartWith(
      'Updated i1',
    )
  })

  test('keeps whether a question stops the agent until a record says otherwise', () => {
    const ledger = opened({ ...deploy, stops_work: false })
    expect(ledger.items[0]?.stopsWork).toBe(false)
    expect(record(ledger, { id: 'i1', context: 'Smoke tests passed' }).ledger.items[0]?.stopsWork).toBe(false)

    const byId = record(ledger, { id: 'i1', stops_work: true })
    expect(byId.ledger.items[0]?.stopsWork).toBe(true)
    expect(byId.ledger.items[0]?.stopsWorkChangedAt).toHaveLength(1)
    expect(byId.result).toStartWith('Updated i1, "Deploy to production now?": changed its stops_work.')

    const inItsWords = record(ledger, { ...deploy, stops_work: true })
    expect(inItsWords.ledger.items.map(i => i.stopsWork)).toEqual([true])
    expect(inItsWords.result).toContain('changed its stops_work')
    expect(record(byId.ledger, deploy).ledger.items[0]?.stopsWork).toBe(true)
  })

  test('reads whether a question stops the agent when it is given as text', () => {
    const ledger = opened({ ...deploy, stops_work: 'false' })
    expect(ledger.items[0]?.stopsWork).toBe(false)
    expect(record(ledger, { id: 'i1', stops_work: 'True' }).ledger.items[0]?.stopsWork).toBe(true)
    expect(record(ledger, { id: 'i1', stops_work: 'yes' }).result).toBe(
      'Not recorded: stops_work must be true or false.',
    )
    expect(record(EMPTY, { ...deploy, stops_work: null }).result).toStartWith('Recorded.')
  })

  test('keeps no word on whether a task stops the agent', () => {
    const task = { kind: 'task', ask: 'Sign in to the staging console', steps: ['https://example.com/login'] }
    expect(opened({ ...task, stops_work: true }).items.map(i => [i.kind, i.stopsWork])).toEqual([['task', undefined]])
    const asTask = record(opened({ ...deploy, stops_work: true }), { id: 'i1', kind: 'task' })
    expect(asTask.ledger.items.map(i => [i.kind, i.stopsWork])).toEqual([['task', undefined]])
  })
})
