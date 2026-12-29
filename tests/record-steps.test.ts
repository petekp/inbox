import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { NO_POINT_PICTURES } from '../core/domain/point-pictures'
import { stepEffects, stepsOf, NO_SESSION_PRS } from '../core/domain/help-steps'
import { EMPTY } from '../core/domain/ledger'
import { foundPathSteps } from '../core/domain/record-input'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { toolAnswer } from '../core/runtime/tools'
import type { Item, Ledger } from '../types'

const NO_PR_VIEWS = { views: {}, branchRef: null }
const NO_PRESSES = { lastActions: {}, turnStartedAt: null }
const record = (
  ledger: Ledger,
  input: Record<string, unknown>,
  now = 1000,
  foundPaths: ReadonlySet<string> = new Set(),
) =>
  toolAnswer(CLAUDE_CODE, ledger, NO_PR_VIEWS, 'record', input, now, NO_PRESSES, TOOL_FIELDS, null, [], [], {
    paths: foundPaths,
    pictures: NO_POINT_PICTURES,
  })

const cache = {
  kind: 'question',
  ask: 'Which cache should the API use?',
  context: 'Price lookups are slow',
  options: ['Redis', 'Memcached'],
  option_notes: ['Adds a server', 'Keeps prices in memory'],
  rec: 'Redis',
  why: 'it survives restarts',
}

describe("a record's steps", () => {
  test('a task with more steps than it keeps says some were left out, after any number of kept steps', () => {
    const steps = ['npm test', 'git status', 'bun run build', 'Wake the test phone', 'Open the app', 'Tap Settings']
    const kept = record(EMPTY, { kind: 'task', ask: 'Reset the app', steps })
    expect(kept.ledger.items[0]?.helps).toHaveLength(3)
    expect(kept.result).not.toContain('left out')
    const r = record(EMPTY, { kind: 'task', ask: 'Reset the app', steps: [...steps, 'Tap Reset'] })
    expect(r.ledger.items[0]?.instructions).toBe('Wake the test phone. Open the app. Tap Settings.')
    expect(r.result).toContain('Some steps were left out')
    const again = record(kept.ledger, { id: 'i1', steps: [...steps, 'Tap Reset'] }, 2000)
    expect(again.result).toContain('Nothing changed')
    expect(again.result).toContain('Some steps were left out')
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
    const question = record(EMPTY, {
      ...cache,
      steps: ['On Mac A: http://localhost:3000', 'On Mac A: /Users/me/report.html', 'On Mac A: file:///tmp/a.html'],
    })
    expect(question.ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'http://localhost:3000/', name: null, computer: 'Mac A' },
      { kind: 'terminal', command: '/Users/me/report.html', name: null, computer: 'Mac A' },
      { kind: 'terminal', command: 'file:///tmp/a.html', name: null, computer: 'Mac A' },
    ])
    expect(question.result).not.toContain('left out')
    const commandsThere = record(EMPTY, {
      ...cache,
      steps: ['On Mac A: /usr/local/bin/tool --help', 'On Mac A: /feedback', 'On Mac A: Open file:///tmp/b.html'],
    })
    expect(commandsThere.ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'file:///tmp/b.html', name: null, computer: 'Mac A' },
    ])
    const openedThere = record(EMPTY, {
      ...cache,
      steps: [
        'On Mac A: Go to file:///tmp/c.html',
        'On Mac A: Open file:///tmp/d.html.',
        'On Mac A: Open /Users/me/e.html',
      ],
    })
    expect(openedThere.ledger.items[0]?.helps).toEqual([
      { kind: 'terminal', command: 'file:///tmp/c.html', name: null, computer: 'Mac A' },
      { kind: 'terminal', command: 'file:///tmp/d.html', name: null, computer: 'Mac A' },
      { kind: 'terminal', command: '/Users/me/e.html', name: null, computer: 'Mac A' },
    ])
    expect(openedThere.result).not.toContain('left out')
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

  test('a step that only puts a file or a text on the clipboard copies that text, and any other command copies itself', () => {
    const effectOf = (command: string) => {
      const task = record(EMPTY, { kind: 'task', ask: 'Send the reply', steps: [command] }).ledger.items[0]
      const [step] = task ? stepsOf(task, NO_SESSION_PRS) : []
      const [effect] = task && step ? stepEffects(task, step) : []
      return { label: step?.label, effect }
    }
    expect(effectOf('pbcopy < /Users/me/notes/reply.md')).toEqual({
      label: 'Copy the text in /Users/me/notes/reply.md',
      effect: { kind: 'copy-file', path: '/Users/me/notes/reply.md', name: 'the text in /Users/me/notes/reply.md' },
    })
    const paths = [
      ["pbcopy < '/tmp/my reply.md'", '/tmp/my reply.md'],
      ['pbcopy < /tmp/my\\ reply.md', '/tmp/my reply.md'],
      ['cat ~/reply.md | pbcopy', '~/reply.md'],
      ['cat "drafts/reply.md" | wl-copy', 'drafts/reply.md'],
      ['xclip -selection clipboard < reply.md', 'reply.md'],
    ] as const
    for (const [command, path] of paths) expect(effectOf(command).effect).toMatchObject({ kind: 'copy-file', path })
    for (const command of ["echo 'Approved, ship it' | pbcopy", "printf %s 'Approved, ship it' | pbcopy"])
      expect(effectOf(command)).toEqual({
        label: 'Copy the text “Approved, ship it”',
        effect: { kind: 'copy', text: 'Approved, ship it', name: 'the text “Approved, ship it”', isCommand: false },
      })
    const commands = [
      'pbcopy < $DRAFT',
      'pbcopy < "$(ls -t | head -1)"',
      'pbcopy < drafts/*.md',
      "pbcopy < '~/reply.md'",
      'pbcopy < ~sam/reply.md',
      'cat a.md b.md | pbcopy',
      'cat -n reply.md | pbcopy',
      'cat reply.md | sort | pbcopy',
      'pbcopy < reply.md && open https://example.com',
      "echo 'one\\ntwo' | pbcopy",
      "printf '%d' | pbcopy",
      'echo ~/reply.md | pbcopy',
      'pbcopy <<< ~/reply.md',
      'pbcopy < =reply.md',
      'clip < C:\\Users\\me\\reply.md',
      'pbpaste > reply.md',
    ]
    for (const command of commands) expect(effectOf(command).effect).toMatchObject({ kind: 'copy', text: command })
    expect(effectOf('On the test Mac: pbcopy < reply.md').effect).toMatchObject({ text: 'pbcopy < reply.md' })
  })

  test('a step that copies a file names it alone inside the session folder, and by enough of its path to tell it elsewhere', () => {
    const folder = '/Users/me/Code/app'
    const scratch = '/private/tmp/claude-501/-Users-me-Code-app/5f0c/scratchpad'
    const present = '/private/tmp/claude-502/s/5f0c/scratchpad'
    const labels = (...paths: string[]) => {
      const helps = paths.map(path => ({ kind: 'terminal', command: `pbcopy < ${path}`, name: null }))
      const item = { ask: 'Send the reply', context: null, helps } as unknown as Item
      return stepsOf(item, { ...NO_SESSION_PRS, folder }).map(s => s.label.replace('Copy the text in ', ''))
    }
    expect(labels('drafts/reply.md')).toEqual(['reply.md'])
    expect(labels(`${present}/drafts/reply.md`)).toEqual(['reply.md'])
    expect(labels(`${folder}/drafts/reply.md`)).toEqual(['reply.md'])
    expect(labels('~/Code/app/reply.md')).toEqual(['reply.md'])
    expect(labels(`${scratch}/reply.md`)).toEqual(['reply.md'])
    expect(labels('a/reply.md', 'b/reply.md')).toEqual(['a/reply.md', 'b/reply.md'])
    expect(labels('x/a/reply.md', 'y/a/reply.md')).toEqual(['x/a/reply.md', 'y/a/reply.md'])
    expect(labels('reply.md', 'a/reply.md')).toEqual(['~/Code/app/reply.md', 'a/reply.md'])
    expect(labels('a/reply.md', `${folder}/a/reply.md`)).toEqual(['reply.md', 'reply.md'])
    const deep = `${'folder-in-between/'.repeat(4)}reply.md`
    expect(labels(`a/${deep}`, `b/${deep}`)).toEqual([
      'a/…/folder-in-between/folder-in-between/reply.md',
      'b/…/folder-in-between/folder-in-between/reply.md',
    ])
    expect(labels('~/.ssh/id_rsa', '/Users/me/.ssh/config')).toEqual(['~/.ssh/id_rsa', '~/.ssh/config'])
    expect(labels('../other/reply.md')).toEqual(['../other/reply.md'])
    expect(labels('/Users/me/Code/app-two/reply.md', '/etc/hosts')).toEqual(['~/Code/app-two/reply.md', '/etc/hosts'])
    expect(labels('/private/tmp/claude-501/-Users-me-Code-other/5f0c/scratchpad/reply.md')).toEqual([
      '/private/…/5f0c/scratchpad/reply.md',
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
    const elsewhereFirst = record(EMPTY, { kind: 'task', ask, steps: ['On Mac A: tool --info'] })
    const both = record(elsewhereFirst.ledger, { kind: 'task', ask, steps: ['tool --info', 'On Mac B: tool --info'] })
    expect(both.ledger.items[0]?.helps?.map(h => (h.kind === 'terminal' ? (h.computer ?? 'here') : h.kind))).toEqual([
      'Mac A',
      'here',
      'Mac B',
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
})
