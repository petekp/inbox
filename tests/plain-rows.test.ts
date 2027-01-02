import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY, upgradeLedger } from '../core/domain/ledger'
import { applyUpdate } from '../core/domain/ledger-update'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { plainText } from '../core/domain/plain-text'
import { parseReply } from '../core/domain/reply-parse'
import { drawableText } from '../core/domain/text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { recordById } from '../core/runtime/record-by-id'
import { recordItem } from '../core/runtime/record-tool'
import { toolAnswer } from '../core/runtime/tools'
import type { AskBelow } from '../core/domain/ask-match'
import type { Ledger } from '../types'

const record = (input: Record<string, unknown>, ledger: Ledger = { ...EMPTY, turn: 1 }) =>
  recordItem(CLAUDE_CODE, ledger, input, 1, TOOL_FIELDS, [])

describe('plainText', () => {
  test('removes the markers of bold, italic, strikethrough, code, bullets, headings and fences', () => {
    const cases: [string, string][] = [
      ['**Merge** the *new* ~~old~~ _branch_?', 'Merge the new old branch?'],
      ['Run `npm test` in `core/domain`', 'Run npm test in core/domain'],
      ['- Keep it\n* Drop it', 'Keep it\nDrop it'],
      ['## Plan\nShip it', 'Plan\nShip it'],
      ['```sh\nnpm test\n```', 'npm test\n'],
      ['**`a.ts`** is **not *done***', 'a.ts is not done'],
    ]
    for (const [written, plain] of cases) expect(plainText(written)).toBe(plain)
  })

  test('keeps the characters of paths, file patterns, code names, commands and sums', () => {
    const kept = [
      'Delete *.log and *.tmp?',
      'Lint *.ts,*.tsx only?',
      'Keep build/*.o build/*.a?',
      'Match src/**/*.ts and tests/**/*.ts?',
      'Rename snake_case_name in my_app/some_file_name.ts?',
      'Move __init__.py and _app.tsx, _document.tsx?',
      'Pass **kwargs and **opts?',
      'Select count(*), sum(*)?',
      'Run it at 0 * * * * or * * * * *?',
      '2 * 3 * 4 is 24',
      'grep -rn "a_b" . | sort -u',
      '# of users > 5 MB',
      'Call fn[i](x) first?',
    ]
    for (const text of kept) expect(plainText(text)).toBe(text)
  })

  test('keeps every character inside code', () => {
    const cases: [string, string][] = [
      ['Rename `_foo` to `foo_`', 'Rename `_foo` to `foo_`'],
      ['Use `*const T` not `T*`', 'Use `*const T` not `T*`'],
      ['**Delete** `build_*`?', 'Delete build_*?'],
      ['```sh\n# Install deps\nnpm ci\n```', '```sh\n# Install deps\nnpm ci\n```'],
      ['Apply:\n```diff\n- old\n+ new\n```', 'Apply:\n```diff\n- old\n+ new\n```'],
    ]
    for (const [written, plain] of cases) expect(plainText(written)).toBe(plain)
  })

  test('changes nothing in a text it has cleaned', () => {
    const texts = [
      '- **Use `**kwargs** or *x*`** in [the docs](docs/a.md)',
      '* - ## Nested',
      '[[a](https://example.com/a)](https://example.com/b)',
      '**a *b* c** `[x](https://example.com)`',
      '\x1b[31m**a**\x1b[0m [b](https://example.com) `\x1b[1mc\x1b[0m`',
    ]
    for (const text of texts) expect(plainText(plainText(text))).toBe(plainText(text))
  })

  test('removes the markers beside a color code, and keeps the code where it stood', () => {
    const cases: [string, string][] = [
      ['\x1b[31m- item\x1b[0m', '\x1b[31mitem\x1b[0m'],
      ['a\x1b[31m_b_\x1b[0mc', 'a\x1b[31m_b_\x1b[0mc'],
      ['*\x1b[31m*Merge**\x1b[0m it', '\x1b[31mMerge\x1b[0m it'],
    ]
    for (const [written, plain] of cases) expect(plainText(written)).toBe(plain)
  })
})

describe('an agent record', () => {
  test('keeps the color codes of a title beside its plain words, and draws the words without them', () => {
    const cases: [string, string, string][] = [
      ['\x1b[31mred\x1b[0m text [link](https://example.com/a)', 'red text link', 'Seen twice. (https://example.com/a)'],
      ['\x1b[1m**Bold**\x1b[0m and \x1b[32mgreen\x1b[0m', 'Bold and green', 'Seen twice.'],
      ['[\x1b[4mlink\x1b[0m](\x1b[34mhttps://example.com/a\x1b[0m)', 'link', 'Seen twice. (https://example.com/a)'],
    ]
    for (const [title, words, detail] of cases) {
      const [finding] = record({ kind: 'finding', title, detail: 'Seen twice.' }).ledger.findings
      expect(finding?.title).toContain('\x1b[')
      expect(drawableText(finding?.title ?? '')).toBe(words)
      expect(finding?.detail).toBe(detail)
    }
  })

  test('keeps the color codes of an option beside its link, since an answer sends it as written', () => {
    const option = '\x1b[1mWait\x1b[0m for [the fix](https://example.com/a)'
    const [item] = record({ kind: 'question', ask: 'Ship it?', options: [option, 'No'] }).ledger.items
    expect(item?.options).toEqual(['\x1b[1mWait\x1b[0m for the fix', 'No'])
    expect(item?.helps).toEqual([{ kind: 'link', url: 'https://example.com/a', name: 'the fix' }])
  })

  test('draws a link as its label and adds a button that opens it', () => {
    const { ledger } = record({
      kind: 'question',
      ask: 'Merge [the **dialog** fix](https://github.com/acme/app/pull/12)?',
      context: 'The log is at [run.log](/tmp/run.log:12).',
      options: ['**Merge**', { label: '`Wait`', description: 'Until *CI* passes' }],
      rec: '**Merge**',
      why: 'It is `green`',
    })
    expect(ledger.items[0]).toMatchObject({
      ask: 'Merge the dialog fix (#12)?',
      context: 'The log is at run.log.',
      options: ['Merge', 'Wait'],
      rec: 'Merge',
      recReason: 'It is green',
      optionDescriptions: { Wait: 'Until CI passes' },
      helps: [
        { kind: 'link', url: 'https://github.com/acme/app/pull/12', name: 'the dialog fix' },
        { kind: 'open', path: '/tmp/run.log' },
      ],
    })
  })

  test('keeps two questions apart when only the pull request they link to differs', () => {
    const asking = (n: number) => ({
      kind: 'question',
      ask: `Merge [the fix](https://github.com/acme/app/pull/${n})?`,
      options: ['Yes', 'No'],
    })
    const first = record(asking(12)).ledger
    const { ledger } = record(asking(13), record(asking(12), first).ledger)
    expect(ledger.items.map(i => i.ask)).toEqual(['Merge the fix (#12)?', 'Merge the fix (#13)?'])
  })

  test('knows a linked ask as the plain one, in a session below and in one closed this turn', () => {
    const plain = { kind: 'question', ask: 'Merge the fix into next?', options: ['Yes', 'No'] }
    const linked = { ...plain, ask: 'Merge [the fix](https://example.com/builds/the-dialog-fix) into next?' }
    const call = (tool: 'record' | 'close', input: Record<string, unknown>, ledger: Ledger, below: AskBelow[] = []) =>
      toolAnswer(
        CLAUDE_CODE,
        ledger,
        { views: {}, branchRef: null },
        tool,
        input,
        5,
        { lastActions: {}, turnStartedAt: 1 },
        TOOL_FIELDS,
        null,
        [],
        below,
      )
    const start: Ledger = { ...EMPTY, turn: 1 }
    expect(
      call('record', linked, start, [{ kind: 'question', ask: plain.ask, tab: 'Build', terminal: 't7' }]).ledger,
    ).toBe(start)

    const open = call('record', plain, start).ledger
    const closed = call('close', { id: open.items[0]?.id, answer: 'Yes' }, open).ledger
    expect(closed.items).toEqual([])
    expect(call('record', linked, closed).ledger.items.map(i => i.id)).toEqual(open.items.map(i => i.id))
  })

  test('keeps the address of a link no button can open', () => {
    const { ledger } = record({
      kind: 'question',
      ask: 'Follow [the plan](docs/plan.md) or [docs/b.md](docs/b.md)?',
      options: ['Yes'],
    })
    expect(ledger.items[0]?.ask).toBe('Follow the plan (docs/plan.md) or docs/b.md?')
    expect(ledger.items[0]?.helps).toEqual([])
  })

  test('keeps the address of a link when the question already has as many buttons as fit', () => {
    const first = record({
      kind: 'question',
      ask: 'Ship it?',
      options: ['Yes'],
      steps: ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'],
    }).ledger
    const context = 'See [a](https://example.com/a) and [the run](https://example.com/run)'
    const { ledger } = recordById(CLAUDE_CODE, first, { id: first.items[0]?.id, context }, 2, TOOL_FIELDS)
    expect(ledger.items[0]?.context).toBe('See a and the run (https://example.com/run)')
    expect(ledger.items[0]?.helps).toHaveLength(3)
  })

  test('keeps the characters of a command step', () => {
    const { ledger } = record({ kind: 'task', ask: 'Clear the **logs**', steps: ['rm build/*.log && echo "**done**"'] })
    expect(ledger.items[0]?.ask).toBe('Clear the logs')
    expect(ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'rm build/*.log && echo "**done**"', name: null },
    ])
  })

  test('moves the address of a link in a finding title to its detail', () => {
    const { ledger } = record({
      kind: 'finding',
      title: '**Slow** query in [the report](https://example.com/r)',
      detail: 'It takes `9 s`.',
    })
    expect(ledger.findings[0]).toMatchObject({
      title: 'Slow query in the report',
      detail: 'It takes 9 s. (https://example.com/r)',
    })
  })

  test('cleans a later record of the same question and keeps its steps', () => {
    const first = record({
      kind: 'question',
      ask: 'Ship it?',
      options: ['Yes'],
      steps: ['https://example.com/a'],
    }).ledger
    const id = first.items[0]?.id
    const { ledger } = recordById(
      CLAUDE_CODE,
      first,
      { id, context: 'See **[the run](https://example.com/run)**' },
      2,
      TOOL_FIELDS,
    )
    expect(ledger.items[0]?.context).toBe('See the run')
    expect(ledger.items[0]?.helps.map(h => (h.kind === 'link' ? h.url : h.kind))).toEqual([
      'https://example.com/a',
      'https://example.com/run',
    ])
  })
})

describe('an update from the inbox model', () => {
  test('saves a new question as plain words', () => {
    const reply = parseReply('NEW: decide | 1 | Rename `greet.mjs` to **hello.mjs**? | *Yes* / No | *Yes*')
    if (!reply) throw new Error('the reply did not parse')
    const [item] = applyUpdate({ ...EMPTY, turn: 1 }, reply, 1, 1).items
    expect(item).toMatchObject({ ask: 'Rename greet.mjs to hello.mjs?', options: ['Yes', 'No'], rec: 'Yes' })
  })
})

describe('a saved ledger', () => {
  test('is cleaned when it is read, the same way each time', () => {
    const { ledger } = record({ kind: 'question', ask: 'Ship it?', options: ['Yes', 'No'], rec: 'Yes' })
    const [item] = ledger.items
    if (!item) throw new Error('no question was recorded')
    const saved: Ledger = {
      ...ledger,
      items: [
        {
          ...item,
          ask: 'Ship [it](https://example.com/it)?',
          options: ['**Yes**', 'No'],
          rec: '**Yes**',
          optionDescriptions: { '**Yes**': 'Uses `main`' },
        },
      ],
    }
    const read = upgradeLedger(saved)
    expect(read.items[0]).toMatchObject({
      ask: 'Ship it?',
      options: ['Yes', 'No'],
      rec: 'Yes',
      optionDescriptions: { Yes: 'Uses main' },
      helps: [{ kind: 'link', url: 'https://example.com/it', name: 'it' }],
    })
    expect(upgradeLedger(read)).toEqual(read)
  })
})
