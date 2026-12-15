import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { EMPTY } from '../core/domain/ledger'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { toolAnswer } from '../core/runtime/tools'
import { toolCallText } from '../core/runtime/tool-answer'
import type { Ledger } from '../types'

const NO_PR_VIEWS = { views: {}, branchRef: null }
const NO_PRESSES = { lastActions: {}, turnStartedAt: null }
const record = (
  ledger: Ledger,
  input: Record<string, unknown>,
  now = 1000,
  foundPaths: ReadonlySet<string> = new Set(),
) =>
  toolAnswer(CLAUDE_CODE, ledger, NO_PR_VIEWS, 'record', input, now, NO_PRESSES, TOOL_FIELDS, null, [], [], foundPaths)

const cache = {
  kind: 'question',
  ask: 'Which cache should the API use?',
  context: 'Price lookups are slow',
  options: ['Redis', 'Memcached'],
  option_notes: ['Adds a server', 'Keeps prices in memory'],
  rec: 'Redis',
  why: 'it survives restarts',
}

describe('the record tool', () => {
  test('a question takes options as objects, notes keyed by option text, rec as an index and recommended as rec', () => {
    const objects = record(
      { ...EMPTY, turn: 1 },
      {
        ...cache,
        options: [{ label: 'Redis', description: 'Adds a server' }, { label: 'Memcached' }],
        option_notes: undefined,
        rec: 1,
      },
    )
    expect(objects.ledger.items[0]).toMatchObject({
      options: ['Redis', 'Memcached'],
      optionDescriptions: { Redis: 'Adds a server' },
      rec: 'Memcached',
    })
    expect(objects.result).toContain('Its recommendation is "Memcached".')

    const keyed = record(
      { ...EMPTY, turn: 1 },
      { ...cache, option_notes: { memcached: 'Keeps prices in memory' }, rec: undefined, recommended: 'Redis' },
    )
    expect(keyed.ledger.items[0]).toMatchObject({
      optionDescriptions: { Memcached: 'Keeps prices in memory' },
      rec: 'Redis',
    })
    expect(keyed.result).not.toContain('ignored')

    const glyphs = record({ ...EMPTY, turn: 1 }, { ...cache, options: ['◐', '◫'], option_notes: [], rec: '◫' })
    expect(glyphs.ledger.items[0]?.rec).toBe('◫')
  })

  test('rec names an option by its text or its index alone, with escapes written out decoded in both', () => {
    const escapedOptions = record(
      { ...EMPTY, turn: 1 },
      { ...cache, options: ['\\u21a9', '\\u21aa'], option_notes: [], rec: '↩' },
    )
    expect(escapedOptions.ledger.items[0]).toMatchObject({ options: ['↩', '↪'], rec: '↩' })
    const escapedRec = record(
      { ...EMPTY, turn: 1 },
      { ...cache, options: ['↩', '↪'], option_notes: [], rec: '\\u{21aa}' },
    )
    expect(escapedRec.ledger.items[0]?.rec).toBe('↪')

    for (const rec of ['Redis, since it survives restarts', 'B'])
      expect(record(EMPTY, { ...cache, options: ['A: Redis', 'B: Memcached'], option_notes: [], rec }).result).toBe(
        `Not recorded: rec "${rec}" is none of the options, which are "A: Redis", "B: Memcached". Copy one exactly, or give its index from 0.`,
      )
  })

  test('a record with several problems is refused with each of them, and a field record lacks is named', () => {
    const r = record(EMPTY, {
      kind: 'question',
      context: 'x'.repeat(201),
      options: ['Redis', 'Memcached'],
      option_notes: { Valkey: 'A fork' },
      rec: 5,
      priority: 'high',
    })
    expect(r.ledger).toBe(EMPTY)
    expect(r.result).toBe(
      'Not recorded. Fix each of these and record it again: (1) a question needs an ask. (2) option_notes has a note for "Valkey", which is none of the options. (3) rec 5 is no option\'s index. Give the option\'s text, copied from options. (4) context has 201 characters, more than the 200 the user\'s row shows. It ignored "priority": record has no field by that name.',
    )
    const many = record(EMPTY, {
      ...cache,
      options: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'],
      rec: 'A',
      option_notes: [],
    })
    expect(many.result).toBe('Not recorded: options has 9 options, more than the 8 a row shows.')
  })

  test('option_notes as a list needs one note per option, so a note never lands on another option', () => {
    const three = {
      ...cache,
      options: ['Redis', 'Memcached', 'SQLite'],
      option_notes: ['Adds a server', 'In memory', ''],
    }
    const first = record({ ...EMPTY, turn: 1 }, three)
    expect(first.result).toContain('It has no note on "SQLite"')
    const short = record(first.ledger, { id: 'i1', option_notes: ['Stores the cache on disk'] })
    expect(short.ledger).toBe(first.ledger)
    expect(short.result).toBe(
      'Not recorded: option_notes has 1 note for 3 options. Give one per option, in the order of options, with "" for an option without one. They replace every note it has.',
    )
    const full = record(first.ledger, { id: 'i1', option_notes: ['Adds a server', 'In memory', 'Stores it on disk'] })
    expect(full.ledger.items[0]?.optionDescriptions).toEqual({
      Redis: 'Adds a server',
      Memcached: 'In memory',
      SQLite: 'Stores it on disk',
    })
  })

  test('a record by id replaces only the fields it gives, and new options take their notes and rec with the old ones', () => {
    const first = record({ ...EMPTY, turn: 1 }, cache)
    const reworded = record(first.ledger, {
      id: 'i1',
      ask: 'Which cache should the price API use?',
      why: 'restarts are common',
    })
    expect(reworded.result).toBe(
      'Updated i1, "Which cache should the price API use?": changed its ask and why. The user sees it in the /inbox pane.',
    )
    expect(reworded.personLine).toBe('Updated: Which cache should the price API use?')
    expect(reworded.ledger.items[0]).toMatchObject({
      context: 'Price lookups are slow',
      rec: 'Redis',
      recReason: 'restarts are common',
    })

    const replaced = record(reworded.ledger, { id: 'i1', kind: 'question', options: ['Memcached', 'Valkey'] })
    expect(replaced.result).toContain('changed its options, option_notes, rec and why.')
    expect(replaced.ledger.items[0]).toMatchObject({
      options: ['Memcached', 'Valkey'],
      optionDescriptions: { Memcached: 'Keeps prices in memory' },
      rec: null,
    })
    expect(replaced.ledger.items[0]?.recReason).toBeUndefined()

    expect(record(replaced.ledger, { id: 'i1', rec: 'Valkey' }).ledger.items[0]?.rec).toBe('Valkey')
    expect(record(replaced.ledger, { id: 'i1', rec: 'Redis' }).result).toBe(
      'Not recorded: rec "Redis" is none of the options, which are "Memcached", "Valkey". Copy one exactly, or give its index from 0.',
    )
    expect(record(replaced.ledger, { id: 'i1', kind: 'task' }).result).toBe(
      'Not recorded: i1 is a question, so kind must be question.',
    )
    expect(record(replaced.ledger, { id: 'i1', options: ['Memcached', 'Valkey'] }).result).toBe(
      'Nothing changed: i1, "Which cache should the price API use?", has these fields.',
    )
    expect(record(replaced.ledger, { id: 'i9', ask: 'Anything?' }).result).toBe(
      'Not recorded: no open item or finding has the id i9. Leave out id to record a new one.',
    )
  })

  test('a record of an open question in its words names it, and says a record by id replaces its options', () => {
    const first = record({ ...EMPTY, turn: 1 }, cache)
    const again = record(first.ledger, { ...cache, options: ['Valkey', 'Redis'], option_notes: [], why: undefined })
    expect(again.result).toBe(
      'Already open as i1, "Which cache should the API use?", so this record updated it. It kept its own options. To replace them, record it again with id i1.',
    )
    expect(again.ledger.items[0]?.options).toEqual(['Redis', 'Memcached'])
  })

  test('a finding recorded again with its title takes the new detail, and one recorded by id takes a new title', () => {
    const finding = { kind: 'finding', title: 'Retry delay is hardcoded', detail: 'The delay ignores the config.' }
    const first = record(EMPTY, finding)
    const corrected = record(first.ledger, { ...finding, detail: 'The delay ignores the config file and env.' })
    expect(corrected.result).toBe('Already open as f1, "Retry delay is hardcoded", so this record updated its detail.')
    expect(corrected.ledger.findings[0]?.detail).toBe('The delay ignores the config file and env.')

    const renamed = record(corrected.ledger, { id: 'f1', title: 'Retry delay ignores the config' })
    expect(renamed.result).toBe('Updated f1, "Retry delay ignores the config": changed its title.')
    expect(renamed.ledger.findings.map(f => [f.id, f.title])).toEqual([['f1', 'Retry delay ignores the config']])
  })

  test('an option given twice is refused with both places named', () => {
    const r = record(EMPTY, {
      ...cache,
      options: ['Clock at first failure', 'Clock per send', 'clock at first failure'],
    })
    expect(r.ledger).toBe(EMPTY)
    expect(r.result).toStartWith(
      'Not recorded. Fix each of these and record it again: (1) options 1 and 3 are both "clock at first failure": give each option once.',
    )
  })

  test('a blank option is refused before its notes and previews are matched to options', () => {
    const r = record(EMPTY, {
      ...cache,
      options: ['', 'Keep', 'Delete'],
      option_notes: ['', 'Preserve files', 'Remove files'],
      rec: 'Keep',
    })
    expect(r.ledger).toBe(EMPTY)
    expect(r.result).toBe('Not recorded: item 1 of options has no label.')
    for (const blank of ['\\u0020', { label: '\\u00a0' }]) {
      const escaped = record(EMPTY, { ...cache, options: [blank, 'Keep'], option_notes: undefined, rec: 'Keep' })
      expect(escaped.result).toBe('Not recorded: item 1 of options has no label.')
    }
    const asked = record(EMPTY, { ...cache, option_notes: ['\\u0020', 'Keeps prices in memory'] })
    expect(asked.ledger.items[0]?.optionDescriptions).toEqual({ Memcached: 'Keeps prices in memory' })
    const blankRec = record(asked.ledger, { id: 'i1', rec: '\\u0020', why: 'Memcached is faster' }, 2000)
    expect(blankRec.ledger).toBe(asked.ledger)
    expect(blankRec.result).toStartWith('Not recorded: rec "" is none of the options')
  })

  test('a tool call whose change no session took, or that threw, answers with what is known of its save', async () => {
    expect(await toolCallText('record', async () => '')).toBe(
      'Not recorded: the inbox found no session for this conversation to save it in.',
    )
    const thrown = await toolCallText('close', async () => {
      throw new Error('The session kept changing under this write.')
    })
    expect(thrown).toBe(
      'Not confirmed: the inbox hit an error (The session kept changing under this write.), so this close call may not be saved. Call close again.',
    )
  })
})
