import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { stepEffects, stepsOf, NO_SESSION_PRS } from '../core/domain/help-steps'
import { EMPTY } from '../core/domain/ledger'
import { foundPathSteps } from '../core/domain/record-input'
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

  test('a task keeps http links to private hosts and plain instructions, and leaves out http links to public hosts', () => {
    const r = record(EMPTY, {
      kind: 'task',
      ask: 'Check the menu on the test phone',
      steps: ['Wake the test phone', 'Open http://macbook-pro:3000/menu', 'http://example.com/menu'],
    })
    const task = r.ledger.items[0]
    expect(task?.helps).toEqual([{ kind: 'link', url: 'http://macbook-pro:3000/menu', name: null }])
    expect(task?.instructions).toBe('Wake the test phone.')
    expect(task?.context).toBeUndefined()
    expect(r.result).toContain('an http link must go to this computer or a private network.')
    expect(r.result).not.toContain('It has no steps')
  })

  test('an http link counts as private by its whole address or by its name, never by an address-like name', () => {
    const kept = (url: string) =>
      record(EMPTY, { kind: 'task', ask: 'Check the page', steps: [url] }).ledger.items[0]?.helps.length === 1
    const privateLinks = [
      'http://10.0.0.5:3000/',
      'http://100.101.2.3/',
      'http://172.16.0.1/',
      'http://[::1]:8080/',
      'http://[fd7a:115c:a1e0::1]:3000/',
      'http://[fe80::1]/',
      'http://devbox:3000/',
      'http://devbox.tail1234.ts.net/',
    ]
    const publicLinks = [
      'http://[2606:4700:4700::1111]/',
      'http://10.example.com/',
      'http://100.64.example.com/',
      'http://8.8.8.8/',
      'http://172.32.0.1/',
      'http://100.128.0.1/',
    ]
    expect(privateLinks.filter(kept)).toEqual(privateLinks)
    expect(publicLinks.filter(kept)).toEqual([])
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

  test('a task step is a command only when it reads as one, and a sentence joins the instructions', () => {
    const commands = [
      'npm login',
      'gh auth login --web',
      './scripts/check.sh --quick',
      'PORT=3000 npm run dev',
      'docker compose up -d',
      'cd ~/Code/app && make',
      'xcrun simctl boot "iPhone 16"',
      'Get-ChildItem -Recurse',
      'echo $HOME',
      '/usr/local/bin/tool --help',
    ]
    const sentences = [
      'Double-tap the right arm of the glasses to wake them',
      'Press C, click a spot',
      'Wake the test phone',
      'Open Settings > Privacy',
      'Then tell me when it is done.',
    ]
    const sorted = (step: string) => {
      const task = record(EMPTY, { kind: 'task', ask: 'Check the glasses', steps: [step] }).ledger.items[0]
      return task?.helps[0]?.kind ?? (task?.instructions ? 'plain' : 'left out')
    }
    expect(commands.map(sorted)).toEqual(commands.map(() => 'terminal'))
    expect(sentences.map(sorted)).toEqual(sentences.map(() => 'plain'))
  })

  test('a path with spaces is an Open step when the host found it, in a task and in a question', async () => {
    const path = '/Users/me/My Project/notes.md'
    const home = '~/Library/Application Support/Code/settings.json'
    const missing = '/Users/me/My Project/gone.md'
    const input = { kind: 'task', ask: 'Read the notes', steps: [path, home, missing] }
    const exists = async (p: string) => p === path || p === '/Users/me/Library/Application Support/Code/settings.json'
    const found = await foundPathSteps(input, { exists, home: async () => '/Users/me' })
    expect([...found]).toEqual([path, home])

    const task = record(EMPTY, input, 1000, found).ledger.items[0]
    expect(task?.helps).toEqual([
      { kind: 'open', path },
      { kind: 'open', path: home },
      { kind: 'terminal', command: missing, name: null },
    ])
    const question = { ...cache, steps: [path, missing] }
    expect(record(EMPTY, question, 1000, found).ledger.items[0]?.helps).toEqual([{ kind: 'open', path }])
  })

  test('an app link and a file link are Open steps, and a command typed in the prompt is a Copy step', async () => {
    const settings = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
    const input = {
      kind: 'task',
      ask: 'Allow the app',
      steps: [settings, 'file:///Users/me/My%20Notes/a.md', '/feedback'],
    }
    const found = await foundPathSteps(input, { exists: async p => p === '/tmp', home: async () => '/Users/me' })
    const task = record(EMPTY, input, 1000, found).ledger.items[0]
    expect(task?.helps).toEqual([
      { kind: 'link', url: settings, name: null },
      { kind: 'open', path: '/Users/me/My Notes/a.md' },
      { kind: 'copy', text: '/feedback', name: '/feedback' },
    ])
    const [appStep] = task ? stepsOf(task, NO_SESSION_PRS) : []
    expect(task && stepsOf(task, NO_SESSION_PRS).map(s => s.label)).toEqual([
      'Open System Settings',
      'Open a.md',
      'Copy /feedback',
    ])
    expect(task && appStep && stepEffects(task, appStep)).toEqual([
      { kind: 'open', target: settings, name: 'System Settings' },
    ])
    const inherited = record(EMPTY, { kind: 'task', ask: 'Open the settings', steps: ['constructor://settings'] })
    const [inheritedStep] = stepsOf(inherited.ledger.items[0] as never, NO_SESSION_PRS)
    expect(inheritedStep && stepEffects(inherited.ledger.items[0] as never, inheritedStep)).toEqual([
      { kind: 'open', target: 'constructor://settings', name: 'constructor link' },
    ])
    const malformed = record(EMPTY, { kind: 'task', ask: 'Open the file', steps: ['vscode://[bad', 'npm login'] })
    expect(malformed.ledger.items[0]?.helps).toEqual([{ kind: 'terminal', command: 'npm login', name: null }])
    expect(malformed.result).toContain('Some steps were left out')
    const question = { ...cache, steps: ['file:///Users/me/compare.html'] }
    const asked = record(EMPTY, question)
    expect(asked.ledger.items[0]?.helps).toEqual([{ kind: 'open', path: '/Users/me/compare.html' }])
    expect(asked.result).not.toContain('left out')
    const root = { kind: 'task', ask: 'Clear the cache', steps: ['/tmp'] }
    const tmp = await foundPathSteps(root, { exists: async p => p === '/tmp', home: async () => '/Users/me' })
    expect(record(EMPTY, root, 1000, tmp).ledger.items[0]?.helps).toEqual([{ kind: 'open', path: '/tmp' }])
  })

  test('a step for another computer copies its command, and its button and result name the computer', () => {
    const steps = [
      'On the test Mac: sudo fdesetup authrestart',
      'On the test Mac: Wake it',
      'sudo reboot',
      'On the test Mac: Visit http://localhost:3000/login.',
    ]
    const task = record(EMPTY, { kind: 'task', ask: 'Restart the test Mac', steps }).ledger.items[0]
    expect(task?.helps).toEqual([
      { kind: 'terminal', command: 'sudo fdesetup authrestart', name: null, computer: 'the test Mac' },
      { kind: 'terminal', command: 'sudo reboot', name: null },
      { kind: 'terminal', command: 'http://localhost:3000/login', name: null, computer: 'the test Mac' },
    ])
    const loopbacks = ['On Mac A: http://0.0.0.0:3000', 'On Mac A: http://[::ffff:127.0.0.1]:3000']
    expect(
      record(EMPTY, { kind: 'task', ask: 'Open the dev server', steps: loopbacks }).ledger.items[0]?.helps,
    ).toEqual([
      { kind: 'terminal', command: 'http://0.0.0.0:3000/', name: null, computer: 'Mac A' },
      { kind: 'terminal', command: 'http://[::ffff:7f00:1]:3000/', name: null, computer: 'Mac A' },
    ])
    const question = record(EMPTY, { ...cache, steps: ['On Mac A: http://localhost:3000'] })
    expect(question.ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'http://localhost:3000/', name: null, computer: 'Mac A' },
    ])
    expect(task?.instructions).toBe('On the test Mac: Wake it.')
    const [elsewhere, here] = task ? stepsOf(task, NO_SESSION_PRS) : []
    expect([elsewhere?.label, here?.label]).toEqual([
      'Copy for the test Mac: sudo fdesetup authrestart',
      'Copy sudo reboot',
    ])
    expect(task && elsewhere && stepEffects(task, elsewhere)).toEqual([
      {
        kind: 'copy',
        text: 'sudo fdesetup authrestart',
        name: 'sudo fdesetup authrestart for the test Mac',
        isCommand: false,
      },
    ])
  })

  test('a task recorded again keeps a step for each computer the same command is for', () => {
    const ask = 'Check the tool version on each Mac'
    const first = record(EMPTY, { kind: 'task', ask, steps: ['tool --info', 'On Mac A: tool --info'] })
    const again = record(first.ledger, { kind: 'task', ask, steps: ['On Mac B: tool --info', 'On mac a: tool --info'] })
    expect(again.ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'tool --info', name: null },
      { kind: 'terminal', command: 'tool --info', name: null, computer: 'Mac A' },
      { kind: 'terminal', command: 'tool --info', name: null, computer: 'Mac B' },
    ])
    const remote = record(EMPTY, { kind: 'task', ask: 'Sign in on Mac A', steps: ['On Mac A: npm login'] })
    const local = record(remote.ledger, { kind: 'task', ask: 'Sign in on Mac A', steps: ['npm login'] }, 2000)
    expect(local.ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'npm login', name: null, computer: 'Mac A' },
    ])
  })

  test('a step written as "Open <path>" is an Open step when the host found the path, and an instruction when not', async () => {
    const input = { kind: 'task', ask: 'Read the notes', steps: ['Open ~/notes.md', 'Open ~/gone.md'] }
    const exists = async (p: string) => p === '/Users/me/notes.md'
    const found = await foundPathSteps(input, { exists, home: async () => '/Users/me' })

    const task = record(EMPTY, input, 1000, found).ledger.items[0]
    expect(task?.helps).toEqual([{ kind: 'open', path: '~/notes.md' }])
    expect(task?.instructions).toBe('Open ~/gone.md.')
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
