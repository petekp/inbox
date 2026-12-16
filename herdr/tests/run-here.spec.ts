import { expect, test } from 'bun:test'

import { pendingResult } from '../../core/view/pressed'
import { isRunHere, runHere } from '../src/run-here'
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
      return { code: 0, stdout: '', stderr: '' }
    },
    probe: { stat: async () => ({ isFile: () => true }), isExecutable: async () => false },
    home: '/home/me',
    projectFolder: '/work/app',
    copy: () => undefined,
  }
  expect((await runHere([...open], pendingResult([...open], NOW), io)).state).toBe('done')
  expect(ran.flat()).toContain('/work/app/docs/plan.md')
})

test('for a session on another machine, the look runs every open, and opens only a link that names no machine', async () => {
  const open = (target: string) => [{ kind: 'open', target, name: target }] as const
  expect(isRunHere([...open('docs/plan.md')], null, 'box')).toBe(true)
  const ran: string[][] = []
  const io: HereIo = {
    machine: 'box',
    run: async argv => {
      ran.push(argv)
      return { code: 0, stdout: '', stderr: '' }
    },
    probe: { stat: async () => ({ isFile: () => true }), isExecutable: async () => false },
    home: '/home/me',
    projectFolder: '/work/app',
    copy: () => undefined,
  }
  const run = async (target: string) =>
    (await runHere([...open(target)], pendingResult([...open(target)], NOW), io)).parts[0]?.error
  expect(await run('/work/app/plan.md')).toBe('it is on box')
  expect(await run('docs/plan.md')).toBe('it is on box')
  expect(await run('http://localhost:3000/')).toBe('it is on box')
  expect(await run('http://app.localhost:1355/')).toBe('it is on box')
  expect(await run('http://127.0.0.2:3000/')).toBe('it is on box')
  expect(await run('http://[::1]:8080/')).toBe('it is on box')
  expect(await run('https://example.com/pr/1')).toBeNull()
  expect(ran).toEqual([['open', 'https://example.com/pr/1']])
})
