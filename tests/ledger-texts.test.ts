import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE, MAX_TOOL_DESCRIPTION, guidedCloseDescription } from '../core/domain/model-text'
import { answerNote, carryText } from '../core/domain/inbox-text'
import { flattenConversation } from '../core/domain/conversation'
import { statusPrompt } from '../core/domain/status-prompt'
import { buildPrompt } from '../core/domain/ledger-prompt'
import { EMPTY } from '../core/domain/ledger'
import { closeItem } from '../core/domain/ledger-close'
import { questionNumbers } from '../core/domain/question-numbers'
import { applyUpdate } from '../core/domain/ledger-update'
import { parseReply, tasksRunBy } from '../core/domain/reply-parse'
import { readCommandRow, resetTime, stopKindOf } from '../hooks/mod/claude'
import { herdrTokens } from '../core/remote/herdr'
import { parseInline } from '../core/domain/inline'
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

  test('a closed question keeps the number it had while it was open, and leaves the numbers of the open ones as they were', () => {
    const labels = new Map([
      ['i1', 'Q1'],
      ['i3', 'Q3'],
    ])
    const labeled = { ...batch, items: batch.items.map(i => ({ ...i, label: labels.get(i.id) ?? i.label })) }
    const oneClosed = closeItem(labeled, 'i1', { how: 'answered', outcome: 'Yes' }, 2)
    const bothClosed = closeItem(oneClosed, 'i3', { how: 'answered', outcome: 'No' }, 3)

    expect(bothClosed.closed.map(c => [c.id, c.number])).toEqual([
      ['i1', 1],
      ['i3', 3],
    ])
    expect([...questionNumbers(oneClosed, 2)]).toEqual([['i3', 3]])
    expect(answerNote({ ...oneClosed, turn: 2 }, '3. yes')).toContain('3 → "Cut CHANGELOG.md?"')
  })

  test('a closed question of a batch with no labels keeps its place, while the agent still counts only the open ones', () => {
    const oneClosed = closeItem(batch, 'i1', { how: 'answered', outcome: 'Yes' }, 2)

    expect(oneClosed.closed.map(c => c.number)).toEqual([1])
    expect([...questionNumbers(oneClosed, 2)]).toEqual([['i3', 2]])
    expect(answerNote({ ...oneClosed, turn: 2 }, '2. yes')).toContain('2 → "Cut CHANGELOG.md?"')
  })
})

describe('buildPrompt', () => {
  test('a long reply keeps its opening and its closing question, and long activity keeps its latest lines', () => {
    const reply = `Summary of the work.\n${'Detail line.\n'.repeat(4000)}Ship it now, or wait for review?`
    const activity = Array.from({ length: 400 }, (_, i) => `edited file-${i}.ts`)
    const ex = { person: 'go', trigger: null, activity, reply, turn: 1, press: null, screen: '', tasks: [] }
    const prompt = buildPrompt(EMPTY, ex)
    expect(prompt).toContain('Summary of the work.')
    expect(prompt).toContain('Ship it now, or wait for review?')
    expect(prompt).toContain('edited file-399.ts')
    expect(prompt).toContain('…[cut]')
  })

  test('the ledger and Status read a 30,000-character reply whole, with the request in its middle', () => {
    const detail = 'The checks passed. '.repeat(800)
    const reply = `${detail}\nI won't change the onboarding page without your OK.\n${detail}`
    const ex = { person: 'go', trigger: null, activity: [], reply, turn: 1, press: null, screen: '', tasks: [] }
    const input = { last: null, asks: [], tasks: [], now: 1 }
    for (const shown of ['Done.', reply])
      for (const prompt of [buildPrompt(EMPTY, { ...ex, reply: shown }), statusPrompt(input, { ...ex, reply: shown })])
        expect(prompt).toContain(`<reply>\n${shown}\n</reply>`)
  })

  test('a catch-up keeps both ends of an agent message over the limit, and the turns before it', () => {
    const agent = (text: string) => ({ role: 'agent' as const, text, activity: [] })
    const whole = `${'Detail line. '.repeat(1500)}Ship it now?`
    const long = `Summary of the work. ${'Detail line. '.repeat(3000)}Merge it now?`
    const person = { role: 'person' as const, text: 'Check the docs', activity: [] }
    const conversation = flattenConversation([person, agent(whole), agent(long)])
    expect(conversation.startsWith(`Person: Check the docs\nAgent: ${whole}\nAgent: Summary of the work.`)).toBe(true)
    expect(conversation).toContain('…[cut]')
    expect(conversation.endsWith('Merge it now?')).toBe(true)
  })

  test('a code block cut in a catch-up never hides the command in a later one', () => {
    const log = `Fix this log:\n\`\`\`\n${'log line\n'.repeat(3000)}\`\`\`\nthanks`
    const answer = (n: number) =>
      `NEW: decide | - | Should I merge it? | Yes / No | -\nHELP: new 1 | run | block ${n} | Test`
    const next = 'Run this:\n```\nnpm test\n```\nShould I merge it?'
    for (const role of ['person', 'agent'] as const)
      for (const text of [log, `${log}${' More detail.'.repeat(1500)}`, `${'More detail. '.repeat(1500)}${log}`]) {
        const turns = [
          { role, text, activity: [] },
          { role: 'agent' as const, text: next, activity: [] },
        ]
        const conversation = flattenConversation(turns)
        const offered = [1, 2].flatMap(n => parseReply(answer(n), conversation)?.added[0]?.helps ?? [])
        expect(offered).toEqual([{ kind: 'run', command: 'npm test', name: 'Test' }])
      }
  })

  test('a command cut in a catch-up is never offered to run', () => {
    const script = Array.from({ length: 1500 }, (_, i) => `echo step-${i}`).join('\n')
    const text = `${'Detail. '.repeat(950)}\n\`\`\`sh\n${script}\n\`\`\`\n${'Detail. '.repeat(1950)}Run it?`
    const conversation = flattenConversation([{ role: 'agent', text, activity: [] }])
    expect(conversation.split('```').length).toBe(3)
    const answer = 'NEW: decide | - | Run the steps script? | Yes / No | -\nHELP: new 1 | run | block 1 | Steps'
    expect(parseReply(answer, conversation)?.added[0]?.helps).toEqual([])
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

  test('leads with an answer that waits for the next message while nothing else waits on the person', () => {
    const session = sessionView(emptySession(), 3, 0)
    const delivery = { state: 'held', message: 'Yes', until: 1, by: null, waitsForMessage: true } as const
    const answer = { at: 1, action: 'answer', kind: 'handoff', text: 'Yes', delivery } as const
    const head = { title: 'PDF export', description: 'Lay out the PDF export' }
    const described = { ...EMPTY, overview: { ...EMPTY_SESSION_STATUS, head } }

    expect(herdrTokens(described, null, { ...session, lastActions: { i1: answer } }, []).inbox).toBe(
      'Not sent until you write: Yes · Lay out the PDF export',
    )
    const long = { ...answer, reply: 'Yes, and keep the old export too. '.repeat(10) }
    expect(herdrTokens(described, null, { ...session, lastActions: { i1: long } }, []).inbox).toHaveLength(80)
  })

  test('puts a stop and its fix first, then an open dialog', () => {
    const waiting = applyUpdate(EMPTY, parseReply(REPLY)!, 1, 1)
    const dialog = { kind: 'permission' as const, text: 'Claude to push main to origin', key: 'Bash command=git push' }
    expect(statusOf(waiting, null, [dialog])).toBe('Allow: push main to origin?')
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
    expect(parseInline('\x1b[31mred\x1b[0m \x1b[1mtext [docs](https://example.com/a)\x1b[0m.')).toEqual([
      { text: 'red text ' },
      { text: 'docs', link: 'https://example.com/a' },
      { text: '.' },
    ])
    expect(parseInline('a ** b, 2 * 3 * 4, snake_case_name, [x](javascript:alert(1)) and `open')).toEqual([
      { text: 'a ** b, 2 * 3 * 4, snake_case_name, [x](javascript:alert(1)) and `open' },
    ])
  })
})
