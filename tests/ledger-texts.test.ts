import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE, MAX_TOOL_DESCRIPTION, guidedCloseDescription } from '../core/domain/model-text'
import { answerNote, carryText, questionNumbers } from '../core/domain/inbox-text'
import { flattenConversation } from '../core/domain/conversation'
import { transcriptCatchUpPrompt } from '../core/domain/catch-up-text'
import { statusCatchUpPrompt, statusPrompt } from '../core/domain/status-prompt'
import { buildPrompt } from '../core/domain/ledger-prompt'
import { EMPTY } from '../core/domain/ledger'
import { applyUpdate } from '../core/domain/ledger-update'
import { parseReply, tasksRunBy } from '../core/domain/reply-parse'
import { readCommandRow, resetTime, stopKindOf } from '../hooks/mod/claude'
import { herdrTokens } from '../core/remote/herdr'
import { parseInline } from '../core/view/inline'
import { EMPTY_SESSION_STATUS } from '../core/domain/status-limits'
import { emptySession } from '../core/view/session-files'
import { sessionView } from '../core/view/session-view'
import { agentTools } from '../core/runtime/tools'
import type { Dialog, Ledger, Stop } from '../types'
import { withApiError } from '../core/domain/stops'
import { REPLY } from './ledger-helpers'

describe('answerNote', () => {
  const ledger = applyUpdate({ ...EMPTY, turn: 1 }, parseReply(REPLY)!, 1, 1)

  test('maps numbered answers to the latest batch by label', () => {
    const note = answerNote({ ...ledger, turn: 2 }, '1. yes\n2. keep it')
    expect(note).toContain('1 → "Rename greet.mjs to hello.mjs?"')
    expect(note).toContain('2 → "Cut CHANGELOG.md down to this release?"')
  })

  test('maps answers written on one line', () => {
    const note = answerNote({ ...ledger, turn: 2 }, '1. node 2. yes')
    expect(note).toContain('2 → "Cut CHANGELOG.md down to this release?"')
  })

  test('does not read a number mid-sentence as an answer', () => {
    expect(answerNote({ ...ledger, turn: 2 }, 'i was looking at bullet 2. it reads oddly')).toBe(null)
  })

  test('offers the recommendations for a bare "go"', () => {
    expect(answerNote({ ...ledger, turn: 2 }, 'go')).toContain('recommended: Yes')
  })

  test('ignores numbers once the batch is a turn old', () => {
    expect(answerNote({ ...ledger, turn: 3 }, '1. yes')).toBe(null)
  })

  test('says nothing for an ordinary prompt', () => {
    expect(answerNote({ ...ledger, turn: 2 }, 'can you also fix the toolbar?')).toBe(null)
  })
})

describe('questionNumbers', () => {
  const batch = applyUpdate(
    { ...EMPTY, turn: 1 },
    parseReply(
      [
        'NEW: decide | - | Rename greet.mjs? | Yes / No | -',
        'NEW: do | - | Test pinch zoom | - | -',
        'NEW: decide | - | Cut CHANGELOG.md? | Yes / No | -',
      ].join('\n'),
    )!,
    1,
    1,
  )

  test('numbers questions by their place in the whole batch, as answerNote reads "3. yes"', () => {
    expect([...questionNumbers(batch, 2)]).toEqual([
      ['i1', 1],
      ['i3', 3],
    ])
    expect(answerNote({ ...batch, turn: 2 }, '3. yes')).toContain('3 → "Cut CHANGELOG.md?"')
  })

  test('numbers only labeled items when any label has a number', () => {
    const labeled = { ...batch, items: batch.items.map(i => (i.id === 'i2' ? { ...i, label: '2' } : i)) }
    expect([...questionNumbers(labeled, 2)]).toEqual([])
    const both = { ...batch, items: batch.items.map(i => (i.id === 'i3' ? { ...i, label: 'D4' } : i)) }
    expect([...questionNumbers(both, 2)]).toEqual([['i3', 4]])
    const anId = { ...batch, items: batch.items.map(i => (i.id === 'i3' ? { ...i, label: 'f235 report' } : i)) }
    expect([...questionNumbers(anId, 2)].map(([, n]) => n)).not.toContain(235)
  })

  test('numbers nothing once the batch is a turn old', () => {
    expect(questionNumbers(batch, 3).size).toBe(0)
  })
})

describe('buildPrompt', () => {
  test('a long reply keeps its opening and its closing question, and long activity keeps its latest lines', () => {
    const reply = `Summary of the work.\n${'Detail line.\n'.repeat(2000)}Ship it now, or wait for review?`
    const activity = Array.from({ length: 400 }, (_, i) => `edited file-${i}.ts`)
    const ex = { person: 'go', trigger: null, activity, reply, turn: 1, press: null, screen: '', tasks: [] }
    const prompt = buildPrompt(EMPTY, ex)
    expect(prompt).toContain('Summary of the work.')
    expect(prompt).toContain('Ship it now, or wait for review?')
    expect(prompt).toContain('edited file-399.ts')
    expect(prompt).toContain('…[cut]')
  })

  test('the ledger and Status see the requests and a later withdrawal, including on transcript recovery', () => {
    const detail = 'The checks passed. '.repeat(480)
    const notes = 'May I send the release notes to the customer? Send or wait. I recommend waiting.'
    const edit = "I won't change the onboarding page without your OK."
    const cancel = 'Never mind the onboarding edit. The owner already fixed it.'
    const held = 'I will post the change log once you confirm.'
    const sent = 'I emailed the release notes to the customer.'
    const reply = [detail, notes, detail, edit, detail, cancel, detail, held, detail, sent, detail].join('\n')
    const ex = {
      person: 'Check the docs',
      trigger: null,
      activity: [],
      reply,
      turn: 1,
      press: null,
      screen: '',
      tasks: [],
    }
    const input = { last: null, asks: [], tasks: [], now: 1 }
    const transcript = flattenConversation([{ role: 'agent', text: reply, activity: [] }])
    const prompts = [
      buildPrompt(EMPTY, ex),
      statusPrompt(input, ex),
      transcriptCatchUpPrompt(EMPTY, '', transcript),
      statusCatchUpPrompt(input, transcript),
    ]
    for (const prompt of prompts) {
      expect(prompt.indexOf(notes)).toBeGreaterThan(-1)
      expect(prompt.indexOf(edit)).toBeGreaterThan(prompt.indexOf(notes))
      expect(prompt.indexOf(cancel)).toBeGreaterThan(prompt.indexOf(edit))
      expect(prompt.indexOf(held)).toBeGreaterThan(prompt.indexOf(cancel))
      expect(prompt.indexOf(sent)).toBeGreaterThan(prompt.indexOf(held))
      expect(prompt.split(notes).length).toBe(2)
    }
    expect(transcript.length).toBeLessThanOrEqual(6014)
  })

  test('a question near the end keeps the surrounding report and the newest request in a dense list', () => {
    const progress = 'Completed the migration to UTC.'
    const ask = 'May I send the release notes to the customer?'
    const detail = 'More detail. '.repeat(1000)
    const closing = detail + progress + detail.slice(0, 5500) + 'Your call?'
    const checklist = ('Check done? ' + 'x'.repeat(135) + '\n').repeat(70)
    const dense = [detail, checklist, ask, detail].join('\n')
    const ex = { person: 'Check the docs', trigger: null, activity: [], turn: 1, press: null, screen: '', tasks: [] }
    expect(buildPrompt(EMPTY, { ...ex, reply: closing })).toContain(progress)
    expect(buildPrompt(EMPTY, { ...ex, reply: dense })).toContain(ask)
    expect(flattenConversation([{ role: 'agent', text: dense, activity: [] }])).toContain(ask)
  })

  test('a clipped example cannot change which command a numbered copy uses', () => {
    const example = '```txt\n' + 'Example question?\n'.repeat(1000) + '```'
    const command = 'echo ready'
    const ask = 'May I publish the release notes?'
    const reply = [example, ask, '```sh', command, '```', 'More detail. '.repeat(900)].join('\n')
    const ex = {
      person: 'Check the docs',
      trigger: null,
      activity: [],
      reply,
      turn: 1,
      press: null,
      screen: '',
      tasks: [],
    }
    const transcript = flattenConversation([{ role: 'agent', text: reply, activity: [] }])
    for (const [prompt, source, number] of [
      [buildPrompt(EMPTY, ex), ex, 2],
      [transcriptCatchUpPrompt(EMPTY, '', transcript), transcript, 1],
    ] as const) {
      expect(prompt).toContain(ask)
      expect(prompt).toContain(`[block ${number}]\n\`\`\`sh\n${command}`)
      const update = parseReply(
        `NEW: decide | - | ${ask} | Send / Wait | - | -\nHELP: new 1 | copy | block ${number} | Check`,
        source,
      )
      expect(update?.added[0]?.helps).toMatchObject([{ kind: 'copy', text: command }])
    }
  })

  test('a block cut in the middle keeps both ends, and only the full reply can copy it', () => {
    const code = Array.from({ length: 300 }, (_, i) => `const value${i} = ${i}`).join('\n')
    const ask = 'Should I merge it?'
    const reply = ['Here is the patch.', '```ts', code, '```', 'More detail. '.repeat(600), ask].join('\n')
    const patch = reply.slice(0, reply.indexOf('More detail.')) + ask
    const ex = { person: 'go', trigger: null, activity: [], reply, turn: 1, press: null, screen: '', tasks: [] }
    const transcript = flattenConversation([{ role: 'agent', text: patch, activity: [] }])
    const prompt = buildPrompt(EMPTY, ex)
    expect(prompt).toContain('[block 1]')
    expect(prompt).toContain('const value299 = 299')
    for (const shown of [prompt, transcript]) {
      expect(shown).toContain('const value0 = 0')
      expect(shown).toContain('…[cut]')
      expect(shown).toContain(ask)
    }

    const answer = `NEW: decide | - | ${ask} | Merge / Wait | - | -\nHELP: new 1 | copy | block 1 | Patch`
    expect(parseReply(answer, ex)?.added[0]?.helps).toMatchObject([{ kind: 'copy', text: code }])
    expect(parseReply(answer, transcript)?.added[0]?.helps).toEqual([])
  })

  test('a reply that is mostly one long block fills the space it has', () => {
    const reply = ['Here is the log.', '```', 'A line of the log.\n'.repeat(1000) + '```', 'Should I merge it?'].join(
      '\n',
    )
    const ex = { person: 'go', trigger: null, activity: [], reply, turn: 1, press: null, screen: '', tasks: [] }
    expect(buildPrompt(EMPTY, ex).length).toBeGreaterThan(11000)
    expect(flattenConversation([{ role: 'agent', text: reply, activity: [] }]).length).toBeGreaterThan(5000)
  })

  test('lists only the most recently dismissed findings in a session that dismissed many', () => {
    const closedFindings = Array.from({ length: 40 }, (_, i) => ({
      id: `f${i}`,
      kind: 'issue' as const,
      title: `Problem number ${i}`,
      detail: '',
      path: null,
      at: i,
      how: 'dismissed' as const,
      outcome: 'dismissed',
      closedAt: i,
    }))
    const ex = { person: 'go', trigger: null, activity: [], reply: 'ok', turn: 1, press: null, screen: '', tasks: [] }
    const prompt = buildPrompt({ ...EMPTY, closedFindings }, ex)
    expect(prompt).toContain('Problem number 39 →')
    expect(prompt).not.toContain('Problem number 0 →')
    expect(prompt.split('\n').filter(l => l.startsWith('issue: Problem number')).length).toBeLessThan(40)
  })
})

describe('guidedCloseDescription', () => {
  test('stays within the length Claude Code sends of a tool description', () => {
    const close = agentTools(CLAUDE_CODE).find(t => t.name === 'close')!
    expect(guidedCloseDescription(CLAUDE_CODE, close.description).length).toBeLessThanOrEqual(MAX_TOOL_DESCRIPTION)
  })
})

describe('carryText', () => {
  test('is empty for an empty ledger and lists open items otherwise', () => {
    expect(carryText(EMPTY, 'T')).toBe(null)
    const text = carryText(applyUpdate(EMPTY, parseReply(REPLY)!, 1, 1), 'T')
    expect(text).toContain('(1) "Rename greet.mjs to hello.mjs?"')
  })
})

describe("the person's own commands", () => {
  test('reads a ! command, its output and a slash command from their transcript rows', () => {
    expect(readCommandRow('<bash-input>npm login</bash-input>')).toEqual({ kind: 'shell', command: 'npm login' })
    expect(readCommandRow('<bash-stdout>Logged in</bash-stdout><bash-stderr></bash-stderr>')).toEqual({
      kind: 'output',
      stdout: 'Logged in',
      stderr: '',
    })
    expect(
      readCommandRow(
        '<command-name>/context</command-name>\n<command-message>context</command-message>\n<command-args></command-args>',
      ),
    ).toEqual({
      kind: 'slash',
      name: 'context',
      args: '',
    })
    expect(readCommandRow('add a greeting cli')).toBeNull()
  })

  test('a command closes only the task whose step is that exact command', () => {
    const reply = 'Run `npm login`, then `npm publish`.'
    const ledger = applyUpdate(
      EMPTY,
      parseReply(
        'NEW: do | - | Sign in to npm | - | -\nHELP: new 1 | run | npm login | sign-in\nNEW: do | - | Publish the package | - | -\nHELP: new 2 | run | npm publish | publish',
        reply,
      )!,
      1,
      1,
    )
    expect(tasksRunBy(ledger, '  npm   login ').map(i => i.ask)).toEqual(['Sign in to npm'])
    expect(tasksRunBy(ledger, 'npm login --scope=@me')).toEqual([])
    const withResults = {
      ...ledger,
      items: ledger.items.map(i => (i.ask === 'Sign in to npm' ? { ...i, options: ['Signed in', 'Refused'] } : i)),
    }
    expect(tasksRunBy(withResults, 'npm login')).toEqual([])
    const forOtherComputer = {
      ...ledger,
      items: ledger.items.map(i =>
        i.ask === 'Sign in to npm'
          ? {
              ...i,
              helps: [{ kind: 'terminal' as const, command: 'npm login', name: null, computer: 'the build box' }],
            }
          : i,
      ),
    }
    expect(tasksRunBy(forOtherComputer, 'npm login')).toEqual([])
  })

  test("the inbox model's task line carries two or more results and no recommendation", () => {
    const update = parseReply(
      [
        'NEW: do | - | Sign in to npm | - | -',
        'NEW: do | - | Check the Pay button on your phone | Shows / Still clipped | Shows',
        'NEW: do | - | Run cat app.log | grep ERROR | - | -',
      ].join('\n'),
      'Run `npm login`.',
    )
    expect(update?.added.map(a => [a.kind, a.options, a.rec])).toEqual([
      ['task', [], null],
      ['task', ['Shows', 'Still clipped'], null],
      ['task', [], null],
    ])
  })

  test('a task the inbox model asks again with results gains them when it had none', () => {
    const first = applyUpdate(EMPTY, parseReply('NEW: do | - | Check the Pay button on your phone | - | -')!, 1, 1)
    const again = parseReply('NEW: do | - | Check the Pay button on your phone | Shows / Still clipped | -')!
    expect(applyUpdate(first, again, 2, 2).items.map(i => [i.id, i.options])).toEqual([
      ['i1', ['Shows', 'Still clipped']],
    ])
  })
})

describe('the Herdr status line', () => {
  const statusOf = (ledger: Ledger, stop: Stop | null, dialogs: Dialog[]) =>
    herdrTokens(ledger, stop, sessionView({ ...emptySession(), ledger }, 3, 0), dialogs).inbox ?? ''

  test('names the first waiting item after the count, and what the session is focused on when nothing waits', () => {
    const waiting = applyUpdate(EMPTY, parseReply(REPLY)!, 1, 1)
    expect(statusOf(waiting, null, [])).toBe('3 · Rename greet.mjs to hello.mjs?')
    const settled = applyUpdate(waiting, parseReply('CLOSED: i1 | yes\nCLOSED: i2 | no\nCLOSED: i3 | done')!, 2, 2)
    expect(statusOf(settled, null, [])).toBe('')
    const head = { title: 'Reducer merge', description: 'Merging the reducer into the store' }
    const described = { ...settled, overview: { ...EMPTY_SESSION_STATUS, head } }
    expect(statusOf(described, null, [])).toBe('Merging the reducer into the store')
    const titled = { ...settled, overview: { ...EMPTY_SESSION_STATUS, head: { ...head, description: '' } } }
    expect(statusOf(titled, null, [])).toBe('Reducer merge')
    expect(statusOf(EMPTY, null, [])).toBe('')
  })

  test('puts a stop and its fix first, then an open dialog', () => {
    const waiting = applyUpdate(EMPTY, parseReply(REPLY)!, 1, 1)
    const dialog = { kind: 'permission' as const, text: 'push main to origin', key: 'Bash command=git push' }
    expect(statusOf(waiting, null, [dialog])).toBe('Allow push main to origin?')
    expect(
      statusOf(
        waiting,
        withApiError({
          kind: stopKindOf('authentication_failed', ''),
          detail: 'authentication_failed',
          resets: null,
          at: 1,
        }),
        [dialog],
      ),
    ).toBe('! Not signed in')
  })

  test('publishes the focus apart from what waits, for a session that runs this one as a delegate, whatever leads the status line', () => {
    const waiting = applyUpdate(EMPTY, parseReply(REPLY)!, 1, 1)
    const head = { title: 'PDF export', description: 'Lay out the PDF export' }
    const described = { ...waiting, overview: { ...EMPTY_SESSION_STATUS, head } }
    const stop = { kind: 'sign-in' as const, apiError: null, detail: 'authentication_failed', resets: null, at: 1 }
    const focusOf = (ledger: Ledger, s: Stop | null) =>
      herdrTokens(ledger, s, sessionView({ ...emptySession(), ledger }, 3, 0), [])['inbox-focus']

    expect(focusOf(described, null)).toBe('Lay out the PDF export')
    expect(focusOf(described, stop)).toBe('Lay out the PDF export')
    expect(focusOf(waiting, null)).toBeNull()
  })

  test('tells a reached usage limit, with its reset time, from a busy server', () => {
    const limit = "You've hit your weekly limit · resets 7:33pm (America/Los_Angeles)"
    expect(stopKindOf('rate_limit', limit)).toBe('usage-limit')
    const usageLimit = {
      kind: 'usage-limit' as const,
      apiError: null,
      detail: 'rate_limit',
      resets: resetTime(limit),
      at: 1,
    }
    expect(statusOf(EMPTY, usageLimit, [])).toBe('! Limit: resets 7:33pm')
    expect(stopKindOf('rate_limit', 'API Error: Server is temporarily limiting requests (not your usage limit)')).toBe(
      'api-error',
    )
  })

  test('reads an expired login that Claude Code reports as invalid_request as the sign-in stop', () => {
    expect(stopKindOf('invalid_request', 'Login expired · Run /login')).toBe('sign-in')
    expect(stopKindOf('invalid_request', 'There was an issue with the selected model.')).toBe('api-error')
  })
})

describe('parseInline', () => {
  test('reads bold, italic, strikethrough, code and https links, and leaves unmatched markers as text', () => {
    expect(parseInline('Run `npm **test**`, **not *this***, ~~old~~ and [docs](https://example.com/a).')).toEqual([
      { text: 'Run ' },
      { text: 'npm **test**', code: true },
      { text: ', ' },
      { text: 'not ', bold: true },
      { text: 'this', bold: true, italic: true },
      { text: ', ' },
      { text: 'old', strike: true },
      { text: ' and ' },
      { text: 'docs', link: 'https://example.com/a' },
      { text: '.' },
    ])
    expect(parseInline('a ** b, 2 * 3 * 4, snake_case_name, [x](javascript:alert(1)) and `open')).toEqual([
      { text: 'a ** b, 2 * 3 * 4, snake_case_name, [x](javascript:alert(1)) and `open' },
    ])
  })
})
