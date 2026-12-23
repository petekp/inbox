import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { EMPTY } from '../core/domain/ledger'
import { closeByAgent, closeItem } from '../core/domain/ledger-close'
import { addAgentItem, applyUpdate } from '../core/domain/ledger-update'
import { parseReply } from '../core/domain/reply-parse'
import { recordItem } from '../core/runtime/record-tool'
import { recordClose } from '../core/runtime/tools'
import { TOOL_FIELDS, V0_3_TOOL_FIELDS } from '../core/domain/tool-schemas'

describe('items the agent recorded', () => {
  const ask = {
    kind: 'question' as const,
    ask: 'Which cache should the API use?',
    options: ['Redis', 'Memcached'],
    rec: null,
    helps: [],
  }
  const recorded = (turn = 1) => addAgentItem({ ...EMPTY, turn }, ask, 1000).ledger

  test("a CLOSED line closes one only with the person's answer", () => {
    for (const outcome of ['done: picked Redis', 'no longer applies: cache dropped', 'no longer applies', 'moot', ''])
      expect(applyUpdate(recorded(), parseReply(`CLOSED: i1 | ${outcome}`)!, 2000, 1).items.map(i => i.id)).toEqual([
        'i1',
      ])
    const answered = applyUpdate(recorded(), parseReply('CLOSED: i1 | Redis')!, 2000, 1)
    expect(answered.closed.map(c => [c.id, c.outcome, c.how])).toEqual([['i1', 'Redis', 'update']])
  })

  test('a question back closes no question, from a CLOSED line or the close tool, while an answer worded as a question closes it', () => {
    const presses = { lastActions: {}, turnStartedAt: null }
    const asked = applyUpdate(
      { ...EMPTY, turn: 1 },
      parseReply('NEW: decide | - | Which cache should the API use? | Redis / Memcached | -')!,
      1000,
      1,
    )
    for (const ledger of [recorded(), asked])
      for (const outcome of ['Why not Memcached?', 'How much does Redis cost?', 'When would we need Memcached?'])
        expect(applyUpdate(ledger, parseReply(`CLOSED: i1 | ${outcome}`)!, 2000, 1).items.map(i => i.id)).toEqual([
          'i1',
        ])
    expect(applyUpdate(asked, parseReply('CLOSED: i1 | Sure, why not?')!, 2000, 1).items).toEqual([])
    const refused = recordClose(CLAUDE_CODE, recorded(), { id: 'i1', answer: 'Why not Memcached?' }, 2000, presses)
    expect(refused.result).toBe(
      'Not closed: the user asked a question back, so it stays open. Answer them in your reply, and close it when they decide.',
    )
    expect(refused.ledger.items.map(i => i.id)).toEqual(['i1'])
    expect(refused.personLine).toBeNull()
    for (const answer of ['Redis?', 'Redis', 'What you recommended', 'Is that the cheaper one?', 'Sure, why not?'])
      expect(
        recordClose(CLAUDE_CODE, recorded(), { id: 'i1', answer }, 2000, presses).ledger.closed.map(c => c.outcome),
      ).toEqual([answer])
  })

  test('a recommendation keeps its reason until it moves to another option, and the answer names what a row lacks', () => {
    const input = { kind: 'question', ask: ask.ask, options: ask.options }
    const bare = recordItem(CLAUDE_CODE, { ...EMPTY, turn: 1 }, input, 1000, TOOL_FIELDS)
    expect(bare.result).toContain('It has no rec')
    const why = recordItem(
      CLAUDE_CODE,
      bare.ledger,
      { ...input, rec: 'Redis', why: 'because it survives restarts' },
      1100,
      TOOL_FIELDS,
    )
    expect(why.result).not.toContain('It has no')
    expect(why.ledger.items[0]).toMatchObject({ rec: 'Redis', recReason: 'it survives restarts' })
    const kept = applyUpdate(why.ledger, parseReply('UPDATE: i1 | - | Redis')!, 1200, 1)
    expect(kept.items[0]!.recReason).toBe('it survives restarts')
    const moved = applyUpdate(why.ledger, parseReply('UPDATE: i1 | - | Memcached')!, 1200, 1)
    expect(moved.items[0]).toMatchObject({ rec: 'Memcached' })
    expect(moved.items[0]!.recReason).toBeUndefined()
    const task = recordItem(CLAUDE_CODE, EMPTY, { kind: 'task', ask: 'Plug in the test phone' }, 1000, TOOL_FIELDS)
    expect(task.result).toContain('It has no steps')
  })

  test("a question keeps why it came up and what each option does, a record of it again replaces them, and the answer names what's missing", () => {
    const input = { kind: 'question', ask: ask.ask, options: ask.options, rec: 'Redis', why: 'it survives restarts' }
    const bare = recordItem(CLAUDE_CODE, { ...EMPTY, turn: 1 }, input, 1000, TOOL_FIELDS)
    expect(bare.result).toBe(
      'Recorded. The user sees it in the /inbox pane. Its close id is i1. A close id is only for the inbox tools. Never write one in a reply. It has no context or option_notes: record it again with id i1 and context (why it came up) and option_notes (what picking each option does).',
    )
    const body = { context: 'The price lookups are slow', option_notes: ['Adds a server', ''] }
    const halfNoted = recordItem(CLAUDE_CODE, { ...EMPTY, turn: 1 }, { ...input, ...body }, 1000, TOOL_FIELDS)
    expect(halfNoted.result).toContain(
      'It has no note on "Memcached": record it again with id i1 and option_notes (what picking each option does, one per option in order).',
    )
    const enriched = recordItem(CLAUDE_CODE, bare.ledger, { ...input, ...body }, 1100, TOOL_FIELDS)
    expect(enriched.result).toBe(
      'Already open as i1, "Which cache should the API use?", so this record updated it and gave it your context and gave its options your notes.',
    )
    expect(enriched.ledger.items[0]).toMatchObject({
      context: 'The price lookups are slow',
      optionDescriptions: { Redis: 'Adds a server' },
    })
    const renoted = recordItem(
      CLAUDE_CODE,
      enriched.ledger,
      { ...input, options: ['memcached', 'redis'], option_notes: ['Keeps prices in memory', ''] },
      1200,
      TOOL_FIELDS,
    )
    expect(renoted.ledger.items[0]).toMatchObject({
      context: 'The price lookups are slow',
      optionDescriptions: { Redis: 'Adds a server', Memcached: 'Keeps prices in memory' },
    })

    const approval = { kind: 'question', ask: 'Approve the new settings layout?', options: ['Yes', 'No'] }
    const unseen = recordItem(CLAUDE_CODE, EMPTY, approval, 1000, TOOL_FIELDS)
    expect(unseen.result).toContain(
      "The user can't approve what they can't see: when there is something to look at, record it again with id i1 and a screenshot, page or file in steps.",
    )
    const seen = recordItem(CLAUDE_CODE, EMPTY, { ...approval, steps: ['/tmp/settings.png'] }, 1000, TOOL_FIELDS)
    expect(seen.result).not.toContain("can't approve")
    const choice = recordItem(CLAUDE_CODE, EMPTY, input, 1000, TOOL_FIELDS)
    expect(choice.result).not.toContain("can't approve")
  })

  test('a record with text longer than its row shows is refused and names the field, and text that fits is kept whole', () => {
    const input = { kind: 'question', ask: ask.ask, options: ask.options }
    const fits = 'The app quit and reopened 32 s later, with no crash report, so '.padEnd(200, 'x')
    const kept = recordItem(CLAUDE_CODE, { ...EMPTY, turn: 1 }, { ...input, context: fits }, 1000, TOOL_FIELDS)
    expect(kept.ledger.items[0]?.context).toBe(fits)

    const long = recordItem(CLAUDE_CODE, kept.ledger, { ...input, context: `${fits}y` }, 1100, TOOL_FIELDS)
    expect(long.result).toBe("Not recorded: context has 201 characters, more than the 200 the user's row shows.")
    expect(long.ledger).toBe(kept.ledger)
    const note = recordItem(
      CLAUDE_CODE,
      EMPTY,
      { ...input, option_notes: ['Adds a server', 'x'.repeat(121)] },
      1000,
      TOOL_FIELDS,
    )
    expect(note.result).toStartWith('Not recorded: item 2 of option_notes has 121 characters')
    expect(note.ledger).toBe(EMPTY)
  })

  test('a record again in the turn that rewords the ask and adds context replaces the row, while another question stays its own', () => {
    const options = ['Redis', 'Memory cache']
    const bare = recordItem(
      CLAUDE_CODE,
      { ...EMPTY, turn: 1 },
      { kind: 'question', ask: ask.ask, options },
      1000,
      TOOL_FIELDS,
    )
    const again = {
      kind: 'question',
      ask: 'Which cache should the price API use?',
      options,
      context: 'The price lookups are slow',
    }
    const replaced = recordItem(CLAUDE_CODE, bare.ledger, again, 1100, TOOL_FIELDS)
    expect(replaced.ledger.items.map(i => [i.id, i.ask, i.context])).toEqual([
      ['i1', 'Which cache should the price API use?', 'The price lookups are slow'],
    ])

    const staging = recordItem(
      CLAUDE_CODE,
      { ...EMPTY, turn: 1 },
      { kind: 'question', ask: 'Deploy the API to staging today?', options: ['Yes', 'No'] },
      1000,
      TOOL_FIELDS,
    )
    const production = recordItem(
      CLAUDE_CODE,
      staging.ledger,
      { kind: 'question', ask: 'Deploy the API to production today?', options: ['Yes', 'No'], context: 'It is Friday' },
      1100,
      TOOL_FIELDS,
    )
    expect(production.ledger.items.map(i => i.ask)).toEqual([
      'Deploy the API to staging today?',
      'Deploy the API to production today?',
    ])
  })

  test("an agent whose record tool is 0.3.0's is asked only for the fields that tool takes", () => {
    const old = (input: Record<string, unknown>) => recordItem(CLAUDE_CODE, EMPTY, input, 1000, V0_3_TOOL_FIELDS).result
    const question = { kind: 'question', ask: ask.ask, options: ask.options }
    expect(old({ ...question, rec: 'Redis' })).toBe(
      'Recorded. The user sees it in the /inbox pane. Its close id is i1. A close id is only for the inbox tools. Never write one in a reply.',
    )
    expect(old(question)).toBe(
      'Recorded. The user sees it in the /inbox pane. Its close id is i1. A close id is only for the inbox tools. Never write one in a reply. It has no rec: when you can recommend an option, record it again with rec.',
    )
    expect(old({ kind: 'question', ask: 'Approve the new settings layout?', options: ['Yes', 'No'] })).toContain(
      "The user can't approve what they can't see",
    )
    expect(old({ kind: 'task', ask: 'Plug in the test phone' })).toContain('It has no steps')
  })

  test('a task keeps the results the agent gave as options, without a rec, a record again gives them to an open task with none, and a task that asks for a result without them is told so', () => {
    const check = { kind: 'task', ask: 'Delete a card and press Cmd+Z: does it come back?' }
    const bare = recordItem(CLAUDE_CODE, EMPTY, check, 1000, TOOL_FIELDS)
    const restated = recordItem(
      CLAUDE_CODE,
      bare.ledger,
      { ...check, options: ['Comes back', 'Gone'] },
      2000,
      TOOL_FIELDS,
    )
    const again = recordItem(CLAUDE_CODE, restated.ledger, { ...check, options: ['Yes', 'No'] }, 3000, TOOL_FIELDS)
    const given = recordItem(
      CLAUDE_CODE,
      EMPTY,
      { ...check, options: ['Comes back', 'Gone'], rec: 'Gone' },
      1000,
      TOOL_FIELDS,
    )

    expect(bare.result).toContain('It asks for a result but has no options')
    expect(restated.result).toContain('gave it your options')
    expect(again.ledger.items.map(i => [i.options, i.rec])).toEqual([[['Comes back', 'Gone'], null]])
    expect(given.ledger.items.map(i => [i.options, i.rec])).toEqual([[['Comes back', 'Gone'], null]])
    expect(given.result).not.toContain('It asks for a result')
    expect(
      recordItem(CLAUDE_CODE, EMPTY, { kind: 'task', ask: 'Sign in to npm' }, 1000, TOOL_FIELDS).result,
    ).not.toContain('It asks for a result')
  })

  test('a task worded as a statement that asks the user to report one of named results is told to give them as options, and one the agent only needs done is not', () => {
    const resultsNote = (ask: string) =>
      recordItem(CLAUDE_CODE, EMPTY, { kind: 'task', ask }, 1000, TOOL_FIELDS).result.includes('It asks for a result')

    expect(
      [
        'Run node greet.js in your terminal; report Hola or Hello',
        'Open the stack and tell me whether the card comes back',
        'Load the page on your phone and let me know if it loads or shows an error',
        'Tell me if node greet.js prints Hola or Hello',
        'Run the test and report: pass or fail',
        'Say whether the card comes back or stays gone',
        'Run node greet.js and say if it prints Hola or Hello',
        'Open the page and tell Claude if it loads or shows an error',
        'Let us know: pass or fail',
      ].map(resultsNote),
    ).toEqual([true, true, true, true, true, true, true, true, true])
    expect(
      [
        'Run npm login in the repo root',
        'Sign in to npm or create an account',
        'Tell me once you have signed in with GitHub or Google',
        'Report back after you run brew install or apt install',
        'Confirm the 2FA prompt on your phone or security key',
        'Confirm the payment in the Stripe dashboard or with the stripe CLI',
        'Answer the security questions or use a backup code to sign in',
        'Say yes or no in the terminal prompt that npm login shows',
        'Tell the bot your org name or ID in the sign-in page',
        'Reply to the reviewer on GitHub or in Slack',
        'Let Sam know about the outage on Slack or by email',
        'Confirm the 2FA prompt on your phone if GitHub sends one, or use a backup code',
        'Answer the security questions if prompted, or use a recovery code',
        'Sign in to npm and confirm the code if your phone or authenticator asks for one',
        'Reply to the reviewer if they ask again, on GitHub or in Slack',
        'Say yes if npm login asks to open the browser, or press Enter',
        'Tell the bot your org name if it asks, or your org ID',
      ].map(resultsNote),
    ).toEqual(Array(17).fill(false))
  })

  test("one stays open after 12 prompts, when the update's items expire", () => {
    const both = applyUpdate(recorded(), parseReply('NEW: do | - | Sign in to npm | - | -')!, 1500, 1)
    const personTurns = Array.from({ length: 13 }, (_, n) => n + 2)
    const later = applyUpdate({ ...both, turn: 14, personTurns }, parseReply('NONE')!, 2000, 14)
    expect([later.items.map(i => i.id), later.closed.map(c => [c.id, c.how])]).toEqual([['i1'], [['i2', 'expired']]])
  })

  test('a separate request stays open and a restatement adds steps and a recommendation', () => {
    const other = parseReply('NEW: decide | - | Ship the release today? | Yes / No | -')!
    expect(applyUpdate(recorded(3), other, 2000, 3).items.map(i => i.id)).toEqual(['i1', 'i2'])
    expect(applyUpdate(recorded(3), other, 2000, 4).items.map(i => i.id)).toEqual(['i1', 'i2'])
    const restated = parseReply(
      'NEW: decide | - | Which cache should the API use? | Redis / Memcached | -\nHELP: new 1 | link | https://redis.io | docs',
    )!
    expect(applyUpdate(recorded(3), restated, 2000, 3).items.map(i => [i.id, i.helps])).toEqual([
      ['i1', [{ kind: 'link', url: 'https://redis.io/', name: 'docs' }]],
    ])
    const recommending = parseReply('NEW: decide | - | Which cache should the API use? | Redis / Memcached | Redis')!
    expect(applyUpdate(recorded(3), recommending, 2000, 4).items.map(i => [i.id, i.rec])).toEqual([['i1', 'Redis']])
  })

  test('a repeat record changes the recommendation to one of the open options and says so', () => {
    const record = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'Memcached'] }
    const first = recordItem(CLAUDE_CODE, recorded(), { ...record, rec: 'Redis' }, 2000, TOOL_FIELDS)
    const second = recordItem(CLAUDE_CODE, first.ledger, { ...record, rec: 'Memcached' }, 2100, TOOL_FIELDS)
    const unstated = recordItem(CLAUDE_CODE, second.ledger, record, 2200, TOOL_FIELDS)
    const elsewhere = recordItem(
      CLAUDE_CODE,
      second.ledger,
      { ...record, options: ['Valkey'], rec: 'Valkey' },
      2300,
      TOOL_FIELDS,
    )
    const open = 'Already open as i1, "Which cache should the API use?", so this record updated it'
    expect(
      [first, second, unstated, elsewhere].map(r => [r.ledger.items.map(i => i.rec), r.result, r.personLine]),
    ).toEqual([
      [['Redis'], `${open} and changed its recommendation to Redis.`, null],
      [['Memcached'], `${open} and changed its recommendation to Memcached.`, null],
      [['Memcached'], `${open}.`, null],
      [['Memcached'], `${open}. It kept its own options. To replace them, record it again with id i1.`, null],
    ])
  })

  test('a record or close gives the person a line naming what it changed, and none when it changed nothing', () => {
    const question = { kind: 'question', ask: 'Which cache should the API use?', options: ['Redis', 'Memcached'] }
    const first = recordItem(CLAUDE_CODE, EMPTY, question, 1000, TOOL_FIELDS)
    expect(first.personLine).toBe('Question: Which cache should the API use?')
    expect(recordItem(CLAUDE_CODE, first.ledger, question, 1100, TOOL_FIELDS).personLine).toBeNull()
    expect(
      recordItem(CLAUDE_CODE, EMPTY, { kind: 'question', ask: 'Ship it?' }, 1000, TOOL_FIELDS).personLine,
    ).toBeNull()
    expect(recordItem(CLAUDE_CODE, EMPTY, { kind: 'task', ask: 'Sign in to npm' }, 1000, TOOL_FIELDS).personLine).toBe(
      'Task: Sign in to npm',
    )

    const finding = { kind: 'finding', title: 'Retry loop never backs off', detail: 'It hammers the API.' }
    const found = recordItem(CLAUDE_CODE, first.ledger, finding, 1200, TOOL_FIELDS)
    expect(found.personLine).toBe('Issue: Retry loop never backs off')
    expect(recordItem(CLAUDE_CODE, found.ledger, finding, 1300, TOOL_FIELDS).personLine).toBeNull()
    expect(
      recordItem(
        CLAUDE_CODE,
        EMPTY,
        { ...finding, finding_kind: 'opportunity', title: 'Cache the token' },
        1200,
        TOOL_FIELDS,
      ).personLine,
    ).toBe('Opportunity: Cache the token')

    const closed = recordClose(CLAUDE_CODE, found.ledger, { id: 'i1', answer: 'Redis' }, 1400, {
      lastActions: {},
      turnStartedAt: null,
    })
    expect(closed.personLine).toBe('Closed: Which cache should the API use?')
    expect(
      recordClose(CLAUDE_CODE, closed.ledger, { id: 'i1', answer: 'Redis' }, 1500, {
        lastActions: {},
        turnStartedAt: null,
      }).personLine,
    ).toBeNull()
    const findingId = found.ledger.findings[0]!.id
    expect(
      recordClose(CLAUDE_CODE, found.ledger, { id: findingId, reason: 'fixed' }, 1400, {
        lastActions: {},
        turnStartedAt: null,
      }).personLine,
    ).toBe('Closed: Retry loop never backs off')
  })

  test('the agent can record again what it closed, or what the update put off with new options, but not what the person answered', () => {
    const closedByAgent = closeByAgent(
      CLAUDE_CODE,
      recorded(),
      'i1',
      { reason: 'no longer applies: cache dropped' },
      1500,
    )
    expect(addAgentItem(closedByAgent.ledger, { ...ask, rec: 'Redis' }, 2000)).toMatchObject({ is: 'added', id: 'i2' })
    const refusals = [
      [{ how: 'answered', outcome: 'Redis' }, 'Not recorded: the user answered it (Redis).'],
      [{ how: 'dismissed', outcome: 'dismissed' }, 'Not recorded: the user dismissed it.'],
      [{ how: 'update', outcome: 'Redis' }, 'Not recorded: the inbox closed it (Redis).'],
    ] as const
    for (const [closing, result] of refusals)
      expect(
        recordItem(CLAUDE_CODE, closeItem(recorded(), 'i1', closing, 1500), ask, 2000, TOOL_FIELDS).result,
      ).toStartWith(result)
    const concrete = { ...ask, options: ['Valkey', 'Redis', 'Memcached'] }
    const after = (how: 'update' | 'answered', outcome: string) =>
      addAgentItem(closeItem(recorded(), 'i1', { how, outcome }, 1500), concrete, 2000).is
    expect([after('update', 'designs come later'), after('update', 'Redis'), after('answered', 'Redis')]).toEqual([
      'added',
      'closed',
      'closed',
    ])
  })
})
