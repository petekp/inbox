import { expect, test } from 'bun:test'

import { partsText } from '../../core/view/local-result-words'
import { pendingResult } from '../../core/view/pressed'
import type { LocalPart } from '../../types'
import { isRunHere, ranParts, runHere } from '../src/run-here'
import type { HereIo } from '../src/run-here'
import { NOW } from './fixtures'

test('a relative open runs in the look against the session’s project folder, and goes to the host without one', async () => {
  const open = [{ kind: 'open', target: 'docs/plan.md', name: 'plan.md' }] as const
  expect(isRunHere([...open], null)).toBe(false)
  expect(isRunHere([...open], '/work/app')).toBe(true)
  expect(isRunHere([{ kind: 'open', target: 'https://example.com', name: 'example.com' }], null)).toBe(true)
  const driveNamed = [{ kind: 'open', target: 'C:\\notes.md', name: 'notes.md' }] as const
  expect(isRunHere([...driveNamed], null, null, '/home/me/.config/herdr-app')).toBe(false)
  expect(isRunHere([...driveNamed], null, null, 'C:\\Users\\me\\.config\\herdr-app')).toBe(true)
  const ran: string[][] = []
  const io: HereIo = {
    machine: null,
    run: async argv => {
      ran.push(argv)
      return { code: 0, stdout: argv[0] === 'sh' ? `file\n${argv[4]}\nend` : '', stderr: '' }
    },
    runThere: async () => ({ code: 1, stdout: '', stderr: '' }),
    home: '/home/me',
    projectFolder: '/work/app',
    fetch: async () => ({ why: 'not fetched' }),
    copy: () => undefined,
  }
  expect((await runHere([...open], pendingResult([...open], NOW), io)).state).toBe('done')
  expect(ran.at(-1)).toEqual(['open', '/work/app/docs/plan.md'])
})

test('for a session on another machine, the look opens its own copy of a file, and no link that only that machine can open', async () => {
  const open = (target: string) => [{ kind: 'open', target, name: target }] as const
  expect(isRunHere([...open('docs/plan.md')], null, 'box')).toBe(true)
  const ran: string[][] = []
  const io: HereIo = {
    machine: 'box',
    run: async argv => {
      ran.push(argv)
      return { code: 0, stdout: argv[0] === 'sh' ? `file\n${argv.at(-1)}\nend` : '', stderr: '' }
    },
    runThere: async () => ({ code: 1, stdout: '', stderr: '' }),
    home: '/home/me',
    projectFolder: '/work/app',
    fetch: async () => ({ why: 'not fetched' }),
    copy: () => undefined,
  }
  const run = async (target: string) =>
    (await runHere([...open(target)], pendingResult([...open(target)], NOW), io)).parts[0]?.error
  expect(await run('/work/app/plan.md')).toBe('not fetched')
  for (const there of [
    'http://localhost:3000/',
    'http://app.localhost:1355/',
    'http://127.0.0.2:3000/',
    'http://[::1]:8080/',
    'vscode://file/work/app/a.ts',
    'file:///work/app/plan.md',
  ])
    expect(await run(there)).toBe('it is on box')
  expect(await run('https://example.com/pr/1')).toBeNull()
  expect(ran).toEqual([['open', 'https://example.com/pr/1']])
  const asked: string[] = []
  io.fetch = async ({ path }) => {
    asked.push(path)
    return { path: '/home/me/app/inbox/plan.md' }
  }
  expect(await run('docs/plan.md')).toBeNull()
  expect(asked).toEqual(['docs/plan.md'])
  expect(ran.at(-1)).toEqual(['open', '/home/me/app/inbox/plan.md'])
})

test('a page that came without some of its files opens, and its row and the press file say so', async () => {
  const open = [{ kind: 'open', target: 'site/index.html', name: 'index.html' }] as const
  const press = async (lacks: LocalPart['lacks']) => {
    const io: HereIo = {
      machine: 'box',
      run: async argv => ({ code: 0, stdout: argv[0] === 'sh' ? `file\n${argv.at(-1)}\nend` : '', stderr: '' }),
      runThere: async () => ({ code: 1, stdout: '', stderr: '' }),
      home: '/home/me',
      projectFolder: '/work/app',
      fetch: async () => ({ path: '/home/me/app/inbox/index.html', lacks }),
      copy: () => undefined,
    }
    const result = await runHere([...open], pendingResult([...open], NOW), io)
    return [result.state, partsText(result.parts), ranParts(result)]
  }
  const ran = { kind: 'open' as const, name: 'index.html', isCommand: false }

  expect(await press(undefined)).toEqual(['done', 'Opened index.html', [ran]])
  expect(await press('some')).toEqual(['done', 'Opened index.html, some files missing', [{ ...ran, lacks: 'some' }]])
  expect(await press('maybe')).toEqual([
    'done',
    'Opened index.html, some files may be missing',
    [{ ...ran, lacks: 'maybe' }],
  ])
})

test('a page on this computer opens only once its server answers, and a public one opens unasked', async () => {
  const ran: string[] = []
  const press = async (target: string, needsServer: boolean, curlCode: number) => {
    ran.length = 0
    const open = [
      { kind: 'open', target, name: target, ...(needsServer ? { needsServer: true as const } : {}) },
    ] as const
    const io: HereIo = {
      machine: null,
      run: async argv => {
        ran.push(argv[0] ?? '')
        return { code: argv[0] === 'open' ? 0 : curlCode, stdout: '', stderr: '' }
      },
      runThere: async () => ({ code: 1, stdout: '', stderr: '' }),
      home: '/home/me',
      projectFolder: '/work/app',
      fetch: async () => ({ why: 'not fetched' }),
      copy: () => undefined,
    }
    return (await runHere([...open], pendingResult([...open], NOW), io)).parts[0]?.error
  }

  expect(await press('http://localhost:5173/', true, 0)).toBeNull()
  expect(ran.at(-1)).toBe('open')
  expect(await press('http://localhost:5173/', true, 7)).toContain('nothing answers')
  expect(ran).not.toContain('open')
  expect(await press('https://example.com/', false, 7)).toBeNull()
  expect(ran).toEqual(['open'])
})

test("a file's text is read on the session's machine and copied here, and a file that cannot be read copies nothing", async () => {
  const copy = [{ kind: 'copy-file', path: 'drafts/reply.md', name: 'the text in reply.md' }] as const
  expect(isRunHere([...copy], null)).toBe(false)
  expect(isRunHere([...copy], '/work/app')).toBe(true)
  expect(isRunHere([...copy], null, 'box')).toBe(true)
  const copied: string[] = []
  const read: string[] = []
  const ioReading = (answer: { code: number; stdout: string }): HereIo => ({
    machine: 'box',
    run: async () => {
      throw new Error('ran on this computer')
    },
    runThere: async argv => {
      read.push(argv.at(-2) ?? '')
      return { ...answer, stderr: '' }
    },
    home: '/home/me',
    projectFolder: '/work/app',
    fetch: async () => ({ why: 'not fetched' }),
    copy: text => copied.push(text),
  })
  const run = (answer: { code: number; stdout: string }) =>
    runHere([...copy], pendingResult([...copy], NOW), ioReading(answer))
  expect((await run({ code: 0, stdout: 'Looks good.\nend' })).state).toBe('done')
  expect([read, copied]).toEqual([['/work/app/drafts/reply.md'], ['Looks good.\n']])
  const failed = await run({ code: 3, stdout: '' })
  expect([failed.state, failed.parts[0]?.error, copied.length]).toEqual(['failed', 'it no longer exists', 1])
})
